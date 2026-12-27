import type {
  AdditionalLimit,
  CreditsInfo,
  LimitsSnapshot,
  ProfileErrorInfo,
  ProfileKind,
  ProfileSnapshot,
  SpendControlInfo,
  WindowUsage,
} from "./rpc"

export const DEFAULT_INTEGRATION_ID = "openai"
export const DEFAULT_BASE_URL = "https://chatgpt.com/backend-api"
export const DEFAULT_TIMEOUT_MS = 15_000
export const DEFAULT_CACHE_TTL_MS = 10_000
export const CHATGPT_USAGE_URL = "https://chatgpt.com/settings/usage"
export const TOKEN_SHARING_METHOD = "chatgpt-token-sharing"
/** Legacy Codex OAuth methods whose access tokens are accepted by /wham/usage. */
export const SUPPORTED_OAUTH_METHODS: ReadonlySet<string> = new Set(["chatgpt-browser", "chatgpt-headless"])

export type UsageErrorCode =
  | "integration_unavailable"
  | "credential_unavailable"
  | "needs_auth"
  | "unauthorized"
  | "forbidden"
  | "http_error"
  | "timeout"
  | "network_error"
  | "invalid_response"
  | "aborted"
  | "internal"

export class UsageError extends Error {
  readonly code: UsageErrorCode
  readonly status?: number

  constructor(code: UsageErrorCode, message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = "UsageError"
    this.code = code
    this.status = options.status
  }
}

export interface ServerOptions {
  readonly integrationId: string
  readonly baseUrl: string
  readonly timeoutMs: number
  readonly cacheTtlMs: number
}

export type CredentialValue =
  | {
      readonly type: "oauth"
      readonly methodID: string
      readonly refresh?: string
      readonly access: string
      readonly expires?: number
      readonly metadata?: Record<string, unknown>
    }
  | { readonly type: "key"; readonly key: string; readonly metadata?: Record<string, unknown> }
  | { readonly type: "external"; readonly methodID: string; readonly metadata?: Record<string, unknown> }

/** One connection returned by the OpenCode OpenAI integration, with its resolved credential. */
export interface ProfileSource {
  readonly id: string
  readonly label: string
  readonly active: boolean
  readonly connectionType: "credential" | "env"
  readonly connectionMethod?: "key" | "oauth" | "external"
  readonly envName?: string
  readonly credential?: CredentialValue
  readonly resolveError?: ProfileErrorInfo
}

