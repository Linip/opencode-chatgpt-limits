import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import * as guiFormat from "../gui/format"
import type { WindowView as GuiWindowView } from "../gui/types"
import { parseSnapshot as parseGuiSnapshot } from "../gui/usage"
import * as tuiFormat from "../src/format"
import { isTransientStartupError as tuiIsTransientStartupError } from "../src/limits-poller"
import { parseSnapshot as parseTuiSnapshot } from "../src/snapshot"
import { PLUGIN_VERSION } from "../src/version"
import { SNAPSHOT } from "./fixtures"

const NOW = SNAPSHOT.fetchedAt

type AnyWindowView = tuiFormat.WindowView | GuiWindowView

function commonWindow(view: AnyWindowView) {
  return {
    id: view.id,
    label: view.label,
    shortLabel: view.shortLabel,
    percent: view.percent,
    percentText: view.percentText,
    remaining: view.remaining,
    remainingText: view.remainingText,
    tone: view.tone,
    limited: view.limited,
    countdownCompact: view.countdownCompact,
    countdownVerbose: view.countdownVerbose,
    resetLocal: view.resetLocal,
  }
}

describe("TUI/GUI mirror contract", () => {
  test("shared formatting helpers produce identical output", () => {
    for (const seconds of [0, 90, 10_800, 18_000, 86_400, 604_800, 2_592_000, 31_536_000]) {
      expect(guiFormat.describeWindowDuration(seconds)).toEqual(tuiFormat.describeWindowDuration(seconds))
    }
    for (const ms of [Number.NaN, -1, 30_000, 59_000, 30 * 60_000, 2 * 3600_000 + 14 * 60_000, 26 * 3600_000]) {
      expect(guiFormat.formatCountdownCompact(ms)).toBe(tuiFormat.formatCountdownCompact(ms))
      expect(guiFormat.formatCountdownVerbose(ms)).toBe(tuiFormat.formatCountdownVerbose(ms))
    }
    expect(guiFormat.resetRelative("2 ч 56 мин")).toBe(tuiFormat.resetRelative("2 ч 56 мин"))
    expect(guiFormat.resetRelative("меньше минуты")).toBe(tuiFormat.resetRelative("меньше минуты"))
    expect(guiFormat.resetRelative("—")).toBe(tuiFormat.resetRelative("—"))
    for (const count of [0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 111]) {
      expect(guiFormat.profileCountLabel(count)).toBe(tuiFormat.profileCountLabel(count))
    }
    for (const plan of ["", "team", "PLUS", "custom_plan", "education"]) {
      expect(guiFormat.planLabel(plan)).toBe(tuiFormat.planLabel(plan))
    }
    for (const input of [
      undefined,
      { warningAt: 50, dangerAt: 80 },
      { warningAt: 80, dangerAt: 60 },
      { warningAt: -5, dangerAt: 500 },
      { warningAt: "x", dangerAt: Number.NaN },
    ]) {
      expect(guiFormat.normalizeThresholds(input)).toEqual(tuiFormat.normalizeThresholds(input))
    }
  })

  test("profile views agree on every shared field for the fixture snapshot", () => {
    const tuiWork = tuiFormat.buildProfileView(SNAPSHOT.profiles[0]!, NOW)
    const guiWork = guiFormat.buildProfileView(SNAPSHOT.profiles[0] as never, NOW)
    const tuiPersonal = tuiFormat.buildProfileView(SNAPSHOT.profiles[1]!, NOW)
    const guiPersonal = guiFormat.buildProfileView(SNAPSHOT.profiles[1] as never, NOW)

    for (const [tui, gui] of [
      [tuiWork, guiWork],
      [tuiPersonal, guiPersonal],
    ] as const) {
      expect(gui.typeLabel).toBe(tui.typeLabel)
      expect(gui.creditsSummary).toBe(tui.creditsSummary)
      expect(gui.windows.map(commonWindow)).toEqual(tui.windows.map(commonWindow))
      expect(gui.additionalLimits.map((limit) => limit.id)).toEqual(tui.additionalLimits.map((limit) => limit.id))
      expect(gui.additionalLimits.map((limit) => limit.windows.map(commonWindow))).toEqual(
        tui.additionalLimits.map((limit) => limit.windows.map(commonWindow)),
      )
      if (tui.spendControl === null) {
        expect(gui.spendControl).toBeNull()
      } else {
        expect(gui.spendControl).not.toBeNull()
        const { remainingText: _remainingText, ...tuiSpend } = tui.spendControl
        expect(gui.spendControl).toEqual(tuiSpend)
      }
    }
    expect(guiFormat.latestFetchedAt([guiWork, guiPersonal])).toBe(tuiFormat.latestFetchedAt([tuiWork, tuiPersonal]))
  })

  test("startup error classification agrees", () => {
    for (const code of [
      "network_error",
      "timeout",
      "http_error",
      "invalid_response",
      "integration_unavailable",
      "rpc_error",
      "rpc.not_found",
      "internal",
      "unauthorized",
      "needs_auth",
      "aborted",
    ]) {
      expect(guiFormat.isTransientStartupError(code)).toBe(tuiIsTransientStartupError(code))
    }
  })

  test("RPC snapshot parsers normalize malformed payloads identically", () => {
    const messy = {
      profiles: [
        {
          ...SNAPSHOT.profiles[0],
          active: undefined,
          windows: [
            { id: "primary", usedPercent: 150, windowSeconds: 18_000, resetsAt: 1000, limitReached: false },
            { id: "broken", usedPercent: "nope", windowSeconds: 1, resetsAt: 0, limitReached: false },
          ],
          additionalLimits: [{ id: "extra", name: "Extra", limitReached: true, windows: [] }, { bad: true }],
          error: { code: "some-new-code", message: "boom" },
          junk: true,
        },
        { id: "broken-profile", label: "Broken", kind: "something", status: "ok" },
      ],
      fetchedAt: 12_345,
    }
    expect(parseTuiSnapshot(messy, 0)).toEqual(parseGuiSnapshot(messy, 0))
    expect(parseTuiSnapshot(SNAPSHOT)).toEqual(SNAPSHOT)
    expect(parseGuiSnapshot(SNAPSHOT)).toEqual(SNAPSHOT)
  })

  test("plugin version is in sync across package.json, manifest and server constant", () => {
    const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string
    }
    const manifest = readFileSync(new URL("../gui/plugin.toml", import.meta.url), "utf8")
    const manifestVersion = /^version\s*=\s*"([^"]+)"/m.exec(manifest)?.[1]
    expect(packageJson.version).toBe(PLUGIN_VERSION)
    expect(manifestVersion).toBe(PLUGIN_VERSION)
  })
})
