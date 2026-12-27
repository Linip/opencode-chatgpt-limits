import { usePlugin } from "@opencode/plugin/tui"
import { createMemo } from "solid-js"
import { buildProfileView, latestFetchedAt, type MeterThresholds, type MeterTone, type ProfileView } from "../format"
import type { LimitsState } from "./state"

export { latestFetchedAt }

export type Theme = ReturnType<typeof usePlugin>["theme"]

export function toneColor(theme: Theme, tone: MeterTone) {
  switch (tone) {
    case "ok":
      return theme.text.feedback.success.base
    case "warning":
      return theme.text.feedback.warning.base
    case "danger":
      return theme.text.feedback.error.base
  }
}

export function useProfileViews(state: LimitsState, thresholds: MeterThresholds) {
  return createMemo<ProfileView[]>(() => {
    const now = state.now()
    return state.profiles().map((profile) => buildProfileView(profile, now, thresholds))
  })
}
