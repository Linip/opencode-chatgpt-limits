import { isRecord, nonEmptyString } from "./guards"

export const DEFAULT_INTEGRATION_ID = "openai"
export const DEFAULT_BASE_URL = "https://chatgpt.com/backend-api"
export const DEFAULT_TIMEOUT_MS = 15_000
export const DEFAULT_CACHE_TTL_MS = 10_000

export interface ServerOptions {
  readonly integrationId: string
  readonly baseUrl: string
  readonly timeoutMs: number
  readonly cacheTtlMs: number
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
