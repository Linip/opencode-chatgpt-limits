import { Rpc } from "@opencode/plugin/rpc"

const windowSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    usedPercent: { type: "number", minimum: 0, maximum: 100 },
    windowSeconds: { type: "number", minimum: 0 },
    /** Unix epoch milliseconds; 0 means the reset time is unknown. */
    resetsAt: { type: "number", minimum: 0 },
    limitReached: { type: "boolean" },
  },
  required: ["id", "usedPercent", "windowSeconds", "resetsAt", "limitReached"],
  additionalProperties: false,
} as const

const additionalLimitSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    limitReached: { type: "boolean" },
    windows: { type: "array", items: windowSchema },
  },
  required: ["id", "name", "limitReached", "windows"],
  additionalProperties: false,
} as const

const spendControlSchema = {
  type: "object",
  properties: {
    present: { type: "boolean" },
    reached: { type: "boolean" },
    limit: { type: "string" },
    used: { type: "string" },
    remaining: { type: "string" },
    usedPercent: { type: "number", minimum: 0, maximum: 100 },
    resetsAt: { type: "number", minimum: 0 },
    unit: { type: "string" },
    source: { type: "string" },
  },
  required: ["present", "reached", "limit", "used", "remaining", "usedPercent", "resetsAt", "unit", "source"],
  additionalProperties: false,
} as const

const creditsSchema = {
  type: "object",
  properties: {
    present: { type: "boolean" },
    hasCredits: { type: "boolean" },
    unlimited: { type: "boolean" },
    balance: { type: "string" },
    overageLimitReached: { type: "boolean" },
  },
  required: ["present", "hasCredits", "unlimited", "balance", "overageLimitReached"],
  additionalProperties: false,
} as const

const profileErrorSchema = {
  type: "object",
  properties: {
    code: { type: "string" },
    message: { type: "string" },
  },
  required: ["code", "message"],
  additionalProperties: false,
} as const

const profileSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    active: { type: "boolean" },
    kind: { type: "string", enum: ["chatgpt", "token-sharing", "api-key", "external", "unknown"] },
    method: { type: "string" },
    plan: { type: "string" },
    status: { type: "string", enum: ["ok", "unsupported", "error"] },
    fetchedAt: { type: "number" },
    windows: { type: "array", items: windowSchema },
    additionalLimits: { type: "array", items: additionalLimitSchema },
    spendControl: spendControlSchema,
    credits: creditsSchema,
    error: profileErrorSchema,
    usageUrl: { type: "string" },
  },
  required: [
    "id",
    "label",
    "active",
    "kind",
    "method",
    "plan",
    "status",
    "fetchedAt",
    "windows",
    "additionalLimits",
    "spendControl",
    "credits",
    "error",
    "usageUrl",
  ],
  additionalProperties: false,
} as const

/**
 * RPC contract shared by the server, TUI and GUI parts of the plugin.
 * The server resolves every connected OpenAI profile and never sends access
 * tokens or refresh tokens to the TUI or GUI.
 */
export const LimitsRpc = Rpc.define({
  id: "chatgpt-limits",
  methods: {
    get: {
      input: {
        type: "object",
        properties: {
          fresh: { type: "boolean" },
        },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          profiles: { type: "array", items: profileSchema },
          fetchedAt: { type: "number" },
        },
        required: ["profiles", "fetchedAt"],
        additionalProperties: false,
      },
      errors: {
        unavailable: {
          type: "object",
          properties: {
            code: { type: "string" },
          },
          required: ["code"],
          additionalProperties: false,
        },
      },
    },
  },
  events: {},
} as const)

export type ProfileKind = "chatgpt" | "token-sharing" | "api-key" | "external" | "unknown"

export type ProfileStatus = "ok" | "unsupported" | "error"

export interface WindowUsage {
  id: string
  usedPercent: number
  windowSeconds: number
  /** Unix epoch milliseconds; 0 when unknown. */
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

export const PROFILE_ERROR_CODES = [
  "",
  "needs_auth",
  "credential_unavailable",
  "unauthorized",
  "forbidden",
  "http_error",
  "timeout",
  "network_error",
  "invalid_response",
  "aborted",
  "internal",
  "integration_unavailable",
  "token_sharing",
  "api_key",
  "unsupported_credential",
  "rpc_error",
] as const

export type ProfileErrorCode = (typeof PROFILE_ERROR_CODES)[number]

export function normalizeProfileErrorCode(value: string | undefined): ProfileErrorCode {
  const raw = value?.trim()
  if (!raw) return ""
  if (raw === "unavailable") return "internal"
  if (raw.startsWith("rpc.")) return "rpc_error"
  return (PROFILE_ERROR_CODES as readonly string[]).includes(raw) ? (raw as ProfileErrorCode) : "internal"
}

export interface ProfileErrorInfo {
  code: ProfileErrorCode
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
  /** Unix epoch milliseconds of the last successful usage read; 0 when none. */
  fetchedAt: number
  windows: WindowUsage[]
  additionalLimits: AdditionalLimit[]
  spendControl: SpendControlInfo
  credits: CreditsInfo
  /** Empty strings when there is no error/reason. */
  error: ProfileErrorInfo
  usageUrl: string
}

export interface LimitsSnapshot {
  profiles: ProfileSnapshot[]
  fetchedAt: number
}
