import ui from "@opencode/ui"
import {
  TITLEBAR_ICON,
  compactError,
  draftProfileNote,
  draftResetLabel,
  formatUpdatedAt,
  latestFetchedAt,
  profileCountLabel,
  progressTone,
  toneToken,
} from "./format"
import type { ProfileErrorInfo, ProfileSnapshot, ProfileView, WindowView } from "./types"

export interface DraftRenderDeps {
  readonly getViews: (now: number) => ProfileView[]
  readonly getProfiles: () => readonly ProfileSnapshot[] | null
  readonly getError: () => ProfileErrorInfo | null
  readonly getRefreshing: () => boolean
  readonly getMemoVersion: () => string
  readonly openLimits: () => void
}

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
      ui.text(item.remainingText, {
        size: 12,
        weight: "semibold",
        color: toneToken(item.tone),
        tabular: true,
        noWrap: true,
      }),
    ]),
    ui.progressBar({
      value: item.remaining,
      max: 100,
      tone: progressTone(item.tone),
      height: 4,
      label: `${item.label}: осталось ${item.remainingText}${item.limited ? ", лимит исчерпан" : ""}`,
    }),
    ui.row({ w: "full", justify: item.limited ? "between" : "end", align: "center", gap: 6 }, [
      ...(item.limited
        ? [
            ui.text("лимит исчерпан", {
              size: 11,
              color: toneToken(item.tone),
              weight: "medium",
              noWrap: true,
            }),
          ]
        : []),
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

function buildDraft(view: View, now: number, deps: DraftRenderDeps): UiNode {
  const views = deps.getViews(now)
  const profiles = deps.getProfiles()
  const error = deps.getError()
  const refreshing = deps.getRefreshing()
  const anyLimited = views.some(
    (item) =>
      item.profile.status === "error" ||
      item.windows.some((window) => window.limited) ||
      item.additionalLimits.some((limit) => limit.limitReached),
  )
  const anyProblem = anyLimited || error !== null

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
          : `${profileCountLabel(profiles.length)} · обновлено в ${formatUpdatedAt(updatedAt)}`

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
      ? `OpenAI: ${profileCountLabel(views.length)}. Открыть лимиты профилей`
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
        deps.openLimits()
      }),
    },
    children,
  )
}

export function renderDraft(view: View, deps: DraftRenderDeps): UiNode {
  return view.Memo("gpt-draft", deps.getMemoVersion(), () =>
    ui.col({ w: "full" }, [buildDraft(view, Date.now(), deps)]),
  )!
}
