import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { For, Show, createMemo, createSignal, type Accessor } from "solid-js"
import {
  DIALOG_BAR_WIDTH,
  SIDEBAR_BAR_WIDTH,
  barSegments,
  buildProfileView,
  compactError,
  formatUpdatedAt,
  normalizeThresholds,
  progressBar,
  resetRelative,
  unsupportedNote,
  type MeterThresholds,
  type MeterTone,
  type ProfileView,
  type WindowView,
} from "./format"
import { LimitsRpc, type LimitsSnapshot, type ProfileErrorInfo, type ProfileSnapshot } from "./rpc"

const DEFAULT_REFRESH_INTERVAL_MS = 60_000
const MIN_REFRESH_INTERVAL_MS = 10_000
const MAX_REFRESH_INTERVAL_MS = 600_000
const USAGE_SETTLE_DELAY_MS = 1_500
const CREDENTIAL_SETTLE_DELAY_MS = 300
const CLOCK_TICK_MS = 30_000
// The TUI can load slightly before the server part has registered its RPC,
// so transient startup failures are retried briefly before waiting for the
// regular refresh interval.
const STARTUP_RETRY_DELAYS_MS = [500, 1_500, 3_000, 5_000] as const

interface UiOptions {
  readonly refreshIntervalMs: number
  readonly showHomePanel: boolean
  readonly showSidebar: boolean
  readonly thresholds: MeterThresholds
  readonly integrationId: string
}

interface LimitsState {
  readonly profiles: Accessor<ProfileSnapshot[]>
  readonly error: Accessor<ProfileErrorInfo | null>
  readonly loading: Accessor<boolean>
  readonly refreshing: Accessor<boolean>
  /** Wall clock refreshed periodically so countdowns stay current even without new data. */
  readonly now: Accessor<number>
}

type Theme = ReturnType<typeof usePlugin>["theme"]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function normalizeUiOptions(input: unknown): UiOptions {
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

function toneColor(theme: Theme, tone: MeterTone) {
  switch (tone) {
    case "ok":
      return theme.text.feedback.success.base
    case "warning":
      return theme.text.feedback.warning.base
    case "danger":
      return theme.text.feedback.error.base
  }
}

function errorInfo(error: unknown): ProfileErrorInfo {
  if (isRecord(error)) {
    const message =
      typeof error.message === "string" && error.message ? error.message : "Не удалось получить лимиты OpenAI."
    const data = isRecord(error.data) ? error.data : undefined
    let code = typeof data?.code === "string" ? data.code : typeof error.type === "string" ? error.type : "internal"
    if (code === "unavailable") code = "internal"
    return { code, message }
  }
  if (error instanceof Error) {
    return {
      code: "network_error",
      message: `Не удалось связаться с сервером OpenCode: ${error.message || "неизвестная ошибка"}`,
    }
  }
  return { code: "internal", message: "Не удалось получить лимиты OpenAI." }
}

function isTransientStartupError(code: string): boolean {
  return (
    code === "network_error" ||
    code === "timeout" ||
    code === "http_error" ||
    code === "invalid_response" ||
    code === "integration_unavailable" ||
    code === "internal" ||
    code.startsWith("rpc.")
  )
}

function parseSnapshot(value: unknown): LimitsSnapshot {
  if (!isRecord(value) || !Array.isArray(value.profiles) || typeof value.fetchedAt !== "number") {
    throw new Error("Сервер вернул неожиданный ответ RPC")
  }
  return value as unknown as LimitsSnapshot
}

function useProfileViews(state: LimitsState, thresholds: MeterThresholds) {
  return createMemo<ProfileView[]>(() => {
    const now = state.now()
    return state.profiles().map((profile) => buildProfileView(profile, now, thresholds))
  })
}

function latestFetchedAt(views: readonly ProfileView[]): number {
  return views.reduce((latest, view) => Math.max(latest, view.profile.fetchedAt), 0)
}

function sidebarUnsupportedNote(view: ProfileView): string {
  switch (view.profile.kind) {
    case "token-sharing":
      return "нет API лимитов — /gpt-limits"
    case "api-key":
      return "API-ключ · нет лимитов ChatGPT"
    case "external":
      return "внешний ключ · лимитов нет"
    default:
      return "лимиты недоступны — /gpt-limits"
  }
}

function windowsCountLabel(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} профиль`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} профиля`
  return `${count} профилей`
}

// ---- Start screen panel ----------------------------------------------------

