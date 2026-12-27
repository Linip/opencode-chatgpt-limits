import { describe, expect, test } from "bun:test"
import {
  DEFAULT_THRESHOLDS,
  activePillProfile,
  buildProfileView,
  compactError,
  describeWindowDuration,
  describeWindowUsage,
  draftProfileNote,
  draftResetLabel,
  formatCountdownCompact,
  formatCountdownVerbose,
  formatResetLocal,
  formatUpdatedAt,
  isOpenAIProvider,
  isTransientStartupError,
  normalizeGuiOptions,
  normalizeThresholds,
  pillHelpText,
  planLabel,
  profileSummary,
  progressTone,
  resetRelative,
  toneToken,
} from "../gui/format"
import { parseRpcFailure, parseSnapshot, unwrapRpcOutput } from "../gui/usage"

const NOW = Date.parse("2026-12-27T03:00:00.000Z")

function localIso(year: number, monthIndex: number, day: number, hours: number, minutes: number): number {
  return new Date(year, monthIndex, day, hours, minutes, 0, 0).getTime()
}

const SNAPSHOT = {
  profiles: [
    {
      id: "cred_work",
      label: "Work",
      active: false,
      kind: "chatgpt",
      method: "chatgpt-browser",
      plan: "team",
      status: "ok",
      fetchedAt: NOW,
      windows: [
        { id: "primary", usedPercent: 12, windowSeconds: 18_000, resetsAt: NOW + 3_600_000, limitReached: false },
        { id: "secondary", usedPercent: 72, windowSeconds: 604_800, resetsAt: NOW + 259_200_000, limitReached: false },
      ],
      additionalLimits: [],
      spendControl: {
        present: false,
        reached: false,
        limit: "",
        used: "",
        remaining: "",
        usedPercent: 0,
        resetsAt: 0,
        unit: "",
        source: "",
      },
      credits: { present: true, hasCredits: true, unlimited: false, balance: "", overageLimitReached: false },
      error: { code: "", message: "" },
      usageUrl: "",
    },
    {
      id: "cred_personal",
      label: "Personal",
      active: true,
      kind: "token-sharing",
      method: "chatgpt-token-sharing",
      plan: "",
      status: "unsupported",
      fetchedAt: 0,
      windows: [],
      additionalLimits: [],
      spendControl: {
        present: false,
        reached: false,
        limit: "",
        used: "",
        remaining: "",
        usedPercent: 0,
        resetsAt: 0,
        unit: "",
        source: "",
      },
      credits: { present: false, hasCredits: false, unlimited: false, balance: "", overageLimitReached: false },
      error: { code: "token_sharing", message: "OpenAI не предоставляет API для чтения лимитов такого входа." },
      usageUrl: "https://chatgpt.com/settings/usage",
    },
  ],
  fetchedAt: NOW,
} as const

describe("GUI options", () => {
  test("defaults", () => {
    expect(normalizeGuiOptions(undefined)).toEqual({
      refreshIntervalMs: 60_000,
      showDraftPanel: true,
      showSessionHeader: true,
      thresholds: DEFAULT_THRESHOLDS,
      integrationId: "openai",
    })
  })

  test("custom values, booleans and clamping", () => {
    expect(
      normalizeGuiOptions({
        refreshIntervalMs: 1_000_000,
        showDraftPanel: false,
        showSessionHeader: false,
        warningAt: 50,
        dangerAt: 80,
        integrationId: "  my-openai  ",
      }),
    ).toEqual({
      refreshIntervalMs: 600_000,
      showDraftPanel: false,
      showSessionHeader: false,
      thresholds: { warningAt: 50, dangerAt: 80 },
      integrationId: "my-openai",
    })
    expect(normalizeGuiOptions({ refreshIntervalMs: 5 }).refreshIntervalMs).toBe(10_000)
    expect(normalizeGuiOptions({ refreshIntervalMs: "fast" }).refreshIntervalMs).toBe(60_000)
    expect(normalizeGuiOptions({ showDraftPanel: null }).showDraftPanel).toBe(true)
    expect(normalizeGuiOptions({ showSessionHeader: null }).showSessionHeader).toBe(true)
    expect(normalizeGuiOptions({ showTitlebar: false }).showSessionHeader).toBe(false)
    expect(normalizeGuiOptions({ showTitlebar: null }).showSessionHeader).toBe(true)
    expect(normalizeGuiOptions({ warningAt: "x", dangerAt: Number.NaN }).thresholds).toEqual(DEFAULT_THRESHOLDS)
    expect(normalizeGuiOptions({ warningAt: 80, dangerAt: 60 }).thresholds).toEqual({ warningAt: 80, dangerAt: 80 })
    expect(normalizeGuiOptions({ warningAt: -5, dangerAt: 500 }).thresholds).toEqual({ warningAt: 0, dangerAt: 100 })
    expect(normalizeThresholds({ warningAt: 60, dangerAt: 75 })).toEqual({ warningAt: 60, dangerAt: 75 })
  })
})

