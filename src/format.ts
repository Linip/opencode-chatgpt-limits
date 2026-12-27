import type {
  AdditionalLimit,
  CreditsInfo,
  ProfileErrorInfo,
  ProfileKind,
  ProfileSnapshot,
  SpendControlInfo,
  WindowUsage,
} from "./rpc"

export const SIDEBAR_BAR_WIDTH = 10
export const DIALOG_BAR_WIDTH = 36
export const CHATGPT_USAGE_LINK = "chatgpt.com/settings/usage"

export type MeterTone = "ok" | "warning" | "danger"

export interface MeterThresholds {
  /** Percent from which the meter turns yellow. */
  readonly warningAt: number
  /** Percent from which the meter turns red. */
  readonly dangerAt: number
}

export const DEFAULT_THRESHOLDS: MeterThresholds = {
  warningAt: 70,
  dangerAt: 90,
}

export interface WindowView {
  readonly id: string
  readonly label: string
  readonly shortLabel: string
  readonly percent: number
  readonly percentText: string
  readonly percentColumn: string
  readonly remaining: number
  readonly remainingText: string
  readonly tone: MeterTone
  readonly limited: boolean
  readonly countdownCompact: string
  readonly countdownVerbose: string
  readonly resetLocal: string
}

export interface AdditionalLimitView {
  readonly id: string
  readonly name: string
  readonly limitReached: boolean
  readonly windows: WindowView[]
}

export interface SpendControlView {
  readonly reached: boolean
  readonly percent: number
  readonly percentText: string
  readonly remainingText: string
  readonly tone: MeterTone
  readonly amountText: string
  readonly resetLocal: string
  readonly countdownCompact: string
  readonly countdownVerbose: string
}

export interface ProfileView {
  readonly profile: ProfileSnapshot
  readonly typeLabel: string
  readonly windows: WindowView[]
  readonly additionalLimits: AdditionalLimitView[]
  readonly spendControl: SpendControlView | null
  readonly creditsSummary: string
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function usedPercent(value: number): number {
  return Math.round(clamp(value, 0, 100))
}

/**
 * Splits a progress bar into filled and empty cells. Any non-zero usage shows
 * at least one filled cell, and anything below 100% leaves at least one empty.
 */
export function barSegments(percent: number, width: number): { readonly filled: string; readonly empty: string } {
  const cells = Math.max(0, Math.floor(width))
  if (cells === 0) return { filled: "", empty: "" }
  const value = clamp(percent, 0, 100)
  let count: number
  if (value <= 0) count = 0
  else if (value >= 100) count = cells
  else count = Math.min(cells - 1, Math.max(1, Math.floor((value / 100) * cells)))
  return {
    filled: "█".repeat(count),
    empty: "░".repeat(cells - count),
  }
}

export function progressBar(percent: number, width: number): string {
  const { filled, empty } = barSegments(percent, width)
  return filled + empty
}

export function meterTone(percent: number, limitReached: boolean, thresholds: MeterThresholds = DEFAULT_THRESHOLDS): MeterTone {
  if (limitReached || percent >= 100) return "danger"
  if (percent >= thresholds.dangerAt) return "danger"
  if (percent >= thresholds.warningAt) return "warning"
  return "ok"
}

export function formatCountdownCompact(msLeft: number): string {
  if (!Number.isFinite(msLeft)) return "—"
  if (msLeft <= 0) return "сейчас"
  const totalMinutes = Math.floor(msLeft / 60_000)
  if (totalMinutes < 1) return "<1м"
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return `${days}д ${hours}ч`
  if (hours > 0) return `${hours}ч ${minutes}м`
  return `${minutes}м`
}

export function formatCountdownVerbose(msLeft: number): string {
  if (!Number.isFinite(msLeft)) return "—"
  if (msLeft <= 0) return "меньше минуты"
  const totalMinutes = Math.floor(msLeft / 60_000)
  if (totalMinutes < 1) return "меньше минуты"
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  const parts: string[] = []
  if (days > 0) parts.push(`${days} д`)
  if (hours > 0 || days > 0) parts.push(`${hours} ч`)
  parts.push(`${minutes} мин`)
  return parts.join(" ")
}

/** Milliseconds between an epoch-ms reset time and `now`; NaN when unknown. */
export function msUntil(resetsAt: number, now: number = Date.now()): number {
  if (!Number.isFinite(resetsAt) || resetsAt <= 0) return Number.NaN
  return resetsAt - now
}

/** Local reset time in Russian, e.g. `27 дек. 2026 г., 08:36`. */
export function formatResetLocal(
  resetsAt: number,
  options: { readonly timeZone?: string; readonly locale?: string } = {},
): string {
  if (!Number.isFinite(resetsAt) || resetsAt <= 0) return "—"
  const date = new Date(resetsAt)
  if (Number.isNaN(date.getTime())) return "—"
  try {
    return new Intl.DateTimeFormat(options.locale ?? "ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: options.timeZone,
    }).format(date)
  } catch {
    return "—"
  }
}

