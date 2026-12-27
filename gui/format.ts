import type {
  AdditionalLimit,
  CreditsInfo,
  GuiOptions,
  MeterThresholds,
  MeterTone,
  ProfileKind,
  ProfileSnapshot,
  ProfileView,
  SpendControlInfo,
  SpendControlView,
  WindowUsage,
  WindowView,
} from "./types"

export const CHATGPT_USAGE_LINK = "chatgpt.com/settings/usage"
export const OPENAI_PROVIDER_ID = "openai"
export const TITLEBAR_ICON = "chatgpt-limits:openai"

export const DEFAULT_THRESHOLDS: MeterThresholds = {
  warningAt: 70,
  dangerAt: 90,
}

export const DEFAULT_REFRESH_INTERVAL_MS = 60_000
export const MIN_REFRESH_INTERVAL_MS = 10_000
export const MAX_REFRESH_INTERVAL_MS = 600_000
export const STARTUP_RETRY_DELAYS_MS = [500, 1_500, 3_000, 5_000] as const
export const USAGE_SETTLE_DELAY_MS = 1_500
export const CREDENTIAL_SETTLE_DELAY_MS = 300
export const CLOCK_TICK_MS = 30_000

export type ProgressTone = "success" | "warning" | "danger"
export type StatusToken = "status-success" | "status-warning" | "status-danger"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function usedPercent(value: number): number {
  return Math.round(clamp(value, 0, 100))
}

export function meterTone(
  percent: number,
  limitReached: boolean,
  thresholds: MeterThresholds = DEFAULT_THRESHOLDS,
): MeterTone {
  if (limitReached || percent >= 100) return "danger"
  if (percent >= thresholds.dangerAt) return "danger"
  if (percent >= thresholds.warningAt) return "warning"
  return "ok"
}

export function toneToken(tone: MeterTone): StatusToken {
  switch (tone) {
    case "ok":
      return "status-success"
    case "warning":
      return "status-warning"
    case "danger":
      return "status-danger"
  }
}

