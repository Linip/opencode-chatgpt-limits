import {
  normalizeProfileErrorCode,
  type AdditionalLimit,
  type CreditsInfo,
  type LimitsSnapshot,
  type ProfileErrorCode,
  type ProfileErrorInfo,
  type ProfileKind,
  type ProfileSnapshot,
  type ProfileStatus,
  type SpendControlInfo,
  type WindowUsage,
} from "./types"

export interface RpcFailureLike {
  readonly status?: number
  readonly json?: unknown
  readonly text?: string
  readonly error?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function emptySpendControl(): SpendControlInfo {
  return { present: false, reached: false, limit: "", used: "", remaining: "", usedPercent: 0, resetsAt: 0, unit: "", source: "" }
}

function emptyCredits(): CreditsInfo {
  return { present: false, hasCredits: false, unlimited: false, balance: "", overageLimitReached: false }
}

/**
 * `Server.RpcAsync` returns the RPC HTTP body, which wraps the method result
 * as `{ output: ... }`. Accept an already unwrapped value as well.
 */
export function unwrapRpcOutput(json: unknown): unknown {
  if (isRecord(json) && Object.prototype.hasOwnProperty.call(json, "output")) return json.output
  return json
}

function parseWindow(value: unknown): WindowUsage | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.usedPercent !== "number" || !Number.isFinite(value.usedPercent)) return undefined
  if (typeof value.id !== "string") return undefined
  return {
    id: value.id,
    usedPercent: clampPercent(value.usedPercent),
    windowSeconds: Math.max(0, numberValue(value.windowSeconds)),
    resetsAt: Math.max(0, numberValue(value.resetsAt)),
    limitReached: value.limitReached === true,
  }
}

function parseWindows(value: unknown): WindowUsage[] {
  if (!Array.isArray(value)) return []
  return value.map(parseWindow).filter((item): item is WindowUsage => item !== undefined)
}

function parseAdditionalLimit(value: unknown): AdditionalLimit | undefined {
  if (!isRecord(value) || typeof value.id !== "string") return undefined
  return {
    id: value.id,
    name: stringValue(value.name) || value.id,
    limitReached: value.limitReached === true,
    windows: parseWindows(value.windows),
  }
}

function parseSpendControl(value: unknown): SpendControlInfo {
  if (!isRecord(value)) return emptySpendControl()
  return {
    present: value.present === true,
    reached: value.reached === true,
    limit: stringValue(value.limit),
    used: stringValue(value.used),
    remaining: stringValue(value.remaining),
    usedPercent: clampPercent(numberValue(value.usedPercent)),
    resetsAt: Math.max(0, numberValue(value.resetsAt)),
    unit: stringValue(value.unit),
    source: stringValue(value.source),
  }
}

function parseCredits(value: unknown): CreditsInfo {
  if (!isRecord(value)) return emptyCredits()
  return {
    present: value.present === true,
    hasCredits: value.hasCredits === true,
    unlimited: value.unlimited === true,
    balance: stringValue(value.balance),
    overageLimitReached: value.overageLimitReached === true,
  }
}

const KINDS: readonly ProfileKind[] = ["chatgpt", "token-sharing", "api-key", "external", "unknown"]
const STATUSES: readonly ProfileStatus[] = ["ok", "unsupported", "error"]

function parseProfile(value: unknown): ProfileSnapshot | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.id !== "string" || typeof value.label !== "string") return undefined
  if (!KINDS.includes(value.kind as ProfileKind) || !STATUSES.includes(value.status as ProfileStatus)) return undefined
  const error = isRecord(value.error)
    ? { code: normalizeProfileErrorCode(stringValue(value.error.code)), message: stringValue(value.error.message) }
    : { code: "" as const, message: "" }
  return {
    id: value.id,
    label: value.label,
    active: value.active === true,
    kind: value.kind as ProfileKind,
    method: stringValue(value.method),
    plan: stringValue(value.plan),
    status: value.status as ProfileStatus,
    fetchedAt: Math.max(0, numberValue(value.fetchedAt)),
    windows: parseWindows(value.windows),
    additionalLimits: Array.isArray(value.additionalLimits)
      ? value.additionalLimits.map(parseAdditionalLimit).filter((item): item is AdditionalLimit => item !== undefined)
      : [],
    spendControl: parseSpendControl(value.spendControl),
    credits: parseCredits(value.credits),
    error,
    usageUrl: stringValue(value.usageUrl),
  }
}