export interface ProfileUsageData {
  readonly plan: string
  readonly windows: WindowUsage[]
  readonly additionalLimits: AdditionalLimit[]
  readonly spendControl: SpendControlInfo
  readonly credits: CreditsInfo
  readonly fetchedAt: number
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface LimitsServiceOptions extends ServerOptions {
  readonly loadProfiles: () => Promise<readonly ProfileSource[]>
  readonly fetch?: FetchLike
  readonly now?: () => number
  readonly userAgent?: string
}

export interface LimitsService {
  get(input?: { readonly fresh?: boolean }, signal?: AbortSignal): Promise<LimitsSnapshot>
  clearCache(): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function scalarText(value: unknown): string {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return ""
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function invalidResponse(): UsageError {
  return new UsageError("invalid_response", "ChatGPT вернул неожиданный ответ. Попробуйте обновить позже.")
}

function resetEpoch(resetAt: unknown, resetAfterSeconds: unknown, now: number): number {
  const absolute = finiteNumber(resetAt)
  if (absolute !== undefined && absolute > 0) {
    // The endpoint normally returns Unix seconds; accept milliseconds too.
    return Math.round(absolute >= 1e12 ? absolute : absolute * 1000)
  }
  const relative = finiteNumber(resetAfterSeconds)
  if (relative !== undefined && relative >= 0) return Math.round(now + relative * 1000)
  return 0
}

function parseWindow(value: unknown, id: string, baseLimitReached: boolean, now: number): WindowUsage {
  if (!isRecord(value)) throw invalidResponse()
  const rawPercent = finiteNumber(value.used_percent)
  if (rawPercent === undefined) {
    throw new UsageError("invalid_response", "ChatGPT вернул некорректный процент лимита. Попробуйте обновить позже.")
  }
  const usedPercent = clampPercent(rawPercent)
  const rawSeconds = finiteNumber(value.limit_window_seconds)
  const windowSeconds = rawSeconds !== undefined && rawSeconds > 0 ? rawSeconds : 0
  return {
    id,
    usedPercent,
    windowSeconds,
    resetsAt: resetEpoch(value.reset_at, value.reset_after_seconds, now),
    limitReached: baseLimitReached || usedPercent >= 100,
  }
}

interface ParsedRateLimit {
  readonly windows: WindowUsage[]
  readonly limitReached: boolean
}

function parseRateLimit(value: unknown, now: number, inheritedLimitReached = false): ParsedRateLimit {
  if (value === undefined || value === null) return { windows: [], limitReached: inheritedLimitReached }
  if (!isRecord(value)) throw invalidResponse()
  const baseLimitReached = inheritedLimitReached || value.limit_reached === true || value.allowed === false
  const windows: WindowUsage[] = []
  if (value.primary_window !== undefined && value.primary_window !== null) {
    windows.push(parseWindow(value.primary_window, "primary", baseLimitReached, now))
  }
  if (value.secondary_window !== undefined && value.secondary_window !== null) {
    windows.push(parseWindow(value.secondary_window, "secondary", baseLimitReached, now))
  }
  return { windows, limitReached: baseLimitReached || windows.some((window) => window.limitReached) }
}

function emptySpendControl(): SpendControlInfo {
  return { present: false, reached: false, limit: "", used: "", remaining: "", usedPercent: 0, resetsAt: 0, unit: "", source: "" }
}

function emptyCredits(): CreditsInfo {
  return { present: false, hasCredits: false, unlimited: false, balance: "", overageLimitReached: false }
}

function parseSpendControl(payload: unknown, now: number): SpendControlInfo {
  if (!isRecord(payload) || !isRecord(payload.individual_limit)) return emptySpendControl()
  const raw = payload.individual_limit
  const limit = scalarText(raw.limit)
  const used = scalarText(raw.used)
  const remaining = scalarText(raw.remaining)
  if (!limit && !used && !remaining) return emptySpendControl()
  const usedPercent = clampPercent(finiteNumber(raw.used_percent) ?? 0)
  return {
    present: true,
    reached: payload.reached === true || raw.reached === true || usedPercent >= 100,
    limit,
    used,
    remaining,
    usedPercent,
    resetsAt: resetEpoch(raw.reset_at, raw.reset_after_seconds, now),
    unit: nonEmptyString(raw.unit) ?? "",
    source: nonEmptyString(raw.source) ?? "",
  }
}

function parseCredits(payload: unknown): CreditsInfo {
  if (!isRecord(payload)) return emptyCredits()
  return {
    present: true,
    hasCredits: payload.has_credits === true,
    unlimited: payload.unlimited === true,
    balance: scalarText(payload.balance),
    overageLimitReached: payload.overage_limit_reached === true,
  }
}

function parseAdditionalLimits(payload: Record<string, unknown>, now: number): AdditionalLimit[] {
  const limits: AdditionalLimit[] = []
  if (Array.isArray(payload.additional_rate_limits)) {
    payload.additional_rate_limits.forEach((item, index) => {
      if (!isRecord(item)) return
      const details = isRecord(item.rate_limit) ? item.rate_limit : undefined
      const parsed = parseRateLimit(details, now)
      if (parsed.windows.length === 0) return
      const meteredFeature = nonEmptyString(item.metered_feature)
      const limitName = nonEmptyString(item.limit_name)
      limits.push({
        id: meteredFeature ?? limitName ?? `additional-${index + 1}`,
        name: limitName ?? meteredFeature ?? `Дополнительный лимит ${index + 1}`,
        limitReached: parsed.limitReached || parsed.windows.some((window) => window.limitReached),
        windows: parsed.windows,
      })
    })
  }
  if (isRecord(payload.code_review_rate_limit) && !limits.some((item) => item.id === "code-review")) {
    const parsed = parseRateLimit(payload.code_review_rate_limit, now)
    if (parsed.windows.length > 0) {
      limits.push({
        id: "code-review",
        name: "Code review",
        limitReached: parsed.limitReached || parsed.windows.some((window) => window.limitReached),
        windows: parsed.windows,
      })
    }
  }
  return limits
}

/**
 * Validates and normalizes a response from `GET /backend-api/wham/usage`.
 * `used_percent` is usage, not remaining allowance. Window labels are derived
 * from `limit_window_seconds` by the UI, so a weekly-only Pro account whose
 * weekly window arrives in `primary_window` is displayed correctly.
 */
export function parseUsageResponse(payload: unknown, now: number = Date.now()): Omit<ProfileUsageData, "fetchedAt"> {
  if (!isRecord(payload)) throw invalidResponse()
  const plan = nonEmptyString(payload.plan_type)?.toLowerCase() ?? ""
  const main = parseRateLimit(payload.rate_limit, now)
  return {
    plan,
    windows: main.windows,
    additionalLimits: parseAdditionalLimits(payload, now),
    spendControl: parseSpendControl(payload.spend_control, now),
    credits: parseCredits(payload.credits),
  }
}

function upstreamErrorMessage(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined
  let raw: unknown
  if (typeof payload.error === "string") raw = payload.error
  else if (isRecord(payload.error)) raw = payload.error.message
  else if (typeof payload.detail === "string") raw = payload.detail
  else if (typeof payload.message === "string") raw = payload.message
  const message = nonEmptyString(raw)
  if (!message) return undefined
  return message.length > 300 ? `${message.slice(0, 297)}...` : message
}

function httpError(status: number, payload: unknown): UsageError {
  const upstream = upstreamErrorMessage(payload)
  if (status === 401) {
    return new UsageError("unauthorized", "Профиль OpenAI отклонил вход (HTTP 401). Переподключите его через /connect.", {
      status,
    })
  }
  if (status === 403) {
    const detail = upstream && !/^forbidden$/i.test(upstream) ? ` (${upstream})` : ""
    return new UsageError(
      "forbidden",
      `Доступ к лимитам ChatGPT запрещён (HTTP 403)${detail}. Проверьте профиль и при необходимости переподключите его через /connect.`,
      { status },
    )
  }
  if (status === 429) {
    return new UsageError("http_error", "Сервис ChatGPT временно ограничил запросы (HTTP 429). Попробуйте позже.", {
      status,
    })
  }
  if (status >= 500) {
    return new UsageError("http_error", `Сервис ChatGPT временно недоступен (HTTP ${status}). Попробуйте позже.`, {
      status,
    })
  }
  return new UsageError("http_error", `Сервис ChatGPT вернул ошибку HTTP ${status}. Попробуйте позже.`, { status })
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return "неизвестная ошибка сети"
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const name = (error as { name?: unknown }).name
  return name === "TimeoutError" || name === "AbortError"
}

function requestSignal(caller: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new DOMException("The ChatGPT usage request timed out.", "TimeoutError"))
  }, timeoutMs)
  const onAbort = () => controller.abort(caller?.reason)
  if (caller) {
    if (caller.aborted) controller.abort(caller.reason)
    else caller.addEventListener("abort", onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer)
      caller?.removeEventListener("abort", onAbort)
    },
  }
}