describe("GUI formatting", () => {
  test("Russian reset date and updated time use local time", () => {
    expect(formatResetLocal(localIso(2026, 11, 27, 8, 5))).toBe("27 дек. 2026 г., 08:05")
    expect(formatResetLocal(localIso(2027, 0, 16, 16, 21))).toBe("16 янв. 2027 г., 16:21")
    expect(formatResetLocal(localIso(2026, 4, 9, 0, 0))).toBe("9 мая 2026 г., 00:00")
    expect(formatResetLocal(0)).toBe("—")
    expect(formatUpdatedAt(localIso(2026, 11, 27, 5, 54))).toBe("05:54")
    expect(formatUpdatedAt(0)).toBe("—")
  })

  test("countdown and relative reset text", () => {
    expect(formatCountdownCompact(2 * 3600_000 + 56 * 60_000)).toBe("2ч 56м")
    expect(formatCountdownCompact(20 * 86400_000 + 10 * 3600_000)).toBe("20д 10ч")
    expect(formatCountdownCompact(59_000)).toBe("<1м")
    expect(formatCountdownCompact(-1)).toBe("сейчас")
    expect(formatCountdownCompact(Number.NaN)).toBe("—")
    expect(formatCountdownVerbose(2 * 3600_000 + 56 * 60_000)).toBe("2 ч 56 мин")
    expect(formatCountdownVerbose(20 * 86400_000 + 10 * 3600_000 + 59 * 60_000)).toBe("20 д 10 ч 59 мин")
    expect(formatCountdownVerbose(30_000)).toBe("меньше минуты")
    expect(resetRelative("2 ч 56 мин")).toBe(" · через 2 ч 56 мин")
    expect(resetRelative("меньше минуты")).toBe(" · вот-вот")
    expect(resetRelative("—")).toBe("")
  })

  test("tones map to semantic tokens and progress tones", () => {
    expect(toneToken("ok")).toBe("status-success")
    expect(toneToken("warning")).toBe("status-warning")
    expect(toneToken("danger")).toBe("status-danger")
    expect(progressTone("ok")).toBe("success")
    expect(progressTone("warning")).toBe("warning")
    expect(progressTone("danger")).toBe("danger")
  })

  test("window labels by duration and draft reset labels", () => {
    expect(describeWindowDuration(18_000)).toEqual({ label: "5-часовое окно", shortLabel: "5ч" })
    expect(describeWindowDuration(604_800)).toEqual({ label: "Недельное окно", shortLabel: "Нед" })
    expect(describeWindowDuration(86_400)).toEqual({ label: "Суточное окно", shortLabel: "Сут" })
    expect(describeWindowDuration(90)).toEqual({ label: "Окно 90 с", shortLabel: "90с" })
    expect(describeWindowDuration(0)).toEqual({ label: "Окно лимита", shortLabel: "Лим" })

    const weekly = describeWindowUsage(
      { id: "primary", usedPercent: 22, windowSeconds: 604_800, resetsAt: NOW + 2 * 3600_000, limitReached: false },
      NOW,
      DEFAULT_THRESHOLDS,
    )
    expect(weekly).toMatchObject({
      label: "Недельное окно",
      shortLabel: "Нед",
      percentText: "22%",
      remainingText: "78%",
      tone: "ok",
      limited: false,
      countdownCompact: "2ч 0м",
    })
    expect(draftResetLabel(weekly)).toBe("сброс через 2ч 0м")
    expect(draftResetLabel({ ...weekly, countdownCompact: "сейчас" })).toBe("сброс вот-вот")
    expect(draftResetLabel({ ...weekly, countdownCompact: "—" })).toBe("сброс —")
  })

  test("plan labels and draft notes", () => {
    expect(planLabel("team")).toBe("Team")
    expect(planLabel("PLUS")).toBe("Plus")
    expect(planLabel("custom_plan")).toBe("Custom Plan")
    expect(planLabel("")).toBe("")
    expect(draftProfileNote({ kind: "token-sharing", status: "unsupported", error: { code: "", message: "" } })).toBe(
      "лимиты недоступны · chatgpt.com/settings/usage",
    )
    expect(draftProfileNote({ kind: "api-key", status: "unsupported", error: { code: "", message: "" } })).toBe(
      "API-ключ · лимиты ChatGPT недоступны",
    )
    expect(draftProfileNote({ kind: "chatgpt", status: "error", error: { code: "needs_auth", message: "" } })).toContain(
      "/connect",
    )
  })

  test("compact errors and transient startup errors", () => {
    expect(compactError("needs_auth")).toContain("/connect")
    expect(compactError("unauthorized")).toContain("/connect")
    expect(compactError("forbidden")).toBe("Доступ к лимитам ChatGPT запрещён")
    expect(compactError("rpc_error")).toContain("Серверная часть")
    expect(compactError("unknown")).toBe("Не удалось загрузить лимиты OpenAI")
    expect(isTransientStartupError("rpc.not_found")).toBe(true)
    expect(isTransientStartupError("internal")).toBe(true)
    expect(isTransientStartupError("unauthorized")).toBe(false)
    expect(isTransientStartupError("integration_unavailable")).toBe(true)
  })

  test("builds profile views for draft and dialog", () => {
    const view = buildProfileView(SNAPSHOT.profiles[0] as never, NOW, DEFAULT_THRESHOLDS)
    expect(view.typeLabel).toBe("Team")
    expect(view.windows).toHaveLength(2)
    expect(view.windows[0]!.percentText).toBe("12%")
    expect(view.creditsSummary).toBe("есть")
    expect(view.spendControl).toBeNull()
  })

  test("session header pill only appears for the openai provider", () => {
    expect(isOpenAIProvider("openai")).toBe(true)
    expect(isOpenAIProvider("opencode-go")).toBe(false)
    expect(isOpenAIProvider("anthropic")).toBe(false)
    expect(isOpenAIProvider("")).toBe(false)
    expect(isOpenAIProvider(null)).toBe(false)
    expect(isOpenAIProvider(undefined)).toBe(false)
  })

  test("session header pill uses only the active profile and never falls back", () => {
    const work = buildProfileView(SNAPSHOT.profiles[0] as never, NOW, DEFAULT_THRESHOLDS)
    const personal = buildProfileView(SNAPSHOT.profiles[1] as never, NOW, DEFAULT_THRESHOLDS)
    // Active profile is unsupported: no fallback to Work, so the pill shows a warning.
    expect(activePillProfile([personal, work])?.profile.label).toBe("Personal")
    expect(activePillProfile([personal, work])?.windows).toHaveLength(0)
    expect(activePillProfile([work])).toBeUndefined()

    const activeWork = { ...work, profile: { ...work.profile, active: true } }
    const inactiveTight = {
      ...work,
      profile: { ...work.profile, id: "cred_tight", label: "Tight", active: false },
      windows: [{ ...work.windows[0]!, percent: 95, percentText: "95%", remaining: 5, remainingText: "5%", tone: "danger" as const }],
    }
    expect(activePillProfile([inactiveTight, activeWork])?.profile.label).toBe("Work")
    expect(activePillProfile([inactiveTight, { ...work, profile: { ...work.profile, active: false } }])).toBeUndefined()
    expect(activePillProfile([])).toBeUndefined()
  })

  test("session header pill help describes only the active profile", () => {
    const work = buildProfileView(SNAPSHOT.profiles[0] as never, NOW, DEFAULT_THRESHOLDS)
    const personal = buildProfileView(SNAPSHOT.profiles[1] as never, NOW, DEFAULT_THRESHOLDS)
    expect(profileSummary(work)).toBe("Work (Team) — 5ч осталось 88%, нед осталось 28%")
    expect(profileSummary(personal)).toBe("Personal — лимиты недоступны")
    expect(pillHelpText(work)).toBe("OpenAI: Work (Team) — 5ч осталось 88%, нед осталось 28%")
    expect(pillHelpText(personal)).toBe("OpenAI: Personal — лимиты недоступны")
    expect(pillHelpText(personal, "таймаут")).toBe("OpenAI: Personal — лимиты недоступны · ошибка обновления: таймаут")
    expect(pillHelpText(undefined, undefined, true)).toBe("OpenAI: нет активного профиля")
    expect(pillHelpText(undefined, undefined, false)).toBe("OpenAI не подключён — выполните /connect")
  })
})

