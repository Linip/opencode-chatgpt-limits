import { Plugin } from "@opencode/plugin"
import { loadProfileSources } from "./profiles"
import { LimitsRpc } from "./rpc"
import { UsageError, createLimitsService, normalizeServerOptions } from "./service"
import { PLUGIN_VERSION } from "./version"

export default Plugin.define({
  id: "chatgpt-limits",
  async setup(ctx) {
    const options = normalizeServerOptions(ctx.options)
    const service = createLimitsService({
      ...options,
      loadProfiles: () => loadProfileSources(ctx, options),
      userAgent: `chatgpt-limits-plugin/${PLUGIN_VERSION} opencode/${ctx.app.version}`,
    })

    const registration = await ctx.rpc.register(LimitsRpc, {
      get: async (input, call) => {
        const fresh = typeof input === "object" && input !== null && (input as { fresh?: unknown }).fresh === true
        try {
          return await service.get({ fresh }, call.signal)
        } catch (error) {
          if (error instanceof UsageError) {
            return call.error("unavailable", error.message, { code: error.code })
          }
          console.error("[chatgpt-limits] unexpected error while loading usage", {
            name: error instanceof Error ? error.name : typeof error,
          })
          return call.error("unavailable", "Не удалось получить лимиты OpenAI из-за внутренней ошибки.", {
            code: "internal",
          })
        }
      },
    })

    return () => registration.dispose()
  },
})
