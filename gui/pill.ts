import ui from "@opencode/ui"
import { TITLEBAR_ICON, activePillProfile, isOpenAIProvider, pillHelpText, toneToken } from "./format"
import type { ProfileErrorInfo, ProfileSnapshot, ProfileView } from "./types"

// Matches the session header's context usage trigger: 16 pt glyph, 13/440 metric text at 20 pt.
const HEADER_ICON_SIZE = 16
const HEADER_TEXT_STYLE = {
  size: 13,
  weight: 440,
  lineHeight: 20,
  tracking: -0.04,
} as const

export interface PillRenderDeps {
  readonly getModel: () => { readonly providerId?: string | null } | null | undefined
  readonly getViews: () => ProfileView[]
  readonly getProfiles: () => readonly ProfileSnapshot[] | null
  readonly getError: () => ProfileErrorInfo | null
  readonly getMemoVersion: () => string
  readonly openLimits: () => void
}

function buildPill(
  view: View,
  deps: PillRenderDeps,
  views: ProfileView[],
  profiles: readonly ProfileSnapshot[] | null,
  error: ProfileErrorInfo | null,
): UiNode {
  const onPress = view.Handler(() => {
    deps.openLimits()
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

export function renderPill(view: View, props: SlotPropsMap["session.header"], deps: PillRenderDeps): UiNode | null {
  // Read the composer selection outside the memo so the host subscribes to model changes.
  const model = deps.getModel()
  if (props.active === false || !isOpenAIProvider(model?.providerId)) return null
  return view.Memo("openai-session-header", deps.getMemoVersion(), () =>
    buildPill(view, deps, deps.getViews(), deps.getProfiles(), deps.getError()),
  )!
}