describe("GUI RPC parsing", () => {
  test("unwrapRpcOutput accepts wrapped and raw outputs", () => {
    expect(unwrapRpcOutput({ output: SNAPSHOT })).toEqual(SNAPSHOT)
    expect(unwrapRpcOutput(SNAPSHOT)).toEqual(SNAPSHOT)
    expect(unwrapRpcOutput({ output: null })).toBeNull()
    expect(unwrapRpcOutput(null)).toBeNull()
  })

  test("parseSnapshot validates and normalizes the server output", () => {
    const parsed = parseSnapshot(SNAPSHOT)
    expect(parsed).toEqual(SNAPSHOT as never)

    const normalized = parseSnapshot(
      {
        profiles: [
          {
            ...SNAPSHOT.profiles[0],
            active: undefined,
            windows: [
              { id: "primary", usedPercent: 150, windowSeconds: 18_000, resetsAt: 1000, limitReached: false, extra: true },
              { id: "secondary", usedPercent: -3, windowSeconds: 604_800, resetsAt: 2000, limitReached: true },
              { id: "broken", usedPercent: "nope", windowSeconds: 1, resetsAt: 0, limitReached: false },
            ],
            additionalLimits: [
              {
                id: "extra",
                name: "Extra",
                limitReached: true,
                windows: [{ id: "primary", usedPercent: 100, windowSeconds: 18_000, resetsAt: 3000, limitReached: true }],
              },
              { bad: true },
            ],
            junk: "ignored",
          },
          { id: "broken-profile", label: "Broken", kind: "something", status: "ok" },
        ],
        fetchedAt: 12345,
        extra: true,
      },
      0,
    )
    expect(normalized?.fetchedAt).toBe(12345)
    expect(normalized?.profiles).toHaveLength(1)
    expect(normalized?.profiles[0]).toMatchObject({ id: "cred_work", active: false })
    expect(normalized?.profiles[0]!.windows).toEqual([
      { id: "primary", usedPercent: 100, windowSeconds: 18_000, resetsAt: 1000, limitReached: false },
      { id: "secondary", usedPercent: 0, windowSeconds: 604_800, resetsAt: 2000, limitReached: true },
    ])
    expect(normalized?.profiles[0]!.additionalLimits).toHaveLength(1)
    expect(normalized?.profiles[0]!.additionalLimits[0]!.name).toBe("Extra")
  })

  test("parseSnapshot rejects malformed payloads", () => {
    for (const payload of [undefined, null, [], {}, { profiles: null }, { profiles: "nope" }]) {
      expect(parseSnapshot(payload)).toBeUndefined()
    }
  })

  test("parseRpcFailure unwraps top-level RPC errors", () => {
    const failure = parseRpcFailure({
      status: 400,
      json: {
        type: "unavailable",
        message: "Не удалось получить список подключённых профилей OpenAI из OpenCode.",
        data: { code: "integration_unavailable" },
      },
      text: "",
    })
    expect(failure).toEqual({
      code: "integration_unavailable",
      message: "Не удалось получить список подключённых профилей OpenAI из OpenCode.",
    })
  })

  test("parseRpcFailure handles nested error envelopes and HTTP fallbacks", () => {
    expect(
      parseRpcFailure({
        status: 403,
        json: { type: "error", error: { type: "Forbidden", message: "Workspace policy blocks usage" } },
        text: "",
      }),
    ).toEqual({ code: "forbidden", message: "Workspace policy blocks usage" })

    const unauthorized = parseRpcFailure({ status: 401, json: undefined, text: "" })
    expect(unauthorized.code).toBe("unauthorized")
    expect(unauthorized.message).toContain("/connect")

    const serverError = parseRpcFailure({ status: 502, json: undefined, text: "" })
    expect(serverError.code).toBe("http_error")
    expect(serverError.message).toContain("HTTP 502")

    const rpcError = parseRpcFailure({ status: 404, json: undefined, text: "404 page not found" })
    expect(rpcError.code).toBe("rpc_error")
    expect(rpcError.message).toBe("404 page not found")

    const rpcNoText = parseRpcFailure({ status: 404, json: undefined, text: "" })
    expect(rpcNoText.code).toBe("rpc_error")
    expect(rpcNoText.message).toContain("HTTP 404")
  })

  test("parseRpcFailure handles transport failures and JSON in text", () => {
    const transport = parseRpcFailure({ status: 0, error: "Failed to fetch", text: "" })
    expect(transport.code).toBe("network_error")
    expect(transport.message).toContain("Не удалось связаться с сервером OpenCode")

    const inText = parseRpcFailure({
      status: 400,
      text: JSON.stringify({ error: { message: "boom", data: { code: "timeout" } } }),
    })
    expect(inText).toEqual({ code: "timeout", message: "boom" })
  })
})