function requestFailure(error: unknown, caller: AbortSignal | undefined, timedOut: boolean, timeoutMs: number): UsageError {
  if (caller?.aborted) {
    return new UsageError("aborted", "Обновление лимитов OpenAI отменено.", { cause: error })
  }
  if (timedOut || isTimeoutError(error)) {
    const seconds = Math.max(1, Math.round(timeoutMs / 1000))
    return new UsageError("timeout", `Сервис ChatGPT не ответил за ${seconds} с. Попробуйте обновить позже.`, {
      cause: error,
    })
  }
  return new UsageError("network_error", `Не удалось связаться с chatgpt.com: ${errorText(error)}`, { cause: error })
}

function decodeJwtPayload(token: string): Record<string, unknown> | undefined {
  const part = token.split(".")[1]
  if (!part) return undefined
  try {
    const parsed: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"))
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Finds the selected ChatGPT account/workspace id used by the Codex usage endpoint. */
export function accountIdFromCredential(credential: {
  readonly access?: string
  readonly metadata?: Record<string, unknown>
}): string | undefined {
  const fromMetadata = nonEmptyString(credential.metadata?.accountID)
  if (fromMetadata) return fromMetadata
  const payload = credential.access ? decodeJwtPayload(credential.access) : undefined
  if (!payload) return undefined
  const auth = isRecord(payload["https://api.openai.com/auth"]) ? payload["https://api.openai.com/auth"] : undefined
  const fromAuth = nonEmptyString(auth?.chatgpt_account_id)
  if (fromAuth) return fromAuth
  const direct = nonEmptyString(payload.chatgpt_account_id)
  if (direct) return direct
  if (Array.isArray(payload.organizations)) {
    const first = payload.organizations[0]
    if (isRecord(first)) return nonEmptyString(first.id)
  }
  return undefined
}

interface FetchProfileInput {
  readonly source: ProfileSource
  readonly accessToken: string
  readonly accountId?: string
  readonly options: ServerOptions
  readonly fetchImpl: FetchLike
  readonly now: () => number
  readonly userAgent: string
  readonly signal?: AbortSignal
}

async function requestProfileUsage(input: FetchProfileInput): Promise<ProfileUsageData> {
  const { source, accessToken, accountId, options, fetchImpl, now, userAgent, signal } = input
  if (signal?.aborted) {
    throw new UsageError("aborted", "Обновление лимитов OpenAI отменено.")
  }
  if (!accessToken) {
    throw new UsageError("credential_unavailable", `OpenCode не вернул токен профиля OpenAI «${source.label}». Переподключите его через /connect.`)
  }

  const url = `${options.baseUrl.replace(/\/+$/, "")}/wham/usage`
  const requestState = requestSignal(signal, options.timeoutMs)
  try {
    let response: Response
    let text: string
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "User-Agent": userAgent,
      }
      if (accountId) headers["ChatGPT-Account-ID"] = accountId
      response = await fetchImpl(url, {
        method: "GET",
        headers,
        signal: requestState.signal,
      })
      text = await response.text()
    } catch (error) {
      throw requestFailure(error, signal, requestState.didTimeout(), options.timeoutMs)
    }

    let payload: unknown
    let parsed = true
    try {
      payload = JSON.parse(text)
    } catch {
      parsed = false
    }

    if (!response.ok) throw httpError(response.status, payload)
    if (!parsed) {
      throw new UsageError("invalid_response", "ChatGPT вернул некорректный JSON. Попробуйте обновить позже.")
    }

    const fetchedAt = now()
    const usage = parseUsageResponse(payload, fetchedAt)
    return { ...usage, fetchedAt }
  } finally {
    requestState.cleanup()
  }
}

