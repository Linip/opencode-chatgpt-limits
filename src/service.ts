import type { LimitsSnapshot, ProfileErrorInfo, ProfileSnapshot } from "./rpc"
import { createUsageCache } from "./cache"
import { classifySource, errorProfile, okProfile } from "./classify"
import { UsageError } from "./errors"
import { requestProfileUsage, type FetchLike } from "./http"
import type { ServerOptions } from "./options"
import type { ProfileSource } from "./profile-source"

export type { UsageErrorCode } from "./errors"
export { UsageError } from "./errors"
export { accountIdFromCredential } from "./auth"
export { CHATGPT_USAGE_URL, SUPPORTED_OAUTH_METHODS, TOKEN_SHARING_METHOD } from "./constants"
export {
  DEFAULT_BASE_URL,
  DEFAULT_CACHE_TTL_MS,
  DEFAULT_INTEGRATION_ID,
  DEFAULT_TIMEOUT_MS,
  normalizeServerOptions,
  type ServerOptions,
} from "./options"
export type { CredentialValue, ProfileSource } from "./profile-source"
export { parseUsageResponse, type ProfileUsageData } from "./usage-parse"
export type { FetchLike } from "./http"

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
  const cache = createUsageCache(options.cacheTtlMs, now)

  async function resolveProfile(source: ProfileSource, fresh: boolean, signal?: AbortSignal): Promise<ProfileSnapshot> {
    const classified = classifySource(source)
    if ("snapshot" in classified) return classified.snapshot
    try {
      const data = await cache.fetch(
        source.id,
        (internalSignal) =>
          requestProfileUsage({
            source: classified.source,
            accessToken: classified.accessToken,
            accountId: classified.accountId,
            options,
            fetchImpl,
            now,
            userAgent,
            signal: internalSignal,
          }),
        fresh,
        signal,
      )
      return okProfile(source, classified.kind, classified.method, data)
    } catch (error) {
      const info: ProfileErrorInfo =
        error instanceof UsageError
          ? { code: error.code, message: error.message }
          : { code: "internal", message: "Не удалось получить лимиты профиля OpenAI из-за внутренней ошибки." }
      return errorProfile(source, classified.kind, classified.method, info, cache.peek(source.id))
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