function HomeProfileRow(props: { readonly view: ProfileView }) {
  const context = usePlugin()
  const profile = () => props.view.profile
  const windows = () => props.view.windows.slice(0, 2)

  return (
    <box flexDirection="row" columnGap={1} width="100%">
      <box flexDirection="row" columnGap={1} flexShrink={0}>
        <Show when={profile().active}>
          <text fg={context.theme.text.feedback.success.base}>●</text>
        </Show>
        <text fg={context.theme.text.base}>
          <b>{profile().label}</b>
        </text>
        <text fg={context.theme.text.muted}>{`· ${props.view.typeLabel}`}</text>
      </box>

      <text fg={context.theme.text.faint}>—</text>

      <Show when={profile().status === "unsupported"}>
        <text fg={context.theme.text.muted} wrapMode="none">
          {unsupportedNote(profile())}
        </text>
      </Show>

      <Show when={profile().status === "error" && windows().length === 0}>
        <text fg={context.theme.text.feedback.warning.base} wrapMode="none">
          {`⚠ ${compactError(profile().error.code)}`}
        </text>
      </Show>

      <Show when={profile().status === "ok" && windows().length === 0}>
        <text fg={context.theme.text.muted} wrapMode="none">
          лимиты не указаны
        </text>
      </Show>

      <Show when={windows().length > 0}>
        <box flexDirection="row" columnGap={2}>
          <For each={windows()}>
            {(window) => {
              const color = () => toneColor(context.theme, window.tone)
              return (
                <box flexDirection="row" columnGap={1}>
                  <text fg={context.theme.text.muted}>{window.shortLabel}</text>
                  <text fg={color()}>{progressBar(window.percent, SIDEBAR_BAR_WIDTH)}</text>
                  <text fg={color()}>{window.percentText}</text>
                  <text fg={context.theme.text.muted}>{`· ${window.countdownCompact}`}</text>
                </box>
              )
            }}
          </For>
          <Show when={profile().status === "error"}>
            <text fg={context.theme.text.feedback.warning.base}>⚠</text>
          </Show>
        </box>
      </Show>
    </box>
  )
}

function HomePanel(props: { readonly state: LimitsState; readonly thresholds: MeterThresholds }) {
  const context = usePlugin()
  const views = useProfileViews(props.state, props.thresholds)
  const updatedAt = createMemo(() => latestFetchedAt(views()))

  return (
    <box flexDirection="column" width="100%" paddingLeft={2} paddingRight={2} marginBottom={1}>
      <box flexDirection="row" width="100%" justifyContent="space-between">
        <box flexDirection="row" columnGap={1}>
          <text fg={context.theme.text.base}>
            <b>OpenAI</b>
          </text>
          <text fg={context.theme.text.muted}>· лимиты профилей</text>
          <Show when={views().length > 0}>
            <text fg={context.theme.text.faint}>{`(${views().length})`}</text>
          </Show>
          <Show when={props.state.error()}>
            <text fg={context.theme.text.feedback.warning.base}>⚠</text>
          </Show>
        </box>
        <text fg={context.theme.text.faint}>
          {props.state.refreshing()
            ? "обновление…"
            : updatedAt() > 0
              ? `обновлено в ${formatUpdatedAt(updatedAt())}`
              : ""}
        </text>
      </box>

      <Show
        when={views().length > 0}
        fallback={
          <Show
            when={props.state.error()}
            fallback={
              <Show
                when={!props.state.loading()}
                fallback={<text fg={context.theme.text.muted}>Загрузка лимитов OpenAI…</text>}
              >
                <text fg={context.theme.text.muted}>OpenAI не подключён — выполните /connect и выберите OpenAI</text>
              </Show>
            }
          >
            <text fg={context.theme.text.feedback.warning.base}>⚠ ошибка загрузки — /gpt-limits</text>
          </Show>
        }
      >
        <For each={views()}>{(view) => <HomeProfileRow view={view} />}</For>
      </Show>
    </box>
  )
}

// ---- Session sidebar -------------------------------------------------------

function SidebarWindowRow(props: { readonly view: WindowView }) {
  const context = usePlugin()
  const color = () => toneColor(context.theme, props.view.tone)
  return (
    <box flexDirection="row" columnGap={1}>
      <text fg={context.theme.text.muted}>{props.view.shortLabel.padEnd(3)}</text>
      <text fg={color()}>{progressBar(props.view.percent, SIDEBAR_BAR_WIDTH)}</text>
      <text fg={color()}>{props.view.percentColumn}</text>
      <text fg={context.theme.text.muted}>{`· ${props.view.countdownCompact}`}</text>
    </box>
  )
}

