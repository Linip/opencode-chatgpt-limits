export type ProfileKind = "chatgpt" | "token-sharing" | "api-key" | "external" | "unknown"

export type ProfileStatus = "ok" | "unsupported" | "error"

export interface WindowUsage {
  id: string
  usedPercent: number
  windowSeconds: number
  resetsAt: number
  limitReached: boolean
}

export interface AdditionalLimit {
  id: string
  name: string
  limitReached: boolean
  windows: WindowUsage[]
}

export interface SpendControlInfo {
  present: boolean
  reached: boolean
  limit: string
  used: string
  remaining: string
  usedPercent: number
  resetsAt: number
  unit: string
  source: string
}

export interface CreditsInfo {
  present: boolean
  hasCredits: boolean
  unlimited: boolean
  balance: string
  overageLimitReached: boolean
}

export interface ProfileErrorInfo {
  code: string
  message: string
}

export interface ProfileSnapshot {
  id: string
  label: string
  active: boolean
  kind: ProfileKind
  method: string
  plan: string
  status: ProfileStatus
  fetchedAt: number
  windows: WindowUsage[]
  additionalLimits: AdditionalLimit[]
  spendControl: SpendControlInfo
  credits: CreditsInfo
  error: ProfileErrorInfo
  usageUrl: string
}

export interface LimitsSnapshot {
  profiles: ProfileSnapshot[]
  fetchedAt: number
}

export type MeterTone = "ok" | "warning" | "danger"

export interface MeterThresholds {
  readonly warningAt: number
  readonly dangerAt: number
}

export interface WindowView {
  readonly id: string
  readonly label: string
  readonly shortLabel: string
  readonly percent: number
  readonly percentText: string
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

export interface GuiOptions {
  readonly refreshIntervalMs: number
  readonly showDraftPanel: boolean
  readonly showSessionHeader: boolean
  readonly thresholds: MeterThresholds
  readonly integrationId: string
}
