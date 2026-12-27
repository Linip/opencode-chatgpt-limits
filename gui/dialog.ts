import ui from "@opencode/ui"
import {
  compactError,
  formatUpdatedAt,
  latestFetchedAt,
  profileCountLabel,
  progressTone,
  resetRelative,
  toneToken,
} from "./format"
import type { ProfileErrorInfo, ProfileSnapshot, ProfileView, SpendControlView, WindowView } from "./types"

export interface DialogRenderDeps {
  readonly getViews: (now: number) => ProfileView[]
  readonly getProfiles: () => readonly ProfileSnapshot[] | null
  readonly getError: () => ProfileErrorInfo | null
  readonly getLoading: () => boolean
  readonly getRefreshing: () => boolean
  readonly getMemoVersion: () => string
  readonly refresh: (fresh: boolean) => Promise<void> | void
}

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

function buildDialog(view: View, now: number, deps: DialogRenderDeps): UiNode {
  const views = deps.getViews(now)
  const profiles = deps.getProfiles()
  const error = deps.getError()
  const loading = deps.getLoading()
  const refreshing = deps.getRefreshing()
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
          void deps.refresh(true)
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
    views.length > 0 ? `Подключено: ${profileCountLabel(views.length)}` : "Подключённые профили OpenAI"

  return ui.col({ w: "full", gap: 0 }, [
    ui.dialogHeader({
      key: "gpt-dialog-header",
      title: "OpenAI — лимиты профилей",
      description,
    }),
    ui.col({ w: "full", px: 16, pb: 16, gap: 14, maxH: 560, scrollY: true }, content),
  ])
}

export function renderDialog(view: View, deps: DialogRenderDeps): UiNode {
  return view.Memo("gpt-dialog", deps.getMemoVersion(), () => buildDialog(view, Date.now(), deps))!
}