function SidebarProfile(props: { readonly view: ProfileView }) {
  const context = usePlugin()
  const profile = () => props.view.profile
  const windows = () => props.view.windows

  return (
    <box flexDirection="column" width="100%" marginTop={1}>
      <box flexDirection="row" columnGap={1} width="100%">
        <Show when={profile().active}>
          <text fg={context.theme.text.feedback.success.base}>●</text>
        </Show>
        <text fg={context.theme.text.base}>
          <b>{profile().label}</b>
        </text>
        <text fg={context.theme.text.muted}>{`· ${props.view.typeLabel}`}</text>
      </box>

      <Show when={profile().status === "unsupported"}>
        <text fg={context.theme.text.muted}>{`⚠ ${sidebarUnsupportedNote(props.view)}`}</text>
      </Show>

      <Show when={profile().status === "error" && windows().length === 0}>
        <text fg={context.theme.text.feedback.warning.base}>{`⚠ ${compactError(profile().error.code)}`}</text>
      </Show>

      <Show when={profile().status === "ok" && windows().length === 0}>
        <text fg={context.theme.text.muted}>лимиты не указаны</text>
      </Show>

      <Show when={windows().length > 0}>
        <For each={windows()}>{(view) => <SidebarWindowRow view={view} />}</For>
        <Show when={profile().status === "error"}>
          <text fg={context.theme.text.feedback.warning.base}>{`⚠ ${compactError(profile().error.code)}`}</text>
        </Show>
      </Show>
    </box>
  )
}

function SidebarWidget(props: { readonly state: LimitsState; readonly thresholds: MeterThresholds }) {
  const context = usePlugin()
  const views = useProfileViews(props.state, props.thresholds)

  return (
    <box flexDirection="column" width="100%" marginTop={1}>
      <box flexDirection="row" width="100%" justifyContent="space-between">
        <text fg={context.theme.text.base}>
          <b>OpenAI</b>
        </text>
        <Show when={props.state.error()}>
          <text fg={context.theme.text.feedback.warning.base}>⚠</text>
        </Show>
      </box>

      <Show
        when={views().length > 0}
        fallback={
          <Show
            when={props.state.error()}
            fallback={
              <Show
                when={!props.state.loading()}
                fallback={<text fg={context.theme.text.muted}>Загрузка лимитов…</text>}
              >
                <text fg={context.theme.text.muted}>OpenAI не подключён — /connect</text>
              </Show>
            }
          >
            <text fg={context.theme.text.feedback.warning.base}>⚠ ошибка загрузки — /gpt-limits</text>
          </Show>
        }
      >
        <For each={views()}>{(view) => <SidebarProfile view={view} />}</For>
      </Show>
    </box>
  )
}

// ---- Detailed dialog -------------------------------------------------------

function DialogWindow(props: { readonly view: WindowView; readonly title?: string }) {
  const context = usePlugin()
  const color = () => toneColor(context.theme, props.view.tone)
  const bar = () => barSegments(props.view.percent, DIALOG_BAR_WIDTH)

  return (
    <box flexDirection="column" width="100%">
      <box flexDirection="row" width="100%" justifyContent="space-between">
        <text fg={context.theme.text.base}>
          <b>{props.title ?? props.view.label}</b>
        </text>
        <text fg={color()}>
          <b>{props.view.percentText}</b>
        </text>
      </box>
      <box flexDirection="row" columnGap={1}>
        <box flexDirection="row" columnGap={0}>
          <text fg={color()}>{bar().filled}</text>
          <text fg={context.theme.text.faint}>{bar().empty}</text>
        </box>
        <text fg={props.view.limited ? color() : context.theme.text.muted}>
          {props.view.limited
            ? `использовано ${props.view.percentText} · лимит исчерпан`
            : `использовано ${props.view.percentText} · осталось ${props.view.remainingText}`}
        </text>
      </box>
      <Show when={props.view.resetLocal !== "—"}>
        <text fg={context.theme.text.muted}>
          {`Сброс: ${props.view.resetLocal}${resetRelative(props.view.countdownVerbose)}`}
        </text>
      </Show>
    </box>
  )
}

