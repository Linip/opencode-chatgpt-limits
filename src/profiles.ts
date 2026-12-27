import type { Context as PluginContext } from "@opencode/plugin/promise/plugin"
import { isRecord } from "./guards"
import type { ProfileSource } from "./profile-source"

type ConnectionLike =
  | { readonly type: "credential"; readonly id: string }
  | { readonly type: "env"; readonly name: string }

function isIntegrationNotFound(error: unknown): boolean {
  if (!isRecord(error)) return false
  if (error._tag === "IntegrationNotFoundError" || error.status === 404) return true
  return typeof error.message === "string" && /integration.*not found/i.test(error.message)
}

function sameConnection(active: ConnectionLike | undefined, connection: ConnectionLike): boolean {
  if (!active || active.type !== connection.type) return false
  if (active.type === "credential" && connection.type === "credential") return active.id === connection.id
  if (active.type === "env" && connection.type === "env") return active.name === connection.name
  return false
}

function cleanLabel(label: unknown, identity: unknown): string {
  if (typeof label === "string" && label.trim()) return label.trim()
  if (typeof identity === "string" && identity.trim()) return identity.trim()
  return "OpenAI"
}

function needsAuthMessage(label: string): string {
  return `Профиль OpenAI «${label}» требует повторного входа. Переподключите его через /connect.`
}

function credentialUnavailableMessage(label: string): string {
  return `Не удалось получить доступ к профилю OpenAI «${label}». Переподключите его через /connect.`
}

/**
 * Reads every OpenAI connection from OpenCode, including inactive profiles.
 * OpenCode's `connection.resolve` handles OAuth refreshes for any credential
 * connection, so expired tokens are renewed on the server without exposing
 * them to the TUI or GUI.
 */
export async function loadProfileSources(
  ctx: Pick<PluginContext, "integration">,
  options: { readonly integrationId: string },
): Promise<ProfileSource[]> {
  let integration
  try {
    const response = await ctx.integration.get({ integrationID: options.integrationId })
    integration = response.data
  } catch (error) {
    if (isIntegrationNotFound(error)) return []
    throw error
  }

  let active: ConnectionLike | undefined
  try {
    active = await ctx.integration.connection.active(options.integrationId)
  } catch {
    active = undefined
  }

  return Promise.all(
    integration.connections.map(async (connection): Promise<ProfileSource> => {
      if (connection.type === "env") {
        const base: ProfileSource = {
          id: `env:${connection.name}`,
          label: connection.name,
          active: sameConnection(active, connection),
          connectionType: "env",
          envName: connection.name,
        }
        if (connection.status?.status === "needs_auth") {
          return { ...base, resolveError: { code: "needs_auth", message: needsAuthMessage(connection.name) } }
        }
        return base
      }

      const label = cleanLabel(connection.label, connection.experimental?.identity)
      const base: ProfileSource = {
        id: connection.id,
        label,
        active: sameConnection(active, connection),
        connectionType: "credential",
        connectionMethod: connection.method,
      }
      if (connection.status?.status === "needs_auth") {
        return { ...base, resolveError: { code: "needs_auth", message: needsAuthMessage(label) } }
      }

      try {
        const value = await ctx.integration.connection.resolve(connection)
        if (!value) {
          return {
            ...base,
            resolveError: {
              code: "credential_unavailable",
              message: `OpenCode не вернул данные доступа профиля OpenAI «${label}». Переподключите его через /connect.`,
            },
          }
        }
        return { ...base, credential: value }
      } catch {
        return {
          ...base,
          resolveError: { code: "credential_unavailable", message: credentialUnavailableMessage(label) },
        }
      }
    }),
  )
}
