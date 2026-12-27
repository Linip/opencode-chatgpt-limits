import type { LimitsSnapshot } from "../src/rpc"

export const FIXTURE_NOW = Date.parse("2026-12-27T03:00:00.000Z")

export const SNAPSHOT: LimitsSnapshot = {
  profiles: [
    {
      id: "cred_work",
      label: "Work",
      active: false,
      kind: "chatgpt",
      method: "chatgpt-browser",
      plan: "team",
      status: "ok",
      fetchedAt: FIXTURE_NOW,
      windows: [
        { id: "primary", usedPercent: 12, windowSeconds: 18_000, resetsAt: FIXTURE_NOW + 3_600_000, limitReached: false },
        { id: "secondary", usedPercent: 72, windowSeconds: 604_800, resetsAt: FIXTURE_NOW + 259_200_000, limitReached: false },
      ],
      additionalLimits: [
        {
          id: "gpt-6-astra",
          name: "GPT-6 Astra",
          limitReached: false,
          windows: [
            {
              id: "primary",
              usedPercent: 55,
              windowSeconds: 18_000,
              resetsAt: FIXTURE_NOW + 3_600_000,
              limitReached: false,
            },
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
      credits: { present: true, hasCredits: true, unlimited: false, balance: "12.5", overageLimitReached: false },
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
  fetchedAt: FIXTURE_NOW,
}