function DialogSpendControl(props: { readonly view: ProfileView }) {
  const context = usePlugin()
  const spend = () => props.view.spendControl
  return (
    <Show when={spend()}>
      {(control: Accessor<NonNullable<ProfileView["spendControl"]>>) => {
        const color = () => toneColor(context.theme, control().tone)
        const bar = () => barSegments(control().percent, DIALOG_BAR_WIDTH)
        return (
          <box flexDirection="column" width="100%">
            <box flexDirection="row" width="100%" justifyContent="space-between">
              <text fg={context.theme.text.base}>
                <b>Лимит расходов</b>
              </text>
              <text fg={color()}>
                <b>{control().percentText}</b>
              </text>
            </box>
            <box flexDirection="row" columnGap={1}>
              <box flexDirection="row" columnGap={0}>
                <text fg={color()}>{bar().filled}</text>
                <text fg={context.theme.text.faint}>{bar().empty}</text>
              </box>
              <text fg={control().reached ? color() : context.theme.text.muted}>{control().amountText}</text>
            </box>
            <Show when={control().resetLocal !== "—"}>
              <text fg={context.theme.text.muted}>
                {`Сброс: ${control().resetLocal}${resetRelative(control().countdownVerbose)}`}
              </text>
            </Show>
          </box>
        )
      }}
    </Show>
  )
}

function ProfileCard(props: { readonly view: ProfileView }) {
  const context = usePlugin()
  const profile = () => props.view.profile
  const windows = () => props.view.windows
  const extras = () => props.view.additionalLimits

  return (
    <box flexDirection="column" width="100%" gap={1}>
      <box flexDirection="row" width="100%" justifyContent="space-between" columnGap={1}>
        <box flexDirection="row" columnGap={1}>
          <Show when={profile().active}>
            <text fg={context.theme.text.feedback.success.base}>●</text>
          </Show>
          <text fg={context.theme.text.base}>
            <b>{profile().label}</b>
          </text>
          <text fg={context.theme.text.muted}>{`· ${props.view.typeLabel}`}</text>
          <Show when={profile().active}>
            <text fg={context.theme.text.feedback.success.base}>· активный профиль</text>
          </Show>
        </box>
        <Show when={profile().fetchedAt > 0}>
          <text fg={context.theme.text.faint}>{`обновлено в ${formatUpdatedAt(profile().fetchedAt)}`}</text>
        </Show>
      </box>

      <Show when={profile().status === "unsupported"}>
        <box flexDirection="column" width="100%">
          <text fg={context.theme.text.muted} wrapMode="word">
            {profile().error.message}
          </text>
          <Show when={profile().usageUrl}>
            <text fg={context.theme.text.base} wrapMode="none">{`Использование: ${profile().usageUrl}`}</text>
          </Show>
        </box>
      </Show>

      <Show when={profile().status === "error" && windows().length === 0}>
        <text fg={context.theme.text.feedback.warning.base} wrapMode="word">{`⚠ ${profile().error.message}`}</text>
      </Show>

      <Show when={profile().status === "ok" && windows().length === 0}>
        <text fg={context.theme.text.muted}>ChatGPT не вернул активных окон лимитов для этого профиля.</text>
      </Show>

      <For each={windows()}>{(view) => <DialogWindow view={view} />}</For>

      <Show when={extras().length > 0}>
        <box flexDirection="column" width="100%" gap={1}>
          <text fg={context.theme.text.muted}>
            <b>Дополнительные лимиты</b>
          </text>
          <For each={extras()}>
            {(limit) => (
              <box flexDirection="column" width="100%" gap={1}>
                <For each={limit.windows}>
                  {(window) => <DialogWindow view={window} title={`${limit.name} · ${window.label.toLowerCase()}`} />}
                </For>
              </box>
            )}
          </For>
        </box>
      </Show>

      <DialogSpendControl view={props.view} />

      <Show when={props.view.creditsSummary}>
        <text fg={context.theme.text.muted}>{`Кредиты: ${props.view.creditsSummary}`}</text>
      </Show>

      <Show when={profile().status === "error" && windows().length > 0}>
        <text fg={context.theme.text.feedback.warning.base} wrapMode="word">
          {`⚠ Не удалось обновить данные, показаны последние известные. ${profile().error.message}`}
        </text>
      </Show>
    </box>
  )
}

