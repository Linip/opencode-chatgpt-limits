import { describe, expect, test } from "bun:test"
import {
  DEFAULT_THRESHOLDS,
  barSegments,
  buildProfileView,
  compactError,
  creditsSummary,
  describeSpendControl,
  describeWindowDuration,
  describeWindowUsage,
  formatAmount,
  formatCountdownCompact,
  formatCountdownVerbose,
  formatResetLocal,
  formatUpdatedAt,
  kindLabel,
  meterTone,
  msUntil,
  normalizeThresholds,
  planLabel,
  profileTypeLabel,
  progressBar,
  resetRelative,
  unsupportedNote,
  usedPercent,
} from "../src/format"
import type { ProfileSnapshot } from "../src/rpc"

const NOW = Date.parse("2026-12-27T03:00:00.000Z")

const PROFILE: ProfileSnapshot = {
  id: "cred_work",
  label: "Work",
  active: false,
  kind: "chatgpt",
  method: "chatgpt-browser",
  plan: "team",
  status: "ok",
  fetchedAt: NOW,
  windows: [
    { id: "primary", usedPercent: 12, windowSeconds: 18_000, resetsAt: Date.parse("2026-12-27T07:00:00.000Z"), limitReached: false },
    { id: "secondary", usedPercent: 72, windowSeconds: 604_800, resetsAt: Date.parse("2026-12-30T10:00:00.000Z"), limitReached: false },
  ],
  additionalLimits: [
    {
      id: "gpt-6-astra",
      name: "GPT-6 Astra",
      limitReached: false,
      windows: [
        { id: "primary", usedPercent: 55, windowSeconds: 18_000, resetsAt: Date.parse("2026-12-27T04:00:00.000Z"), limitReached: false },
      ],
    },
  ],
  spendControl: {
    present: true,
    reached: false,
    limit: "100",
    used: "19.277359",
    remaining: "80.722641",
    usedPercent: 19,
    resetsAt: Date.parse("2027-01-01T05:00:00.000Z"),
    unit: "credit",
    source: "account_user_spend_controls",
  },
  credits: { present: true, hasCredits: true, unlimited: false, balance: "", overageLimitReached: false },
  error: { code: "", message: "" },
  usageUrl: "",
}

describe("progress bar", () => {
  test("0% and 100% fill the expected cells", () => {
    expect(barSegments(0, 10)).toEqual({ filled: "", empty: "░".repeat(10) })
    expect(barSegments(100, 10)).toEqual({ filled: "█".repeat(10), empty: "" })
  })

  test("keeps at least one cell for any non-zero usage below 100%", () => {
    expect(barSegments(1, 10)).toEqual({ filled: "█", empty: "░".repeat(9) })
    expect(barSegments(50, 10)).toEqual({ filled: "█".repeat(5), empty: "░".repeat(5) })
    expect(barSegments(99, 10)).toEqual({ filled: "█".repeat(9), empty: "░" })
  })

  test("clamps out-of-range and invalid values", () => {
    expect(barSegments(-20, 10)).toEqual({ filled: "", empty: "░".repeat(10) })
    expect(barSegments(250, 10)).toEqual({ filled: "█".repeat(10), empty: "" })
    expect(barSegments(Number.NaN, 10)).toEqual({ filled: "", empty: "░".repeat(10) })
    expect(barSegments(50, 0)).toEqual({ filled: "", empty: "" })
  })

  test("progressBar joins filled and empty segments", () => {
    expect(progressBar(30, 10)).toBe("███░░░░░░░")
    expect(usedPercent(69.6)).toBe(70)
    expect(usedPercent(-1)).toBe(0)
    expect(usedPercent(101)).toBe(100)
    expect(usedPercent(Number.NaN)).toBe(0)
  })
})

describe("meter tone", () => {
  test("uses thresholds and limitReached", () => {
    expect(meterTone(0, false)).toBe("ok")
    expect(meterTone(69, false)).toBe("ok")
    expect(meterTone(70, false)).toBe("warning")
    expect(meterTone(89, false)).toBe("warning")
    expect(meterTone(90, false)).toBe("danger")
    expect(meterTone(100, false)).toBe("danger")
    expect(meterTone(1, true)).toBe("danger")
    expect(meterTone(40, false, { warningAt: 30, dangerAt: 50 })).toBe("warning")
  })
})

