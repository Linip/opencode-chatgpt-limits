import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import {
  CLOCK_TICK_MS,
  CREDENTIAL_SETTLE_DELAY_MS,
  STARTUP_RETRY_DELAYS_MS,
  USAGE_SETTLE_DELAY_MS,
  buildProfileView,
  compactError,
  draftProfileNote,
  draftResetLabel,
  activePillProfile,
  formatUpdatedAt,
  isOpenAIProvider,
  isTransientStartupError,
  normalizeGuiOptions,
  pillHelpText,
  progressTone,
  resetRelative,
  toneToken,
} from "./format"
import type {
  GuiOptions,
  MeterThresholds,
  ProfileErrorInfo,
  ProfileSnapshot,
  ProfileView,
  SpendControlView,
  WindowView,
} from "./types"
import { parseRpcFailure, parseSnapshot, unwrapRpcOutput } from "./usage"

const RPC_ID = "chatgpt-limits"
const RPC_METHOD = "get"
const DIALOG_ID = "limits"
const TITLEBAR_ICON = "chatgpt-limits:openai"
// Matches the session header's context usage trigger: 16 pt glyph, 13/440 metric text at 20 pt.
const HEADER_ICON_SIZE = 16
const HEADER_TEXT_STYLE = {
  size: 13,
  weight: 440,
  lineHeight: 20,
  tracking: -0.04,
} as const

function errorMessage(caught: unknown): string {
  if (caught && typeof caught === "object" && "message" in caught) {
    const message = (caught as { message?: unknown }).message
    if (typeof message === "string" && message) return message
  }
  return "неизвестная ошибка"
}