function emptyProfile(source: ProfileSource, kind: ProfileKind, method: string): ProfileSnapshot {
  return {
    id: source.id,
    label: source.label,
    active: source.active,
    kind,
    method,
    plan: "",
    status: "unsupported",
    fetchedAt: 0,
    windows: [],
    additionalLimits: [],
    spendControl: emptySpendControl(),
    credits: emptyCredits(),
    error: { code: "", message: "" },
    usageUrl: "",
  }
}

function unsupportedProfile(
  source: ProfileSource,
  kind: ProfileKind,
  method: string,
  code: string,
  message: string,
  usageUrl = "",
): ProfileSnapshot {
  return {
    ...emptyProfile(source, kind, method),
    status: "unsupported",
    error: { code, message },
    usageUrl,
  }
}

function errorProfile(
  source: ProfileSource,
  kind: ProfileKind,
  method: string,
  error: ProfileErrorInfo,
  stale?: ProfileUsageData,
): ProfileSnapshot {
  return {
    ...emptyProfile(source, kind, method),
    status: "error",
    plan: stale?.plan ?? "",
    fetchedAt: stale?.fetchedAt ?? 0,
    windows: stale?.windows ?? [],
    additionalLimits: stale?.additionalLimits ?? [],
    spendControl: stale?.spendControl ?? emptySpendControl(),
    credits: stale?.credits ?? emptyCredits(),
    error,
  }
}