describe("countdown formatting", () => {
  test("compact format", () => {
    expect(formatCountdownCompact(2 * 3600_000 + 14 * 60_000 + 30_000)).toBe("2ч 14м")
    expect(formatCountdownCompact(2 * 3600_000)).toBe("2ч 0м")
    expect(formatCountdownCompact(30 * 60_000)).toBe("30м")
    expect(formatCountdownCompact(40_000)).toBe("<1м")
    expect(formatCountdownCompact(0)).toBe("сейчас")
    expect(formatCountdownCompact(-5000)).toBe("сейчас")
    expect(formatCountdownCompact(26 * 3600_000 + 20 * 60_000)).toBe("1д 2ч")
    expect(formatCountdownCompact(Number.NaN)).toBe("—")
  })

  test("verbose format", () => {
    expect(formatCountdownVerbose(2 * 3600_000 + 14 * 60_000 + 59_000)).toBe("2 ч 14 мин")
    expect(formatCountdownVerbose(45 * 60_000 + 500)).toBe("45 мин")
    expect(formatCountdownVerbose(20 * 24 * 3600_000 + 5 * 3600_000 + 12 * 60_000)).toBe("20 д 5 ч 12 мин")
    expect(formatCountdownVerbose(24 * 3600_000 + 5 * 60_000)).toBe("1 д 0 ч 5 мин")
    expect(formatCountdownVerbose(30_000)).toBe("меньше минуты")
    expect(formatCountdownVerbose(Number.NaN)).toBe("—")
  })

  test("msUntil handles epoch ms and unknown resets", () => {
    expect(msUntil(Date.parse("2026-12-27T05:00:00.000Z"), NOW)).toBe(2 * 3600_000)
    expect(msUntil(0, NOW)).toBe(Number.NaN)
    expect(msUntil(Number.NaN, NOW)).toBe(Number.NaN)
  })
})

describe("local date formatting", () => {
  test("formats reset time in Russian", () => {
    expect(formatResetLocal(Date.parse("2026-12-27T03:36:59.000Z"), { timeZone: "UTC" })).toBe("27 дек. 2026 г., 03:36")
    expect(formatResetLocal(Date.parse("2027-01-16T11:21:16.000Z"), { timeZone: "UTC" })).toBe("16 янв. 2027 г., 11:21")
    expect(formatResetLocal(0)).toBe("—")
    expect(formatResetLocal(Number.NaN)).toBe("—")
  })

  test("formats fetch time", () => {
    const at = Date.parse("2026-12-27T03:05:00.000Z")
    expect(formatUpdatedAt(at, { timeZone: "UTC" })).toBe("03:05")
    expect(formatUpdatedAt(at, { timeZone: "Europe/Moscow" })).toBe("06:05")
    expect(formatUpdatedAt(0)).toBe("—")
  })
})

describe("window labels", () => {
  test("names windows by duration instead of position", () => {
    expect(describeWindowDuration(18_000)).toEqual({ label: "5-часовое окно", shortLabel: "5ч" })
    expect(describeWindowDuration(18_500)).toEqual({ label: "5-часовое окно", shortLabel: "5ч" })
    expect(describeWindowDuration(86_400)).toEqual({ label: "Суточное окно", shortLabel: "Сут" })
    expect(describeWindowDuration(604_800)).toEqual({ label: "Недельное окно", shortLabel: "Нед" })
    expect(describeWindowDuration(2_592_000)).toEqual({ label: "Месячное окно", shortLabel: "Мес" })
    expect(describeWindowDuration(31_536_000)).toEqual({ label: "Годовое окно", shortLabel: "Год" })
    expect(describeWindowDuration(10_800)).toEqual({ label: "Окно 3 ч", shortLabel: "3ч" })
    expect(describeWindowDuration(90)).toEqual({ label: "Окно 90 с", shortLabel: "90с" })
    expect(describeWindowDuration(0)).toEqual({ label: "Окно лимита", shortLabel: "Лим" })
  })

  test("describeWindowUsage returns formatted fields", () => {
    const view = describeWindowUsage(
      { id: "primary", usedPercent: 19, windowSeconds: 604_800, resetsAt: Date.parse("2026-12-28T00:00:00.000Z"), limitReached: false },
      NOW,
      DEFAULT_THRESHOLDS,
      "UTC",
    )
    expect(view).toEqual({
      id: "primary",
      label: "Недельное окно",
      shortLabel: "Нед",
      percent: 19,
      percentText: "19%",
      percentColumn: " 19%",
      remaining: 81,
      remainingText: "81%",
      tone: "ok",
      limited: false,
      countdownCompact: "21ч 0м",
      countdownVerbose: "21 ч 0 мин",
      resetLocal: "28 дек. 2026 г., 00:00",
    })
  })

  test("marks reached windows as danger regardless of percent", () => {
    const view = describeWindowUsage(
      { id: "primary", usedPercent: 3, windowSeconds: 18_000, resetsAt: Date.parse("2026-12-27T08:00:00.000Z"), limitReached: true },
      NOW,
      DEFAULT_THRESHOLDS,
      "UTC",
    )
    expect(view.tone).toBe("danger")
    expect(view.limited).toBe(true)
    expect(view.percentColumn).toBe("  3%")
  })
})

