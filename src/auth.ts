import { isRecord, nonEmptyString } from "./guards"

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