function profilesCountLabel(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} профиль`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} профиля`
  return `${count} профилей`
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const Composer = ctx.GetService("Composer")
  const Dialog = ctx.GetService("Dialog")
  const options: GuiOptions = normalizeGuiOptions(ctx.options)

  const changed = ctx.CreateSignal()
  const clock = ctx.CreateSignal()

  let profiles: ProfileSnapshot[] | null = null
  let error: ProfileErrorInfo | null = null
  let loading = true
  let refreshing = false

  let disposed = false
  let inFlight: Promise<void> | null = null
  let inFlightFresh = false
  let startupRetries = 0
  let debounceTimer: number | null = null

  function clearDebounce(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  function profileViews(now: number, thresholds: MeterThresholds = options.thresholds): ProfileView[] {
    if (!profiles) return []
    return profiles.map((profile) => buildProfileView(profile, now, thresholds))
  }

  function latestFetchedAt(views: readonly ProfileView[]): number {
    return views.reduce((latest, view) => Math.max(latest, view.profile.fetchedAt), 0)
  }

  async function requestSnapshot(fresh: boolean): Promise<{ snapshot?: { profiles: ProfileSnapshot[]; fetchedAt: number }; error?: ProfileErrorInfo }> {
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

  async function fetchOnce(fresh: boolean): Promise<void> {
    let retryScheduled = false
    try {
      const result = await requestSnapshot(fresh)
      if (disposed) return
      if (result.snapshot) {
        clearDebounce()
        startupRetries = 0
        profiles = result.snapshot.profiles
        error = null
      } else {
        const info = result.error ?? { code: "internal", message: "Не удалось получить лимиты OpenAI." }
        if (info.code === "aborted") return
        if (profiles === null && startupRetries < STARTUP_RETRY_DELAYS_MS.length && isTransientStartupError(info.code)) {
          // The GUI half can load before the server RPC is registered or the
          // server is connected; stay in the loading state and retry shortly.
          const delay = STARTUP_RETRY_DELAYS_MS[startupRetries]!
          startupRetries += 1
          retryScheduled = true
          error = null
          loading = true
          scheduleRefresh(delay)
        } else {
          error = info
        }
      }
    } catch (caught) {
      if (!disposed) {
        error = { code: "internal", message: `Внутренняя ошибка плагина: ${errorMessage(caught)}` }
      }
    } finally {
      if (!disposed) {
        if (!retryScheduled) loading = false
        refreshing = false
        changed.Fire()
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
    refreshing = true
    inFlightFresh = fresh
    changed.Fire()
    let current: Promise<void>
    current = fetchOnce(fresh).finally(() => {
      if (inFlight === current) {
        inFlight = null
        inFlightFresh = false
      }
    })
    inFlight = current
    return current
  }

  function scheduleRefresh(delayMs: number): void {
    if (disposed) return
    clearDebounce()
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void refresh(true)
    }, delayMs)
  }

  function openLimits(): void {
    clearDebounce()
    Dialog.Open(DIALOG_ID, { openedAt: Date.now() })
    void refresh(true)
  }

  // ---- Session header pill -------------------------------------------------

  function buildPill(view: View): UiNode {
    const views = profileViews(Date.now())
    const onPress = view.Handler(() => {
      openLimits()
    })
    const base = {
      key: "openai-pill",
      align: "center" as const,
      gap: 8,
      h: 28,
      px: 6,
      radius: 6,
      hover: "surface-hover" as const,
      press: "surface-press" as const,
      cursor: "pointer" as const,
      role: "button" as const,
      onPress,
    }
    if (views.length === 0) {
      if (profiles === null && error) {
        return ui.row(
          {
            ...base,
            label: "OpenAI: не удалось загрузить лимиты. Открыть подробности",
            help: pillHelpText(undefined, error.message, false),
          },
          [
            ui.icon("warning", { size: HEADER_ICON_SIZE, tone: "warning" }),
            ui.text("—", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
          ],
        )
      }
      if (profiles === null) {
        return ui.row({ ...base, label: "OpenAI: загрузка лимитов", help: "Загрузка лимитов OpenAI…" }, [
          ui.icon("refresh", { size: HEADER_ICON_SIZE, color: "text-weak", spin: true }),
          ui.text("…", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
        ])
      }
      return ui.row(
        {
          ...base,
          label: "OpenAI: профили не подключены. Открыть лимиты",
          help: pillHelpText(undefined, error?.message, false),
        },
        [
          ui.icon("warning", { size: HEADER_ICON_SIZE, tone: "warning" }),
          ui.text("—", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
        ],
      )
    }

    const active = activePillProfile(views)
    const help = pillHelpText(active, error?.message, true)
    if (!active) {
      return ui.row({ ...base, label: "OpenAI: нет активного профиля. Открыть подробности", help }, [
        ui.icon("warning", { size: HEADER_ICON_SIZE, tone: "warning" }),
        ui.text("—", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
      ])
    }

    const window = active.windows[0]
    if (!window) {
      return ui.row({ ...base, label: "OpenAI: лимиты активного профиля недоступны. Открыть подробности", help }, [
        ui.icon("warning", { size: HEADER_ICON_SIZE, tone: "warning" }),
        ui.text("—", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
      ])
    }

    const focusStale = active.profile.status === "error"
    const focusLimited = active.windows.some((item) => item.limited)
    const alert = focusLimited || focusStale || error !== null
    const label = `OpenAI: осталось ${window.remainingText} (${window.label.toLowerCase()}, профиль ${active.profile.label}). Открыть лимиты`
    return ui.row({ ...base, label, help }, [
      alert
        ? ui.icon("warning", { size: HEADER_ICON_SIZE, tone: focusLimited ? "danger" : "warning" })
        : ui.icon(TITLEBAR_ICON, { size: HEADER_ICON_SIZE, color: "text-weak" }),
      ui.text(window.remainingText, { ...HEADER_TEXT_STYLE, color: toneToken(window.tone), tabular: true }),
    ])
  }

  function renderPill(view: View, props: SlotPropsMap["session.header"]): UiNode | null {
    // Read the composer selection outside the memo so the host subscribes to model changes.
    const model = Composer.Model()
    if (props.active === false || !isOpenAIProvider(model?.providerId)) return null
    return view.Memo("openai-session-header", `${changed.Version()}:${clock.Version()}`, () => buildPill(view))!
  }

  // ---- New-session draft card ----------------------------------------------

  function draftMeter(item: WindowView): UiNode {
    return ui.col({ key: `gpt-draft-${item.id}`, grow: 1, shrink: true, minW: 150, gap: 4 }, [
      ui.row({ w: "full", justify: "between", align: "center", gap: 6 }, [
        ui.text(item.label, {
          size: 12,
          weight: "medium",
          color: "text-base",
          noWrap: true,
          truncate: true,
          shrink: true,
        }),
        ui.text(item.percentText, {
          size: 12,
          weight: "semibold",
          color: toneToken(item.tone),
          tabular: true,
          noWrap: true,
        }),
      ]),
      ui.progressBar({
        value: item.percent,
        max: 100,
        tone: progressTone(item.tone),
        height: 4,
        label: `${item.label}: использовано ${item.percentText}${item.limited ? ", лимит исчерпан" : ""}`,
      }),
      ui.row({ w: "full", justify: "between", align: "center", gap: 6 }, [
        ui.text(item.limited ? "лимит исчерпан" : `осталось ${item.remainingText}`, {
          size: 11,
          color: item.limited ? toneToken(item.tone) : "text-weak",
          weight: item.limited ? "medium" : "regular",
          noWrap: true,
        }),
        ui.text(draftResetLabel(item), {
          size: 11,
          color: "text-weaker",
          tabular: true,
          noWrap: true,
        }),
      ]),
    ])
  }

  function draftProfileRow(view: ProfileView): UiNode {
    const profile = view.profile
    const windows = view.windows.slice(0, 2)
    const left: UiNode[] = []
    if (profile.active) {
      left.push(ui.text("●", { size: 10, color: "status-success", noWrap: true, label: "Активный профиль" }))
    }
    left.push(
      ui.text(profile.label, {
        size: 12,
        weight: "semibold",
        color: "text-base",
        noWrap: true,
        truncate: true,
        shrink: true,
      }),
      ui.text(view.typeLabel, { size: 11, color: "text-weak", noWrap: true, truncate: true, shrink: true }),
    )
    if (profile.status === "error") {
      left.push(ui.icon("warning", { size: 13, tone: "warning" }))
    }
    const body: UiNode[] = [
      ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.row({ gap: 6, align: "center", shrink: true }, left),
      ]),
    ]
    if (profile.status === "unsupported") {
      body.push(
        ui.text(draftProfileNote(profile), {
          size: 11,
          color: "text-weak",
          wrap: true,
        }),
      )
    } else if (windows.length > 0) {
      body.push(ui.row({ key: `gpt-draft-windows-${profile.id}`, w: "full", wrap: true, align: "start", gap: 14 }, windows.map(draftMeter)))
      if (profile.status === "error") {
        body.push(
          ui.text(compactError(profile.error.code), {
            size: 11,
            color: "status-warning",
            wrap: true,
          }),
        )
      }
    } else if (profile.status === "error") {
      body.push(
        ui.text(compactError(profile.error.code), {
          size: 12,
          color: "status-warning",
          wrap: true,
        }),
      )
    } else {
      body.push(ui.text("Лимиты не указаны", { size: 11, color: "text-weak" }))
    }
    return ui.col({ key: `gpt-draft-profile-${profile.id}`, w: "full", gap: 6 }, body)
  }

  function buildDraft(view: View, now: number): UiNode {
    const views = profileViews(now)
    const anyProblem =
      views.some(
        (item) =>
          item.profile.status === "error" ||
          item.windows.some((window) => window.limited) ||
          item.additionalLimits.some((limit) => limit.limitReached),
      ) || error !== null
    const anyLimited = views.some(
      (item) =>
        item.profile.status === "error" ||
        item.windows.some((window) => window.limited) ||
        item.additionalLimits.some((limit) => limit.limitReached),
    )

    const icon =
      profiles === null && error
        ? ui.icon("warning", { size: 14, tone: "warning" })
        : profiles === null
          ? ui.icon("refresh", { size: 13, color: "text-weak", spin: true })
          : anyProblem
            ? ui.icon("warning", { size: 14, tone: anyLimited ? "danger" : "warning" })
            : ui.icon(TITLEBAR_ICON, { size: 14, color: "text-weak" })

    const updatedAt = latestFetchedAt(views)
    const subtitle = refreshing
      ? "обновление…"
      : error
        ? "данные устарели"
        : profiles === null
          ? "загрузка…"
          : profiles.length === 0
            ? "нет подключённых профилей"
            : `${profilesCountLabel(profiles.length)} · обновлено в ${formatUpdatedAt(updatedAt)}`

    const brand = ui.row({ key: "gpt-draft-brand", gap: 6, align: "center", shrink: false }, [
      icon,
      ui.col({ gap: 0 }, [
        ui.text("OpenAI", { size: 12, weight: "semibold", color: "text-weak", noWrap: true }),
        ui.text(subtitle, {
          size: 11,
          color: error ? "status-warning" : "text-weaker",
          tabular: !error && !refreshing,
          noWrap: true,
        }),
      ]),
    ])

    const children: UiNode[] = [brand]
    if (views.length > 0) {
      children.push(ui.divider({ key: "gpt-draft-divider-top", w: "full", color: "border-weak" }))
      views.forEach((item, index) => {
        if (index > 0) {
          children.push(ui.divider({ key: `gpt-draft-divider-${index}`, w: "full", color: "border-weak" }))
        }
        children.push(draftProfileRow(item))
      })
      children.push(
        ui.row({ key: "gpt-draft-hint", w: "full", justify: "between", align: "center", gap: 8 }, [
          ui.text("Нажмите, чтобы открыть подробности", { size: 11, color: "text-weaker", noWrap: true }),
          ui.text("лимиты подписки ChatGPT", { size: 11, color: "text-weaker", noWrap: true }),
        ]),
      )
    } else {
      children.push(
        ui.text(
          error
            ? compactError(error.code)
            : profiles === null
              ? "Загрузка лимитов OpenAI…"
              : "OpenAI не подключён — выполните /connect в OpenCode и добавьте профиль",
          {
            key: "gpt-draft-status",
            size: 12,
            color: error ? "status-warning" : "text-weak",
            wrap: true,
            grow: 1,
            shrink: true,
          },
        ),
      )
    }

    const label =
      views.length > 0
        ? `OpenAI: ${profilesCountLabel(views.length)}. Открыть лимиты профилей`
        : "OpenAI: открыть лимиты профилей"

    return ui.frame(
      {
        key: "gpt-draft-card",
        w: "full",
        direction: "col",
        align: "start",
        gap: 10,
        px: 12,
        py: 10,
        fill: "surface-1",
        border: "border-weak",
        borderWidth: 1,
        radius: 10,
        hover: "surface-hover",
        press: "surface-press",
        cursor: "pointer",
        role: "button",
        label,
        onPress: view.Handler(() => {
          openLimits()
        }),
      },
      children,
    )
  }

  function renderDraft(view: View): UiNode {
    return view.Memo("gpt-draft", `${changed.Version()}:${clock.Version()}`, () =>
      ui.col({ w: "full" }, [buildDraft(view, Date.now())]),
    )!
  }

  // ---- Detailed dialog -----------------------------------------------------

  function dialogWindow(item: WindowView, key: string, label?: string): UiNode {
    return ui.col({ key, w: "full", gap: 6 }, [
      ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.text(label ?? item.label, { size: 13, weight: "semibold", color: "text-strong" }),
        ui.text(item.percentText, { size: 13, weight: "semibold", color: toneToken(item.tone), tabular: true }),
      ]),
      ui.progressBar({
        value: item.percent,
        max: 100,
        tone: progressTone(item.tone),
        height: 8,
        label: `${label ?? item.label}: использовано ${item.percentText}${item.limited ? ", лимит исчерпан" : ""}`,
      }),
      ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.text(item.limited ? "Лимит исчерпан" : `Осталось ${item.remainingText}`, {
          size: 12,
          color: item.limited ? toneToken(item.tone) : "text-weak",
          weight: item.limited ? "medium" : "regular",
        }),
        item.resetLocal !== "—"
          ? ui.text(`Сброс: ${item.resetLocal}${resetRelative(item.countdownVerbose)}`, {
              size: 12,
              color: "text-weaker",
              tabular: true,
              textAlign: "end",
            })
          : ui.text("Время сброса неизвестно", { size: 12, color: "text-weaker", textAlign: "end" }),
      ]),
    ])
  }

  function dialogSpendControl(control: SpendControlView, key: string): UiNode {
    return ui.col({ key, w: "full", gap: 6 }, [
      ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.text("Лимит расходов", { size: 13, weight: "semibold", color: "text-strong" }),
        ui.text(control.percentText, { size: 13, weight: "semibold", color: toneToken(control.tone), tabular: true }),
      ]),
      ui.progressBar({
        value: control.percent,
        max: 100,
        tone: progressTone(control.tone),
        height: 8,
        label: `Лимит расходов: ${control.amountText}`,
      }),
      ui.text(control.amountText, {
        size: 12,
        color: control.reached ? toneToken(control.tone) : "text-weak",
        weight: control.reached ? "medium" : "regular",
      }),
      control.resetLocal !== "—"
        ? ui.text(`Сброс: ${control.resetLocal}${resetRelative(control.countdownVerbose)}`, {
            size: 12,
            color: "text-weaker",
            tabular: true,
          })
        : null,
    ])
  }

  function warningBanner(key: string, title: string, message?: string): UiNode {
    const children: UiNode[] = [
      ui.row({ gap: 6, align: "center" }, [
        ui.icon("warning", { size: 14, tone: "warning" }),
        ui.text(title, { size: 12, weight: "semibold", color: "status-warning" }),
      ]),
    ]
    if (message) {
      children.push(ui.text(message, { size: 12, color: "text-weak", w: "full", wrap: true }))
    }
    return ui.col({ key, w: "full", gap: 4, pad: 10, radius: 8, fill: "status-warning-bg" }, children)
  }

  function profileSection(view: ProfileView): UiNode {
    const profile = view.profile
    const headerLeft: UiNode[] = []
    if (profile.active) {
      headerLeft.push(ui.text("●", { size: 10, color: "status-success", label: "Активный профиль" }))
    }
    headerLeft.push(
      ui.text(profile.label, { size: 13, weight: "semibold", color: "text-strong" }),
      ui.text(`· ${view.typeLabel}`, { size: 12, color: "text-weak" }),
    )
    if (profile.active) {
      headerLeft.push(ui.text("· активный профиль", { size: 11, color: "status-success" }))
    }

    const children: UiNode[] = [
      ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.row({ gap: 6, align: "center", wrap: true, shrink: true }, headerLeft),
        profile.fetchedAt > 0
          ? ui.text(`обновлено в ${formatUpdatedAt(profile.fetchedAt)}`, {
              size: 11,
              color: "text-weaker",
              tabular: true,
              noWrap: true,
            })
          : ui.text("", { size: 11 }),
      ]),
    ]

    if (profile.status === "unsupported") {
      children.push(
        ui.text(profile.error.message, { size: 12, color: "text-weak", w: "full", wrap: true }),
      )
      if (profile.usageUrl) {
        children.push(
          ui.text(`Использование: ${profile.usageUrl}`, { size: 12, color: "text-base", w: "full", wrap: true }),
        )
      }
    } else if (view.windows.length === 0 && profile.status === "error") {
      children.push(warningBanner(`gpt-error-${profile.id}`, "Не удалось получить лимиты", profile.error.message))
    } else if (view.windows.length === 0) {
      children.push(
        ui.text("ChatGPT не вернул активных окон лимитов для этого профиля.", {
          size: 12,
          color: "text-weak",
          w: "full",
          wrap: true,
        }),
      )
    }

    view.windows.forEach((item, index) => {
      children.push(dialogWindow(item, `gpt-profile-${profile.id}-window-${item.id}-${index}`))
    })

    if (view.additionalLimits.length > 0) {
      children.push(
        ui.text("Дополнительные лимиты", { size: 12, weight: "semibold", color: "text-weak" }),
      )
      view.additionalLimits.forEach((limit) => {
        limit.windows.forEach((item, index) => {
          children.push(
            dialogWindow(
              item,
              `gpt-profile-${profile.id}-extra-${limit.id}-${item.id}-${index}`,
              `${limit.name} · ${item.label.toLowerCase()}`,
            ),
          )
        })
      })
    }

    if (view.spendControl) {
      children.push(dialogSpendControl(view.spendControl, `gpt-profile-${profile.id}-spend`))
    }

    if (view.creditsSummary) {
      children.push(ui.text(`Кредиты: ${view.creditsSummary}`, { size: 12, color: "text-weak" }))
    }

    if (view.windows.length > 0 && profile.status === "error") {
      children.push(
        warningBanner(
          `gpt-stale-${profile.id}`,
          "Данные могут быть устаревшими",
          profile.error.message,
        ),
      )
    }

    return ui.col(
      {
        key: `gpt-profile-${profile.id}`,
        w: "full",
        gap: 8,
        pad: 12,
        radius: 8,
        fill: "surface-1",
        border: "border-weak",
        borderWidth: 1,
      },
      children,
    )
  }

  function buildDialog(view: View, now: number): UiNode {
    const views = profileViews(now)
    const updatedAt = latestFetchedAt(views)

    const metaText = refreshing
      ? "Обновление…"
      : profiles !== null
        ? updatedAt > 0
          ? `Обновлено в ${formatUpdatedAt(updatedAt)}`
          : "Нет данных"
        : loading
          ? "Загрузка…"
          : "Нет данных"

    const content: UiNode[] = [
      ui.row({ key: "gpt-dialog-meta", w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.row({ gap: 6, align: "center" }, [
          ui.icon("clock", { size: 13, color: "text-weak" }),
          ui.text(metaText, { size: 12, color: "text-weak", tabular: true }),
        ]),
        ui.button({
          key: "gpt-refresh",
          text: "Обновить",
          icon: "refresh",
          size: "small",
          variant: "outline",
          loading: refreshing,
          onPress: view.Handler(() => {
            void refresh(true)
          }),
        }),
      ]),
    ]

    if (error && profiles !== null) {
      content.push(warningBanner("gpt-dialog-rpc-stale", "Данные могут быть устаревшими", error.message))
    }

    if (views.length > 0) {
      views.forEach((item) => content.push(profileSection(item)))
    } else if (error) {
      content.push(warningBanner("gpt-dialog-rpc-error", "Не удалось получить лимиты", error.message))
    } else if (profiles === null || loading) {
      content.push(
        ui.row({ key: "gpt-dialog-loading", gap: 8, align: "center", pad: 6 }, [
          ui.icon("refresh", { size: 14, color: "text-weak", spin: true }),
          ui.text("Загрузка лимитов OpenAI…", { size: 12, color: "text-weak" }),
        ]),
      )
    } else {
      content.push(
        ui.col({ key: "gpt-dialog-empty", w: "full", gap: 6, pad: 10, radius: 8, fill: "surface-1" }, [
          ui.text("OpenAI не подключён", { size: 12, weight: "semibold", color: "text-strong" }),
          ui.text("Выполните /connect в OpenCode, выберите OpenAI и добавьте профиль.", {
            size: 12,
            color: "text-weak",
            w: "full",
            wrap: true,
          }),
        ]),
      )
    }

    const description =
      views.length > 0 ? `Подключено: ${profilesCountLabel(views.length)}` : "Подключённые профили OpenAI"

    return ui.col({ w: "full", gap: 0 }, [
      ui.dialogHeader({
        key: "gpt-dialog-header",
        title: "OpenAI — лимиты профилей",
        description,
      }),
      ui.col({ w: "full", px: 16, pb: 16, gap: 14, maxH: 560, scrollY: true }, content),
    ])
  }

  function renderDialog(view: View): UiNode {
    return view.Memo("gpt-dialog", `${changed.Version()}:${clock.Version()}`, () => buildDialog(view, Date.now()))!
  }

  // ---- Contributions and lifecycle -----------------------------------------

  if (options.showDraftPanel) {
    ctx.AddSlot({
      id: "draft-limits",
      at: "new-session.composer.after",
      render: (view) => renderDraft(view),
    })
  }

  if (options.showSessionHeader) {
    // Order 5 places the pill left of the built-in context usage trigger (order 10).
    ctx.AddSlot({
      id: "header-pill",
      at: "session.header",
      order: 5,
      render: (view, props) => renderPill(view, props),
    })
  }

  ctx.AddDialog({
    id: DIALOG_ID,
    title: "OpenAI — лимиты профилей",
    size: "normal",
    render: (view) => renderDialog(view),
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
    scheduleRefresh(USAGE_SETTLE_DELAY_MS)
  })
  Server.OnEvent("credential.").Connect((event) => {
    const data = event?.data as { integrationID?: unknown } | undefined
    if (data && data.integrationID === options.integrationId) {
      scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
    }
  })
  Server.OnEvent("integration.").Connect(() => {
    scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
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
    scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
  }
  Servers.Changed.Connect(refreshOnServerChange)
  Server.Connected.Connect((connected) => {
    refreshOnServerChange()
    if (connected && !disposed && !loading) void refresh(true)
  })

  const refreshTimer = setInterval(() => {
    void refresh(true)
  }, options.refreshIntervalMs)
  const clockTimer = setInterval(() => {
    if (!disposed) clock.Fire()
  }, CLOCK_TICK_MS)

  ctx.Disposing.Connect(() => {
    disposed = true
    clearInterval(refreshTimer)
    clearInterval(clockTimer)
    clearDebounce()
  })

  void refresh(false)
})