function okProfile(
  source: ProfileSource,
  kind: ProfileKind,
  method: string,
  data: ProfileUsageData,
  usageUrl = "",
): ProfileSnapshot {
  return {
    ...emptyProfile(source, kind, method),
    status: "ok",
    plan: data.plan,
    fetchedAt: data.fetchedAt,
    windows: data.windows,
    additionalLimits: data.additionalLimits,
    spendControl: data.spendControl,
    credits: data.credits,
    usageUrl,
  }
}

type Classification =
  | { readonly snapshot: ProfileSnapshot }
  | {
      readonly source: ProfileSource
      readonly kind: "chatgpt"
      readonly method: string
      readonly accessToken: string
      readonly accountId?: string
    }

function classifySource(source: ProfileSource): Classification {
  if (source.resolveError) {
    const method = source.connectionMethod ?? (source.connectionType === "env" ? "env" : "credential")
    return { snapshot: errorProfile(source, "unknown", method, source.resolveError) }
  }
  if (source.connectionType === "env") {
    const envName = source.envName ?? source.label
    return {
      snapshot: unsupportedProfile(
        source,
        "api-key",
        "env",
        "api_key",
        `Профиль «${source.label}» использует API-ключ из переменной окружения ${envName}. Лимиты подписки ChatGPT для API-ключей недоступны.`,
      ),
    }
  }
  const credential = source.credential
  if (!credential) {
    return {
      snapshot: errorProfile(source, "unknown", source.connectionMethod ?? "credential", {
        code: "credential_unavailable",
        message: `OpenCode не вернул данные доступа профиля OpenAI «${source.label}». Переподключите его через /connect.`,
      }),
    }
  }
  if (credential.type === "key") {
    return {
      snapshot: unsupportedProfile(
        source,
        "api-key",
        "key",
        "api_key",
        `Профиль «${source.label}» использует API-ключ OpenAI. Лимиты подписки ChatGPT к API-ключам не применяются.`,
      ),
    }
  }
  if (credential.type === "external") {
    return {
      snapshot: unsupportedProfile(
        source,
        "external",
        nonEmptyString(credential.methodID) ?? "external",
        "unsupported_credential",
        `Профиль «${source.label}» использует внешний источник ключа. Лимиты подписки ChatGPT для него недоступны.`,
      ),
    }
  }

  const method = nonEmptyString(credential.methodID) ?? source.connectionMethod ?? "oauth"
  if (method === TOKEN_SHARING_METHOD) {
    return {
      snapshot: unsupportedProfile(
        source,
        "token-sharing",
        method,
        "token_sharing",
        `Профиль «${source.label}» подключён через «Sign in with ChatGPT» (chatgpt-token-sharing). OpenAI не предоставляет API для чтения лимитов такого входа — откройте ChatGPT → Настройки → Использование.`,
        CHATGPT_USAGE_URL,
      ),
    }
  }
  if (!SUPPORTED_OAUTH_METHODS.has(method)) {
    return {
      snapshot: unsupportedProfile(
        source,
        "unknown",
        method,
        "unsupported_credential",
        `Способ входа OpenAI «${method}» не поддерживается для чтения лимитов. Откройте ChatGPT → Настройки → Использование.`,
        CHATGPT_USAGE_URL,
      ),
    }
  }
  const accessToken = nonEmptyString(credential.access) ?? ""
  return {
    source,
    kind: "chatgpt",
    method,
    accessToken,
    accountId: accountIdFromCredential({ access: accessToken, metadata: credential.metadata }),
  }
}