/** Local wall-clock time of a fetch, e.g. `05:31`. */
export function formatUpdatedAt(
  epochMs: number,
  options: { readonly timeZone?: string; readonly locale?: string } = {},
): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return "—"
  const date = new Date(epochMs)
  if (Number.isNaN(date.getTime())) return "—"
  try {
    return new Intl.DateTimeFormat(options.locale ?? "ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: options.timeZone,
    }).format(date)
  } catch {
    return "—"
  }
}

function near(target: number, value: number): boolean {
  return Math.abs(value - target) / target <= 0.05
}

function durationShort(seconds: number): string {
  if (seconds <= 0) return "Лим"
  if (seconds % 86400 === 0) return `${seconds / 86400}д`
  if (seconds % 3600 === 0) return `${seconds / 3600}ч`
  if (seconds % 60 === 0) return `${seconds / 60}м`
  return `${seconds}с`
}

function durationLabel(seconds: number): string {
  if (seconds <= 0) return "Окно лимита"
  if (seconds % 86400 === 0) return `Окно ${seconds / 86400} дн.`
  if (seconds % 3600 === 0) return `Окно ${seconds / 3600} ч`
  if (seconds % 60 === 0) return `Окно ${seconds / 60} мин`
  return `Окно ${seconds} с`
}

/**
 * Names a window by its duration instead of its position: Pro accounts can
 * return only a weekly window in `primary_window`.
 */
export function describeWindowDuration(windowSeconds: number): { readonly label: string; readonly shortLabel: string } {
  const seconds = Number.isFinite(windowSeconds) && windowSeconds > 0 ? windowSeconds : 0
  if (seconds > 0 && near(18_000, seconds)) return { label: "5-часовое окно", shortLabel: "5ч" }
  if (seconds > 0 && near(86_400, seconds)) return { label: "Суточное окно", shortLabel: "Сут" }
  if (seconds > 0 && near(604_800, seconds)) return { label: "Недельное окно", shortLabel: "Нед" }
  if (seconds > 0 && near(2_592_000, seconds)) return { label: "Месячное окно", shortLabel: "Мес" }
  if (seconds > 0 && near(31_536_000, seconds)) return { label: "Годовое окно", shortLabel: "Год" }
  return { label: durationLabel(seconds), shortLabel: durationShort(seconds) }
}

export function describeWindowUsage(
  window: WindowUsage,
  now: number = Date.now(),
  thresholds: MeterThresholds = DEFAULT_THRESHOLDS,
  timeZone?: string,
): WindowView {
  const descriptor = describeWindowDuration(window.windowSeconds)
  const percent = usedPercent(window.usedPercent)
  const remaining = Math.max(0, 100 - percent)
  const limited = window.limitReached || percent >= 100
  const msLeft = msUntil(window.resetsAt, now)
  return {
    id: window.id,
    label: descriptor.label,
    shortLabel: descriptor.shortLabel,
    percent,
    percentText: `${percent}%`,
    percentColumn: `${String(percent).padStart(3)}%`,
    remaining,
    remainingText: `${remaining}%`,
    tone: meterTone(percent, limited, thresholds),
    limited,
    countdownCompact: formatCountdownCompact(msLeft),
    countdownVerbose: formatCountdownVerbose(msLeft),
    resetLocal: formatResetLocal(window.resetsAt, { timeZone }),
  }
}

export function formatAmount(value: string): string {
  if (!value) return ""
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return value
  return String(Number(parsed.toFixed(2)))
}

function unitLabel(unit: string): string {
  const normalized = unit.trim().toLowerCase()
  if (normalized === "credit" || normalized === "credits") return "кредитов"
  return unit.trim()
}

export function describeSpendControl(
  spendControl: SpendControlInfo,
  now: number = Date.now(),
  thresholds: MeterThresholds = DEFAULT_THRESHOLDS,
  timeZone?: string,
): SpendControlView | null {
  if (!spendControl.present) return null
  const percent = usedPercent(spendControl.usedPercent)
  const remaining = Math.max(0, 100 - percent)
  const limited = spendControl.reached || percent >= 100
  const msLeft = msUntil(spendControl.resetsAt, now)
  const unit = unitLabel(spendControl.unit)
  const suffix = unit ? ` ${unit}` : ""
  const used = formatAmount(spendControl.used) || "0"
  const limit = formatAmount(spendControl.limit) || "0"
  return {
    reached: limited,
    percent,
    percentText: `${percent}%`,
    remainingText: `${remaining}%`,
    tone: meterTone(percent, limited, thresholds),
    amountText: `использовано ${used} из ${limit}${suffix}`,
    resetLocal: formatResetLocal(spendControl.resetsAt, { timeZone }),
    countdownCompact: formatCountdownCompact(msLeft),
    countdownVerbose: formatCountdownVerbose(msLeft),
  }
}

