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