/**
 * Creates the multi-profile limits service used by the server part.
 * Every connected OpenAI profile is resolved and fetched independently:
 * legacy Codex OAuth profiles query `/wham/usage`; API-key and
 * `chatgpt-token-sharing` profiles are returned as honestly unsupported
 * because OpenAI exposes no usage endpoint for them.
 */
export function createLimitsService(options: LimitsServiceOptions): LimitsService {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const now = options.now ?? (() => Date.now())
  const userAgent = options.userAgent ?? "chatgpt-limits-plugin"
  const cache = new Map<string, { readonly data: ProfileUsageData; expiresAt: number }>()
  const inflight = new Map<string, Promise<ProfileUsageData>>()

  async function fetchData(
    request: Extract<Classification, { readonly accessToken: string }>,
    fresh: boolean,
    signal?: AbortSignal,
  ): Promise<ProfileUsageData> {
    if (signal?.aborted) throw new UsageError("aborted", "Обновление лимитов OpenAI отменено.")
    const id = request.source.id
    const current = now()
    if (!fresh) {
      const hit = cache.get(id)
      if (hit && hit.expiresAt > current) return hit.data
    }
    const pending = inflight.get(id)
    if (pending) return pending

    const run = requestProfileUsage({
      source: request.source,
      accessToken: request.accessToken,
      accountId: request.accountId,
      options,
      fetchImpl,
      now,
      userAgent,
      signal,
    })
      .then((data) => {
        cache.set(id, { data, expiresAt: now() + options.cacheTtlMs })
        return data
      })
      .catch((error: unknown) => {
        const hit = cache.get(id)
        if (hit) cache.set(id, { data: hit.data, expiresAt: 0 })
        throw error
      })
      .finally(() => {
        if (inflight.get(id) === run) inflight.delete(id)
      })
    inflight.set(id, run)
    return run
  }

  async function resolveProfile(source: ProfileSource, fresh: boolean, signal?: AbortSignal): Promise<ProfileSnapshot> {
    const classified = classifySource(source)
    if ("snapshot" in classified) return classified.snapshot
    try {
      const data = await fetchData(classified, fresh, signal)
      return okProfile(source, classified.kind, classified.method, data)
    } catch (error) {
      const info: ProfileErrorInfo =
        error instanceof UsageError
          ? { code: error.code, message: error.message }
          : { code: "internal", message: "Не удалось получить лимиты профиля OpenAI из-за внутренней ошибки." }
      return errorProfile(source, classified.kind, classified.method, info, cache.get(source.id)?.data)
    }
  }

  return {
    async get(input, signal) {
      const fresh = input?.fresh === true
      if (signal?.aborted) throw new UsageError("aborted", "Обновление лимитов OpenAI отменено.")
      let sources: readonly ProfileSource[]
      try {
        sources = await options.loadProfiles()
      } catch (error) {
        if (error instanceof UsageError) throw error
        throw new UsageError("integration_unavailable", "Не удалось получить список подключённых профилей OpenAI из OpenCode.", {
          cause: error,
        })
      }
      const profiles = await Promise.all(sources.map((source) => resolveProfile(source, fresh, signal)))
      return { profiles, fetchedAt: now() }
    },
    clearCache() {
      cache.clear()
    },
  }
}

function integerInRange(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

/** Normalizes plugin options coming from OpenCode config (`ctx.options`). */
export function normalizeServerOptions(input: unknown): ServerOptions {
  const raw = isRecord(input) ? input : {}
  const baseUrlCandidate = nonEmptyString(raw.baseUrl)
  const baseUrl =
    baseUrlCandidate && validHttpUrl(baseUrlCandidate) ? baseUrlCandidate.replace(/\/+$/, "") : DEFAULT_BASE_URL
  return {
    integrationId: nonEmptyString(raw.integrationId) ?? DEFAULT_INTEGRATION_ID,
    baseUrl,
    timeoutMs: integerInRange(raw.timeoutMs, 1_000, 60_000, DEFAULT_TIMEOUT_MS),
    cacheTtlMs: integerInRange(raw.cacheTtlMs, 0, 300_000, DEFAULT_CACHE_TTL_MS),
  }
}
