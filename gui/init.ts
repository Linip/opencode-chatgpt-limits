import plugin from "@opencode/plugin"
import {
  CLOCK_TICK_MS,
  CREDENTIAL_SETTLE_DELAY_MS,
  USAGE_SETTLE_DELAY_MS,
  buildProfileView,
  normalizeGuiOptions,
} from "./format"
import { renderDialog } from "./dialog"
import { renderDraft } from "./draft"
import { renderPill } from "./pill"
import { createLimitsPoller, type PollerOutcome } from "./poller"
import type { GuiOptions, ProfileErrorInfo, ProfileSnapshot, ProfileView } from "./types"
import { parseRpcFailure, parseSnapshot, unwrapRpcOutput } from "./usage"

const RPC_ID = "chatgpt-limits"
const RPC_METHOD = "get"
const DIALOG_ID = "limits"

function errorMessage(caught: unknown): string {
  if (caught && typeof caught === "object" && "message" in caught) {
    const message = (caught as { message?: unknown }).message
    if (typeof message === "string" && message) return message
  }
  return "неизвестная ошибка"
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const Composer = ctx.GetService("Composer")
  const Dialog = ctx.GetService("Dialog")
  const options: GuiOptions = normalizeGuiOptions(ctx.options)

  const changed = ctx.CreateSignal()
  const clock = ctx.CreateSignal()

  let disposed = false

  async function requestSnapshot(fresh: boolean): Promise<PollerOutcome> {
    if (!Server.IsLive()) {
      return {
        error: {
          code: "network_error",
          message: "Сервер OpenCode недоступен. Подключитесь к серверу и попробуйте снова.",
        },
      }
    }
    let response: ServerResponse
    try {
      response = await Server.RpcAsync(RPC_ID, RPC_METHOD, { fresh })
    } catch (caught) {
      return {
        error: {
          code: "network_error",
          message: `Не удалось вызвать сервер OpenCode: ${errorMessage(caught)}`,
        },
      }
    }
    if (!response || !response.ok) {
      return { error: parseRpcFailure(response ?? { status: 0 }) }
    }
    const parsed = parseSnapshot(unwrapRpcOutput(response.json))
    if (!parsed) {
      return {
        error: {
          code: "invalid_response",
          message:
            "OpenCode вернул неожиданный ответ RPC. Убедитесь, что серверная часть плагина chatgpt-limits загружена и обновлена.",
        },
      }
    }
    return { snapshot: parsed }
  }

  const poller = createLimitsPoller({
    request: requestSnapshot,
    onChange() {
      changed.Fire()
    },
    refreshIntervalMs: options.refreshIntervalMs,
    internalError(caught): ProfileErrorInfo {
      return { code: "internal", message: `Внутренняя ошибка плагина: ${errorMessage(caught)}` }
    },
  })

  function profileViews(now: number): ProfileView[] {
    const profiles: readonly ProfileSnapshot[] | null = poller.state().profiles
    if (!profiles) return []
    return profiles.map((profile) => buildProfileView(profile, now, options.thresholds))
  }

  function memoVersion(): string {
    return `${changed.Version()}:${clock.Version()}`
  }

  function openLimits(): void {
    poller.clearDebounce()
    Dialog.Open(DIALOG_ID, { openedAt: Date.now() })
    void poller.refresh(true)
  }

  const pillDeps = {
    getModel: () => Composer.Model(),
    getViews: () => profileViews(Date.now()),
    getProfiles: () => poller.state().profiles,
    getError: () => poller.state().error,
    getMemoVersion: memoVersion,
    openLimits,
  }

  const draftDeps = {
    getViews: (now: number) => profileViews(now),
    getProfiles: () => poller.state().profiles,
    getError: () => poller.state().error,
    getRefreshing: () => poller.state().refreshing,
    getMemoVersion: memoVersion,
    openLimits,
  }

  const dialogDeps = {
    getViews: (now: number) => profileViews(now),
    getProfiles: () => poller.state().profiles,
    getError: () => poller.state().error,
    getLoading: () => poller.state().loading,
    getRefreshing: () => poller.state().refreshing,
    getMemoVersion: memoVersion,
    refresh: (fresh: boolean) => poller.refresh(fresh),
  }

  // ---- Contributions and lifecycle -----------------------------------------

  if (options.showDraftPanel) {
    ctx.AddSlot({
      id: "draft-limits",
      at: "new-session.composer.after",
      render: (view) => renderDraft(view, draftDeps),
    })
  }

  if (options.showSessionHeader) {
    // Order 5 places the pill left of the built-in context usage trigger (order 10).
    ctx.AddSlot({
      id: "header-pill",
      at: "session.header",
      order: 5,
      render: (view, props) => renderPill(view, props, pillDeps),
    })
  }

  ctx.AddDialog({
    id: DIALOG_ID,
    title: "OpenAI — лимиты профилей",
    size: "normal",
    render: (view) => renderDialog(view, dialogDeps),
  })

  ctx.AddCommand({
    id: "show",
    title: "OpenAI: лимиты профилей",
    description: "Показать лимиты всех подключённых профилей OpenAI",
    keywords: "openai chatgpt limits usage profiles лимиты профили квоты",
    group: "OpenAI",
    slash: { name: "gpt-limits" },
    run: () => {
      openLimits()
    },
  })

  Server.OnEvent("session.execution.").Connect(() => {
    poller.scheduleRefresh(USAGE_SETTLE_DELAY_MS)
  })
  Server.OnEvent("credential.").Connect((event) => {
    const data = event?.data as { integrationID?: unknown } | undefined
    if (data && data.integrationID === options.integrationId) {
      poller.scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
    }
  })
  Server.OnEvent("integration.").Connect(() => {
    poller.scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
  })

  let activeServerKey = ""
  function currentServerKey(): string {
    try {
      return Servers.Current() ?? ""
    } catch {
      return ""
    }
  }
  activeServerKey = currentServerKey()
  function refreshOnServerChange(): void {
    const next = currentServerKey()
    if (next === activeServerKey) return
    activeServerKey = next
    poller.scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
  }
  Servers.Changed.Connect(refreshOnServerChange)
  Server.Connected.Connect((connected) => {
    refreshOnServerChange()
    if (connected && !disposed && !poller.state().loading) void poller.refresh(true)
  })

  const clockTimer = setInterval(() => {
    if (!disposed) clock.Fire()
  }, CLOCK_TICK_MS)

  ctx.Disposing.Connect(() => {
    disposed = true
    clearInterval(clockTimer)
    poller.dispose()
  })

  poller.start()
})