export function creditsSummary(credits: CreditsInfo): string {
  if (!credits.present) return ""
  if (credits.unlimited) return "безлимитно"
  if (credits.hasCredits) {
    const balance = formatAmount(credits.balance)
    return balance ? `баланс ${balance}` : "есть"
  }
  const balance = formatAmount(credits.balance)
  if (balance && Number(balance) > 0) return `баланс ${balance}`
  if (credits.overageLimitReached) return "лимит превышения исчерпан"
  return ""
}

const PLAN_LABELS: Readonly<Record<string, string>> = {
  free: "Free",
  plus: "Plus",
  pro: "Pro",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
  education: "Edu",
}

export function planLabel(plan: string | null | undefined): string {
  const raw = typeof plan === "string" ? plan.trim() : ""
  if (!raw) return ""
  const normalized = raw.toLowerCase()
  if (PLAN_LABELS[normalized]) return PLAN_LABELS[normalized]!
  return normalized
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

export function kindLabel(kind: ProfileKind): string {
  switch (kind) {
    case "chatgpt":
      return "ChatGPT"
    case "token-sharing":
      return "Sign in with ChatGPT"
    case "api-key":
      return "API-ключ"
    case "external":
      return "Внешний ключ"
    case "unknown":
      return "OpenAI"
  }
}

export function profileTypeLabel(profile: Pick<ProfileSnapshot, "kind" | "plan">): string {
  if (profile.kind === "chatgpt") return planLabel(profile.plan) || "ChatGPT"
  return kindLabel(profile.kind)
}

export function latestFetchedAt(views: readonly Pick<ProfileView, "profile">[]): number {
  return views.reduce((latest, view) => Math.max(latest, view.profile.fetchedAt), 0)
}

export function buildProfileView(
  profile: ProfileSnapshot,
  now: number = Date.now(),
  thresholds: MeterThresholds = DEFAULT_THRESHOLDS,
  timeZone?: string,
): ProfileView {
  return {
    profile,
    typeLabel: profileTypeLabel(profile),
    windows: profile.windows.map((window) => describeWindowUsage(window, now, thresholds, timeZone)),
    additionalLimits: profile.additionalLimits.map((limit: AdditionalLimit): AdditionalLimitView => ({
      id: limit.id,
      name: limit.name,
      limitReached: limit.limitReached,
      windows: limit.windows.map((window) => describeWindowUsage(window, now, thresholds, timeZone)),
    })),
    spendControl: describeSpendControl(profile.spendControl, now, thresholds, timeZone),
    creditsSummary: creditsSummary(profile.credits),
  }
}

/** Short sidebar-safe explanation for an errored profile. */
export function compactError(code: string | undefined): string {
  switch (code) {
    case "needs_auth":
      return "требуется вход — /connect"
    case "credential_unavailable":
      return "доступ недоступен — /connect"
    case "unauthorized":
      return "вход отклонён — /connect"
    case "forbidden":
      return "доступ запрещён"
    case "timeout":
      return "сервис не ответил"
    case "network_error":
      return "нет связи с ChatGPT"
    case "invalid_response":
      return "некорректный ответ"
    case "http_error":
      return "ошибка сервиса"
    case "aborted":
      return "обновление отменено"
    default:
      return "ошибка обновления"
  }
}

/** Short start-screen note for profiles without a usable usage API. */
export function unsupportedNote(profile: Pick<ProfileSnapshot, "kind">): string {
  switch (profile.kind) {
    case "token-sharing":
      return `лимиты недоступны · ${CHATGPT_USAGE_LINK}`
    case "api-key":
      return "API-ключ · лимиты ChatGPT недоступны"
    case "external":
      return "внешний ключ · лимиты недоступны"
    default:
      return `лимиты недоступны · ${CHATGPT_USAGE_LINK}`
  }
}

export function resetRelative(countdownVerbose: string): string {
  if (countdownVerbose === "—") return ""
  if (countdownVerbose === "меньше минуты") return " · вот-вот"
  return ` · через ${countdownVerbose}`
}

export function profileCountLabel(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} профиль`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} профиля`
  return `${count} профилей`
}

export function normalizeThresholds(input: unknown): MeterThresholds {
  const raw = isRecord(input) ? input : {}
  const warningAt =
    typeof raw.warningAt === "number" && Number.isFinite(raw.warningAt)
      ? clamp(raw.warningAt, 0, 100)
      : DEFAULT_THRESHOLDS.warningAt
  const dangerCandidate =
    typeof raw.dangerAt === "number" && Number.isFinite(raw.dangerAt)
      ? clamp(raw.dangerAt, 0, 100)
      : DEFAULT_THRESHOLDS.dangerAt
  return {
    warningAt,
    dangerAt: Math.max(warningAt, dangerCandidate),
  }
}

export type { ProfileErrorInfo }