export function progressTone(tone: MeterTone): ProgressTone {
  switch (tone) {
    case "ok":
      return "success"
    case "warning":
      return "warning"
    case "danger":
      return "danger"
  }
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

export function msUntil(resetsAt: number, now: number = Date.now()): number {
  if (!Number.isFinite(resetsAt) || resetsAt <= 0) return Number.NaN
  return resetsAt - now
}

const MONTHS_SHORT = [
  "янв.",
  "февр.",
  "мар.",
  "апр.",
  "мая",
  "июн.",
  "июл.",
  "авг.",
  "сент.",
  "окт.",
  "нояб.",
  "дек.",
] as const

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

/** Local reset time in Russian, e.g. `27 дек. 2026 г., 08:56`. */
export function formatResetLocal(resetsAt: number): string {
  if (!Number.isFinite(resetsAt) || resetsAt <= 0) return "—"
  const date = new Date(resetsAt)
  if (Number.isNaN(date.getTime())) return "—"
  const month = MONTHS_SHORT[date.getMonth()] ?? ""
  return `${date.getDate()} ${month} ${date.getFullYear()} г., ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** Local wall-clock time of a fetch, e.g. `05:54`. */
export function formatUpdatedAt(epochMs: number): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return "—"
  const date = new Date(epochMs)
  if (Number.isNaN(date.getTime())) return "—"
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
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

/** Names a window by its duration, not by `primary`/`secondary` position. */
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
    remaining,
    remainingText: `${remaining}%`,
    tone: meterTone(percent, limited, thresholds),
    limited,
    countdownCompact: formatCountdownCompact(msLeft),
    countdownVerbose: formatCountdownVerbose(msLeft),
    resetLocal: formatResetLocal(window.resetsAt),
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
): SpendControlView | null {
  if (!spendControl.present) return null
  const percent = usedPercent(spendControl.usedPercent)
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
    tone: meterTone(percent, limited, thresholds),
    amountText: `использовано ${used} из ${limit}${suffix}`,
    resetLocal: formatResetLocal(spendControl.resetsAt),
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
): ProfileView {
  return {
    profile,
    typeLabel: profileTypeLabel(profile),
    windows: profile.windows.map((window) => describeWindowUsage(window, now, thresholds)),
    additionalLimits: profile.additionalLimits.map((limit: AdditionalLimit) => ({
      id: limit.id,
      name: limit.name,
      limitReached: limit.limitReached,
      windows: limit.windows.map((window) => describeWindowUsage(window, now, thresholds)),
    })),
    spendControl: describeSpendControl(profile.spendControl, now, thresholds),
    creditsSummary: creditsSummary(profile.credits),
  }
}

export function draftResetLabel(item: WindowView): string {
  if (item.countdownCompact === "сейчас") return "сброс вот-вот"
  if (item.countdownCompact === "<1м") return "сброс <1м"
  if (item.countdownCompact === "—") return "сброс —"
  return `сброс через ${item.countdownCompact}`
}

export function compactError(code: string | undefined): string {
  switch (code) {
    case "needs_auth":
      return "Профиль требует повторного входа — выполните /connect"
    case "credential_unavailable":
      return "Не удалось получить доступ к профилю — выполните /connect"
    case "unauthorized":
      return "Профиль OpenAI отклонил вход — выполните /connect"
    case "forbidden":
      return "Доступ к лимитам ChatGPT запрещён"
    case "timeout":
      return "Сервис ChatGPT не ответил вовремя"
    case "network_error":
      return "Нет связи с сервером OpenCode или ChatGPT"
    case "invalid_response":
      return "ChatGPT вернул некорректный ответ"
    case "http_error":
      return "Сервис ChatGPT временно недоступен"
    case "rpc_error":
      return "Серверная часть плагина ещё не загрузилась"
    case "aborted":
      return "Обновление отменено"
    default:
      return "Не удалось загрузить лимиты OpenAI"
  }
}

export function draftProfileNote(profile: Pick<ProfileSnapshot, "kind" | "status" | "error">): string {
  if (profile.status === "error") return `⚠ ${compactError(profile.error.code)}`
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

export function isOpenAIProvider(providerId: string | null | undefined): boolean {
  return providerId === OPENAI_PROVIDER_ID
}

/** The compact session-header pill only represents the active OpenAI profile. */
export function activePillProfile(views: readonly ProfileView[]): ProfileView | undefined {
  return views.find((view) => view.profile.active)
}

export function profileSummary(view: ProfileView): string {
  const profile = view.profile
  if (profile.status === "unsupported") return `${profile.label} — лимиты недоступны`
  if (view.windows.length === 0) {
    return profile.status === "error"
      ? `${profile.label} — ${compactError(profile.error.code)}`
      : `${profile.label} — лимиты не указаны`
  }
  const type = view.typeLabel ? ` (${view.typeLabel})` : ""
  const windows = view.windows.map((window) => `${window.shortLabel.toLowerCase()} осталось ${window.remainingText}`).join(", ")
  const stale = profile.status === "error" ? ", данные устарели" : ""
  return `${profile.label}${type} — ${windows}${stale}`
}

export function pillHelpText(active: ProfileView | undefined, errorText?: string, hasProfiles = true): string {
  if (!active) return hasProfiles ? "OpenAI: нет активного профиля" : "OpenAI не подключён — выполните /connect"
  const help = `OpenAI: ${profileSummary(active)}`
  return errorText ? `${help} · ошибка обновления: ${errorText}` : help
}

export function isTransientStartupError(code: string): boolean {
  return (
    code === "network_error" ||
    code === "timeout" ||
    code === "http_error" ||
    code === "invalid_response" ||
    code === "integration_unavailable" ||
    code === "rpc_error" ||
    code === "internal" ||
    code.startsWith("rpc.")
  )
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

export function normalizeGuiOptions(input: unknown): GuiOptions {
  const raw = isRecord(input) ? input : {}
  const refreshIntervalMs =
    typeof raw.refreshIntervalMs === "number" && Number.isFinite(raw.refreshIntervalMs)
      ? Math.min(MAX_REFRESH_INTERVAL_MS, Math.max(MIN_REFRESH_INTERVAL_MS, Math.round(raw.refreshIntervalMs)))
      : DEFAULT_REFRESH_INTERVAL_MS
  return {
    refreshIntervalMs,
    showDraftPanel: raw.showDraftPanel !== false,
    // `showTitlebar` is the legacy name of the session-header pill option.
    showSessionHeader: raw.showSessionHeader !== false && raw.showTitlebar !== false,
    thresholds: normalizeThresholds(raw),
    integrationId:
      typeof raw.integrationId === "string" && raw.integrationId.trim() ? raw.integrationId.trim() : "openai",
  }
}
