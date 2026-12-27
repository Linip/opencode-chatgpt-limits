import type {
  AdditionalLimit,
  CreditsInfo,
  SpendControlInfo,
  WindowUsage,
} from "./rpc"
import { UsageError } from "./errors"
import { clampPercent, finiteNumber, isRecord, nonEmptyString, scalarText } from "./guards"

export interface ProfileUsageData {
  readonly plan: string
  readonly windows: WindowUsage[]
  readonly additionalLimits: AdditionalLimit[]
  readonly spendControl: SpendControlInfo
  readonly credits: CreditsInfo
  readonly fetchedAt: number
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

export function emptySpendControl(): SpendControlInfo {
  return { present: false, reached: false, limit: "", used: "", remaining: "", usedPercent: 0, resetsAt: 0, unit: "", source: "" }
}

export function emptyCredits(): CreditsInfo {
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
        limitReached: parsed.limitReached,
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
        limitReached: parsed.limitReached,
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