function LimitsDialog(props: { readonly state: LimitsState; readonly thresholds: MeterThresholds }) {
  const context = usePlugin()
  const views = useProfileViews(props.state, props.thresholds)
  const updatedAt = createMemo(() => latestFetchedAt(views()))

  const refreshLabel = () => {
    if (props.state.refreshing()) return "обновление…"
    const latest = updatedAt()
    return latest > 0 ? `обновлено в ${formatUpdatedAt(latest)}` : ""
  }

  return (
    <box flexDirection="column" width="100%" gap={1}>
      <box flexDirection="column" width="100%">
        <box flexDirection="row" width="100%" justifyContent="space-between">
          <text fg={context.theme.text.base}>
            <b>OpenAI — лимиты профилей</b>
          </text>
          <text fg={context.theme.text.muted}>{refreshLabel()}</text>
        </box>
        <text fg={context.theme.text.muted}>
          {views().length > 0 ? `Подключено: ${windowsCountLabel(views().length)}` : "Подключённые профили OpenAI"}
        </text>
      </box>

      <Show when={props.state.error()}>
        {(error: Accessor<ProfileErrorInfo>) => (
          <text fg={context.theme.text.feedback.warning.base} wrapMode="word">{`⚠ ${error().message}`}</text>
        )}
      </Show>

      <Show
        when={views().length > 0}
        fallback={
          <Show
            when={props.state.error()}
            fallback={
              <Show
                when={!props.state.loading()}
                fallback={<text fg={context.theme.text.muted}>Загрузка лимитов OpenAI…</text>}
              >
                <text fg={context.theme.text.muted}>
                  OpenAI не подключён. Выполните /connect, выберите OpenAI и добавьте профиль.
                </text>
              </Show>
            }
          >
            <text fg={context.theme.text.muted}>Используйте /gpt-limits, чтобы повторить запрос.</text>
          </Show>
        }
      >
        <box flexDirection="column" width="100%" gap={2}>
          <For each={views()}>{(view) => <ProfileCard view={view} />}</For>
        </box>
      </Show>

      <text fg={context.theme.text.faint}>Esc — закрыть · /gpt-limits — обновить</text>
    </box>
  )
}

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

    let disposed = false
    let inFlight: Promise<void> | undefined
    let inFlightFresh = false
    let debounceTimer: ReturnType<typeof setTimeout> | undefined
    let startupRetries = 0

    async function fetchOnce(fresh: boolean): Promise<void> {
      let retryScheduled = false
      try {
        const result = parseSnapshot(await rpc.get({ fresh }, { signal: controller.signal }))
        if (disposed || controller.signal.aborted) return
        if (debounceTimer) {
          clearTimeout(debounceTimer)
          debounceTimer = undefined
        }
        startupRetries = 0
        setProfiles(result.profiles)
        setError(null)
      } catch (caught) {
        if (disposed || controller.signal.aborted) return
        const info = errorInfo(caught)
        if (info.code === "aborted") return
        if (profiles().length === 0 && startupRetries < STARTUP_RETRY_DELAYS_MS.length && isTransientStartupError(info.code)) {
          // Stay in the loading state while the startup handshake settles.
          const delay = STARTUP_RETRY_DELAYS_MS[startupRetries]!
          startupRetries += 1
          retryScheduled = true
          setError(null)
          scheduleRefresh(delay)
        } else {
          setError(info)
        }
      } finally {
        if (!disposed) {
          if (!retryScheduled) setLoading(false)
          setRefreshing(false)
        }
      }
    }

    async function refresh(fresh = false): Promise<void> {
      if (disposed) return
      while (inFlight) {
        if (!fresh || inFlightFresh) return inFlight
        await inFlight
        if (disposed) return
      }

      setRefreshing(true)
      inFlightFresh = fresh
      let current: Promise<void>
      current = fetchOnce(fresh).finally(() => {
        if (inFlight === current) {
          inFlight = undefined
          inFlightFresh = false
        }
      })
      inFlight = current
      return current
    }

    function scheduleRefresh(delayMs: number) {
      if (disposed) return
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined
        void refresh(true)
      }, delayMs)
    }

    function openDialog() {
      if (debounceTimer) {
        clearTimeout(debounceTimer)
        debounceTimer = undefined
      }
      context.ui.dialog.show(() => <LimitsDialog state={state} thresholds={options.thresholds} />)
      context.ui.dialog.set({ size: "large", centered: true })
      void refresh(true)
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
          if (payload.data.integrationID === options.integrationId) {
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

    const timer = setInterval(() => {
      void refresh(true)
    }, options.refreshIntervalMs)
    const clock = setInterval(() => {
      if (!disposed) setNow(Date.now())
    }, CLOCK_TICK_MS)

    void refresh(false)

    return () => {
      disposed = true
      controller.abort()
      clearInterval(timer)
      clearInterval(clock)
      if (debounceTimer) clearTimeout(debounceTimer)
      for (const dispose of disposeEvents) dispose()
      disposeHomePanel?.()
      disposeSidebar?.()
    }
  },
})