/** Validates and normalizes the output of the server RPC method `get`. */
export function parseSnapshot(payload: unknown, now: number = Date.now()): LimitsSnapshot | undefined {
  if (!isRecord(payload) || !Array.isArray(payload.profiles)) return undefined
  const profiles = payload.profiles.map(parseProfile).filter((item): item is ProfileSnapshot => item !== undefined)
  const fetchedAt = typeof payload.fetchedAt === "number" && Number.isFinite(payload.fetchedAt) ? payload.fetchedAt : now
  return { profiles, fetchedAt }
}

function parseJsonText(text: string | undefined): unknown {
  if (typeof text !== "string") return undefined
  const trimmed = text.trim()
  if (!trimmed) return undefined
  try {
    return JSON.parse(trimmed)
  } catch {
    return undefined
  }
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Turns a failed `Server.RpcAsync` response into a displayable error.
 */
export function parseRpcFailure(response: RpcFailureLike): ProfileErrorInfo {
  const json = isRecord(response.json) ? response.json : parseJsonText(response.text)
  const nested = isRecord(json) ? json : undefined
  const errorObject = isRecord(nested?.error) ? nested.error : undefined
  const source = errorObject ?? nested

  const data = isRecord(source?.data) ? source.data : undefined
  const rawCode =
    nonEmptyString(data?.code) ??
    nonEmptyString(source?.code) ??
    (typeof source?.type === "string" && source.type.startsWith("rpc.") ? source.type : undefined)
  const status = typeof response.status === "number" ? response.status : 0
  let code: ProfileErrorCode = normalizeProfileErrorCode(rawCode)

  if (!rawCode) {
    if (status === 0 || nonEmptyString(response.error)) code = "network_error"
    else if (status === 401) code = "unauthorized"
    else if (status === 403) code = "forbidden"
    else if (status >= 500) code = "http_error"
    else code = "rpc_error"
  }

  const structured = nonEmptyString(source?.message) ?? nonEmptyString(nested?.message) ?? nonEmptyString(nested?.error)
  const text = typeof response.text === "string" ? response.text.trim().slice(0, 200) : ""
  const upstream = structured ?? (code === "network_error" ? undefined : text || undefined)

  let fallback = "Не удалось получить лимиты OpenAI."
  if (code === "network_error") {
    fallback = "Не удалось связаться с сервером OpenCode. Проверьте подключение и попробуйте снова."
  } else if (code === "rpc_error") {
    fallback = `Сервер OpenCode не принял запрос лимитов${status ? ` (HTTP ${status})` : ""}. Убедитесь, что серверная часть плагина загружена и обновлена.`
  } else if (code === "http_error") {
    fallback = `Сервис ChatGPT временно недоступен${status ? ` (HTTP ${status})` : ""}. Попробуйте позже.`
  } else if (code === "unauthorized") {
    fallback = "Профиль OpenAI отклонил вход (HTTP 401). Переподключите его через /connect."
  } else if (code === "forbidden") {
    fallback = "Доступ к лимитам ChatGPT запрещён (HTTP 403). Проверьте профиль и при необходимости переподключите его через /connect."
  } else if (code === "integration_unavailable") {
    fallback = "Не удалось получить список подключённых профилей OpenAI из OpenCode."
  }

  return { code, message: upstream ?? fallback }
}
