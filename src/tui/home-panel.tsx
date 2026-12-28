import { usePlugin } from "@opencode/plugin/tui"
import { For, Show, createMemo } from "solid-js"
import {
  SIDEBAR_BAR_WIDTH,
  compactError,
  formatUpdatedAt,
  progressBar,
  unsupportedNote,
  type MeterThresholds,
  type ProfileView,
} from "../format"
import type { LimitsState } from "./state"
import { latestFetchedAt, toneColor, useProfileViews } from "./shared"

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
                  <text fg={color()}>{progressBar(window.remaining, SIDEBAR_BAR_WIDTH)}</text>
                  <text fg={color()}>{window.remainingText}</text>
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

export function HomePanel(props: { readonly state: LimitsState; readonly thresholds: MeterThresholds }) {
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
