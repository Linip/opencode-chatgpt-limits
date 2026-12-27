import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import {
  CREDENTIAL_SETTLE_DELAY_MS,
  USAGE_SETTLE_DELAY_MS,
  createLimitsPoller,
} from "./limits-poller"
import { LimitsRpc, type ProfileErrorInfo, type ProfileSnapshot } from "./rpc"
import { LimitsDialog } from "./tui/dialog"
import { HomePanel } from "./tui/home-panel"
import { normalizeUiOptions } from "./tui/options"
import { errorInfo, requestTuiSnapshot } from "./tui/request"
import { SidebarWidget } from "./tui/sidebar"
import type { LimitsState } from "./tui/state"

const CLOCK_TICK_MS = 30_000

export default Plugin.define({
  id: "chatgpt-limits.tui",
  setup(context) {
    const options = normalizeUiOptions(context.options)
    const rpc = context.client.rpc(LimitsRpc)
    const controller = new AbortController()

    const [profiles, setProfiles] = createSignal<ProfileSnapshot[]>([])
    const [error, setError] = createSignal<ProfileErrorInfo | null>(null)
    const [loading, setLoading] = createSignal(true)
    const [refreshing, setRefreshing] = createSignal(false)
    const [now, setNow] = createSignal(Date.now())

    const state: LimitsState = { profiles, error, loading, refreshing, now }

    const poller = createLimitsPoller({
      request: (fresh) => requestTuiSnapshot(rpc, fresh, controller.signal),
      onChange(next) {
        setProfiles([...(next.profiles ?? [])])
        setError(next.error)
        setLoading(next.loading)
        setRefreshing(next.refreshing)
      },
      refreshIntervalMs: options.refreshIntervalMs,
      internalError: errorInfo,
    })

    function scheduleRefresh(delayMs: number) {
      poller.scheduleRefresh(delayMs)
    }

    function openDialog() {
      poller.clearDebounce()
      context.ui.dialog.show(() => <LimitsDialog state={state} thresholds={options.thresholds} />)
      context.ui.dialog.set({ size: "large", centered: true })
      void poller.refresh(true)
    }

    // Prepend to `home.footer` so the profile panel sits above the built-in
    // footer status row, which the host appends to the same slot.
    const disposeHomePanel = options.showHomePanel
      ? context.ui.slot({
          prepend: "home.footer",
          render: () => <HomePanel state={state} thresholds={options.thresholds} />,
        })
      : undefined

    const disposeSidebar = options.showSidebar
      ? context.ui.slot({
          append: "sidebar.content",
          render: () => <SidebarWidget state={state} thresholds={options.thresholds} />,
        })
      : undefined

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "chatgpt-limits.show",
          title: "OpenAI: лимиты профилей",
          description: "Показать лимиты всех подключённых профилей OpenAI",
          group: "OpenAI",
          palette: true,
          slash: { name: "gpt-limits", aliases: ["openai-limits", "chatgpt-limits"] },
          run: () => {
            openDialog()
          },
        },
      ],
    }))

    const disposeEvents: Array<() => void> = []
    for (const event of ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"] as const) {
      disposeEvents.push(
        context.data.on(event, () => {
          scheduleRefresh(USAGE_SETTLE_DELAY_MS)
        }),
      )
    }
    for (const event of ["credential.updated", "credential.switched"] as const) {
      disposeEvents.push(
        context.data.on(event, (payload) => {
          const data = payload?.data as { integrationID?: unknown } | undefined
          if (data?.integrationID === options.integrationId) {
            scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
          }
        }),
      )
    }
    disposeEvents.push(
      context.data.on("integration.updated", () => {
        scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
      }),
    )

    let disposed = false
    const clock = setInterval(() => {
      if (!disposed) setNow(Date.now())
    }, CLOCK_TICK_MS)

    poller.start()

    return () => {
      disposed = true
      poller.dispose()
      controller.abort()
      clearInterval(clock)
      for (const dispose of disposeEvents) dispose()
      disposeHomePanel?.()
      disposeSidebar?.()
    }
  },
})
