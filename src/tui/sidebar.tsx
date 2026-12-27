import { usePlugin } from "@opencode/plugin/tui"
import { For, Show } from "solid-js"
import {
  SIDEBAR_BAR_WIDTH,
  compactError,
  progressBar,
  type MeterThresholds,
  type ProfileView,
  type WindowView,
} from "../format"
import type { LimitsState } from "./state"
import { toneColor, useProfileViews } from "./shared"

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

export function SidebarWidget(props: { readonly state: LimitsState; readonly thresholds: MeterThresholds }) {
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
