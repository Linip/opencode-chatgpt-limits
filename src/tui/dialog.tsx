import { usePlugin } from "@opencode/plugin/tui"
import { For, Show, createMemo, type Accessor } from "solid-js"
import {
  DIALOG_BAR_WIDTH,
  barSegments,
  formatUpdatedAt,
  profileCountLabel,
  resetRelative,
  type MeterThresholds,
  type ProfileView,
  type WindowView,
} from "../format"
import type { ProfileErrorInfo } from "../rpc"
import type { LimitsState } from "./state"
import { latestFetchedAt, toneColor, useProfileViews } from "./shared"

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

export function LimitsDialog(props: { readonly state: LimitsState; readonly thresholds: MeterThresholds }) {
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
          {views().length > 0 ? `Подключено: ${profileCountLabel(views().length)}` : "Подключённые профили OpenAI"}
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
