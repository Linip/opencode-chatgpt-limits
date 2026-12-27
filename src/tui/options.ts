import { normalizeThresholds, type MeterThresholds } from "../format"

export const DEFAULT_REFRESH_INTERVAL_MS = 60_000
export const MIN_REFRESH_INTERVAL_MS = 10_000
export const MAX_REFRESH_INTERVAL_MS = 600_000

export interface UiOptions {
  readonly refreshIntervalMs: number
  readonly showHomePanel: boolean
  readonly showSidebar: boolean
  readonly thresholds: MeterThresholds
  readonly integrationId: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function normalizeUiOptions(input: unknown): UiOptions {
  const raw = isRecord(input) ? input : {}
  const refreshIntervalMs =
    typeof raw.refreshIntervalMs === "number" && Number.isFinite(raw.refreshIntervalMs)
      ? Math.min(MAX_REFRESH_INTERVAL_MS, Math.max(MIN_REFRESH_INTERVAL_MS, Math.round(raw.refreshIntervalMs)))
      : DEFAULT_REFRESH_INTERVAL_MS
  return {
    refreshIntervalMs,
    showHomePanel: raw.showHomePanel !== false,
    showSidebar: raw.showSidebar !== false,
    thresholds: normalizeThresholds(raw),
    integrationId:
      typeof raw.integrationId === "string" && raw.integrationId.trim() ? raw.integrationId.trim() : "openai",
  }
}