describe("spend control, credits and labels", () => {
  test("formats spend control amounts and reset", () => {
    const view = describeSpendControl(
      {
        present: true,
        reached: false,
        limit: "100",
        used: "19.277359",
        remaining: "80.722641",
        usedPercent: 19,
        resetsAt: Date.parse("2027-01-01T05:00:00.000Z"),
        unit: "credit",
        source: "account_user_spend_controls",
      },
      NOW,
      DEFAULT_THRESHOLDS,
      "UTC",
    )
    expect(view).toMatchObject({
      reached: false,
      percent: 19,
      percentText: "19%",
      tone: "ok",
      amountText: "использовано 19.28 из 100 кредитов",
      resetLocal: "1 янв. 2027 г., 05:00",
      countdownCompact: "5д 2ч",
    })
    expect(describeSpendControl({ ...PROFILE.spendControl, present: false }, NOW)).toBeNull()
    expect(formatAmount("19.277359")).toBe("19.28")
    expect(formatAmount("abc")).toBe("abc")
  })

  test("summarizes credits", () => {
    expect(creditsSummary({ present: false, hasCredits: false, unlimited: false, balance: "", overageLimitReached: false })).toBe("")
    expect(creditsSummary({ present: true, hasCredits: false, unlimited: true, balance: "", overageLimitReached: false })).toBe("безлимитно")
    expect(creditsSummary({ present: true, hasCredits: true, unlimited: false, balance: "", overageLimitReached: false })).toBe("есть")
    expect(creditsSummary({ present: true, hasCredits: true, unlimited: false, balance: "12.5", overageLimitReached: false })).toBe("баланс 12.5")
    expect(creditsSummary({ present: true, hasCredits: false, unlimited: false, balance: "", overageLimitReached: true })).toBe("лимит превышения исчерпан")
  })

  test("formats plan and profile labels", () => {
    expect(planLabel("team")).toBe("Team")
    expect(planLabel("PLUS")).toBe("Plus")
    expect(planLabel("pro")).toBe("Pro")
    expect(planLabel("enterprise")).toBe("Enterprise")
    expect(planLabel("custom_plan")).toBe("Custom Plan")
    expect(planLabel("")).toBe("")
    expect(planLabel(null)).toBe("")
    expect(kindLabel("token-sharing")).toBe("Sign in with ChatGPT")
    expect(kindLabel("api-key")).toBe("API-ключ")
    expect(profileTypeLabel({ kind: "chatgpt", plan: "team" })).toBe("Team")
    expect(profileTypeLabel({ kind: "chatgpt", plan: "" })).toBe("ChatGPT")
    expect(profileTypeLabel({ kind: "token-sharing", plan: "" })).toBe("Sign in with ChatGPT")
  })

  test("builds a full profile view with main, additional and spend meters", () => {
    const view = buildProfileView(PROFILE, NOW, DEFAULT_THRESHOLDS, "UTC")
    expect(view.typeLabel).toBe("Team")
    expect(view.windows).toHaveLength(2)
    expect(view.windows[1]!.label).toBe("Недельное окно")
    expect(view.additionalLimits).toHaveLength(1)
    expect(view.additionalLimits[0]!.name).toBe("GPT-6 Astra")
    expect(view.additionalLimits[0]!.windows[0]!.percentText).toBe("55%")
    expect(view.spendControl?.percentText).toBe("19%")
    expect(view.creditsSummary).toBe("есть")
  })
})

describe("compact errors, unsupported notes and thresholds", () => {
  test("maps error codes to short labels", () => {
    expect(compactError("needs_auth")).toContain("/connect")
    expect(compactError("credential_unavailable")).toContain("/connect")
    expect(compactError("unauthorized")).toContain("/connect")
    expect(compactError("forbidden")).toBe("доступ запрещён")
    expect(compactError("timeout")).toBe("сервис не ответил")
    expect(compactError("network_error")).toBe("нет связи с ChatGPT")
    expect(compactError("invalid_response")).toBe("некорректный ответ")
    expect(compactError("http_error")).toBe("ошибка сервиса")
    expect(compactError("aborted")).toBe("обновление отменено")
    expect(compactError("something_new")).toBe("ошибка обновления")
    expect(compactError(undefined)).toBe("ошибка обновления")
  })

  test("describes profiles without usage API", () => {
    expect(unsupportedNote({ kind: "token-sharing" })).toBe("лимиты недоступны · chatgpt.com/settings/usage")
    expect(unsupportedNote({ kind: "api-key" })).toBe("API-ключ · лимиты ChatGPT недоступны")
    expect(unsupportedNote({ kind: "external" })).toBe("внешний ключ · лимиты недоступны")
    expect(unsupportedNote({ kind: "unknown" })).toContain("chatgpt.com/settings/usage")
  })

  test("resetRelative and normalizeThresholds", () => {
    expect(resetRelative("2 ч 56 мин")).toBe(" · через 2 ч 56 мин")
    expect(resetRelative("меньше минуты")).toBe(" · вот-вот")
    expect(resetRelative("—")).toBe("")
    expect(normalizeThresholds(undefined)).toEqual(DEFAULT_THRESHOLDS)
    expect(normalizeThresholds({ warningAt: 50, dangerAt: 80 })).toEqual({ warningAt: 50, dangerAt: 80 })
    expect(normalizeThresholds({ warningAt: -10, dangerAt: 120 })).toEqual({ warningAt: 0, dangerAt: 100 })
    expect(normalizeThresholds({ warningAt: 80, dangerAt: 60 })).toEqual({ warningAt: 80, dangerAt: 80 })
    expect(normalizeThresholds({ warningAt: "x", dangerAt: Number.NaN })).toEqual(DEFAULT_THRESHOLDS)
  })
})
