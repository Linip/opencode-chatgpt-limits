import { describe, expect, test } from "bun:test"
import {
  CHATGPT_USAGE_URL,
  DEFAULT_BASE_URL,
  UsageError,
  accountIdFromCredential,
  createLimitsService,
  normalizeServerOptions,
  parseUsageResponse,
  type FetchLike,
  type LimitsServiceOptions,
  type ProfileSource,
} from "../src/service"

const NOW = 1_798_338_000_000

async function flushAsync(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

const USAGE_PAYLOAD = {
  plan_type: "team",
  rate_limit: {
    allowed: true,
    limit_reached: false,
    primary_window: {
      used_percent: 12,
      limit_window_seconds: 18_000,
      reset_after_seconds: 3_600,
      reset_at: 1_798_342_008,
    },
    secondary_window: {
      used_percent: 34,
      limit_window_seconds: 604_800,
      reset_after_seconds: 500_000,
      reset_at: 1_798_845_689,
    },
  },
  additional_rate_limits: [
    {
      limit_name: "GPT-6 Astra",
      metered_feature: "gpt-6-astra",
      rate_limit: {
        allowed: true,
        limit_reached: false,
        primary_window: {
          used_percent: 55,
          limit_window_seconds: 18_000,
          reset_after_seconds: 100,
          reset_at: 1_798_338_100,
        },
        secondary_window: null,
      },
    },
  ],
  code_review_rate_limit: {
    allowed: true,
    limit_reached: true,
    primary_window: {
      used_percent: 100,
      limit_window_seconds: 604_800,
      reset_after_seconds: 200,
      reset_at: 1_798_338_200,
    },
    secondary_window: null,
  },
  credits: {
    has_credits: true,
    unlimited: false,
    balance: "12.5",
    overage_limit_reached: false,
    approx_local_messages: null,
    approx_cloud_messages: null,
  },
  spend_control: {
    reached: false,
    individual_limit: {
      source: "account_user_spend_controls",
      unit: "credit",
      limit: "100",
      used: "19.277359008789062",
      remaining: "80.72264099121094",
      used_percent: 19,
      remaining_percent: 81,
      reset_after_seconds: 4_231_230,
      reset_at: 1_798_761_600,
    },
  },
  user_id: "user-secret",
  email: "secret@example.test",
}

const LEGACY_SOURCE: ProfileSource = {
  id: "cred_work",
  label: "Work",
  active: false,
  connectionType: "credential",
  connectionMethod: "oauth",
  credential: {
    type: "oauth",
    methodID: "chatgpt-browser",
    access: "test-access-token",
    refresh: "test-refresh-token",
    expires: NOW + 60_000,
    metadata: { accountID: "acct_work" },
  },
}

const TOKEN_SHARING_SOURCE: ProfileSource = {
  id: "cred_personal",
  label: "Personal",
  active: true,
  connectionType: "credential",
  connectionMethod: "oauth",
  credential: {
    type: "oauth",
    methodID: "chatgpt-token-sharing",
    access: "sharing-access-token",
    refresh: "sharing-refresh-token",
    expires: NOW + 60_000,
    metadata: { clientID: "client_123", email: "personal@example.test" },
  },
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function baseOptions(overrides: Partial<LimitsServiceOptions> = {}): LimitsServiceOptions {
  return {
    ...normalizeServerOptions(undefined),
    loadProfiles: async () => [LEGACY_SOURCE],
    fetch: async () => jsonResponse(USAGE_PAYLOAD),
    now: () => NOW,
    userAgent: "chatgpt-limits-plugin/test",
    ...overrides,
  }
}

async function usageError(promise: Promise<unknown>): Promise<UsageError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof UsageError) return error
    throw error
  }
  throw new Error("Expected the promise to reject with UsageError")
}

describe("parseUsageResponse", () => {
  test("parses main windows, additional limits, spend control and credits", () => {
    const parsed = parseUsageResponse(USAGE_PAYLOAD, NOW)
    expect(parsed.plan).toBe("team")
    expect(parsed.windows).toEqual([
      {
        id: "primary",
        usedPercent: 12,
        windowSeconds: 18_000,
        resetsAt: 1_798_342_008_000,
        limitReached: false,
      },
      {
        id: "secondary",
        usedPercent: 34,
        windowSeconds: 604_800,
        resetsAt: 1_798_845_689_000,
        limitReached: false,
      },
    ])
    expect(parsed.additionalLimits).toEqual([
      {
        id: "gpt-6-astra",
        name: "GPT-6 Astra",
        limitReached: false,
        windows: [
          {
            id: "primary",
            usedPercent: 55,
            windowSeconds: 18_000,
            resetsAt: 1_798_338_100_000,
            limitReached: false,
          },
        ],
      },
      {
        id: "code-review",
        name: "Code review",
        limitReached: true,
        windows: [
          {
            id: "primary",
            usedPercent: 100,
            windowSeconds: 604_800,
            resetsAt: 1_798_338_200_000,
            limitReached: true,
          },
        ],
      },
    ])
    expect(parsed.spendControl).toEqual({
      present: true,
      reached: false,
      limit: "100",
      used: "19.277359008789062",
      remaining: "80.72264099121094",
      usedPercent: 19,
      resetsAt: 1_798_761_600_000,
      unit: "credit",
      source: "account_user_spend_controls",
    })
    expect(parsed.credits).toEqual({
      present: true,
      hasCredits: true,
      unlimited: false,
      balance: "12.5",
      overageLimitReached: false,
    })
    // User-identifying fields from the upstream response never leave the parser.
    expect(JSON.stringify(parsed)).not.toContain("secret@example.test")
    expect(JSON.stringify(parsed)).not.toContain("user-secret")
  })

  test("labels are driven by duration: a Pro weekly window may arrive as primary", () => {
    const parsed = parseUsageResponse(
      {
        plan_type: "pro",
        rate_limit: {
          allowed: true,
          limit_reached: false,
          primary_window: {
            used_percent: 22,
            limit_window_seconds: 604_800,
            reset_after_seconds: 155_809,
            reset_at: 1_790_426_679,
          },
          secondary_window: null,
        },
      },
      NOW,
    )
    expect(parsed.plan).toBe("pro")
    expect(parsed.windows).toHaveLength(1)
    expect(parsed.windows[0]).toMatchObject({ id: "primary", windowSeconds: 604_800, usedPercent: 22 })
    expect(parsed.additionalLimits).toEqual([])
    expect(parsed.spendControl.present).toBe(false)
    expect(parsed.credits.present).toBe(false)
  })

  test("clamps percentages, marks 100% as reached and derives reset from reset_after_seconds", () => {
    const parsed = parseUsageResponse(
      {
        rate_limit: {
          allowed: true,
          limit_reached: false,
          primary_window: { used_percent: 120, limit_window_seconds: 18_000, reset_after_seconds: 90 },
          secondary_window: { used_percent: -4, limit_window_seconds: 0, reset_at: 1_798_338_500_000 },
        },
      },
      NOW,
    )
    expect(parsed.windows[0]).toMatchObject({
      usedPercent: 100,
      limitReached: true,
      resetsAt: NOW + 90_000,
    })
    expect(parsed.windows[1]).toMatchObject({
      usedPercent: 0,
      windowSeconds: 0,
      limitReached: false,
      resetsAt: 1_798_338_500_000,
    })
  })

  test("allowed=false or limit_reached marks every window as reached", () => {
    for (const flag of [{ allowed: false, limit_reached: false }, { allowed: true, limit_reached: true }]) {
      const parsed = parseUsageResponse(
        {
          rate_limit: {
            ...flag,
            primary_window: { used_percent: 5, limit_window_seconds: 18_000, reset_at: 1_798_338_500 },
            secondary_window: { used_percent: 6, limit_window_seconds: 604_800, reset_at: 1_798_338_600 },
          },
        },
        NOW,
      )
      expect(parsed.windows.map((window) => window.limitReached)).toEqual([true, true])
    }
  })

  test("accepts a response without rate limits, credits or plan", () => {
    const parsed = parseUsageResponse({ rate_limit: null, credits: null, spend_control: null }, NOW)
    expect(parsed).toMatchObject({ plan: "", windows: [], additionalLimits: [], credits: { present: false } })
    expect(parsed.spendControl.present).toBe(false)
  })

  test("rejects malformed responses", () => {
    for (const payload of [
      null,
      [],
      "oops",
      { rate_limit: "nope" },
      { rate_limit: { primary_window: "nope" } },
      { rate_limit: { primary_window: { limit_window_seconds: 18_000 } } },
      { rate_limit: { primary_window: { used_percent: "12", limit_window_seconds: 18_000 } } },
      { rate_limit: { secondary_window: { used_percent: Number.NaN } } },
    ]) {
      expect(() => parseUsageResponse(payload, NOW)).toThrow(UsageError)
      try {
        parseUsageResponse(payload, NOW)
      } catch (error) {
        expect((error as UsageError).code).toBe("invalid_response")
      }
    }
  })
})

describe("accountIdFromCredential", () => {
  function jwt(payload: Record<string, unknown>): string {
    return `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`
  }

  test("prefers metadata.accountID, then JWT claims and organizations", () => {
    const access = jwt({
      "https://api.openai.com/auth": { chatgpt_account_id: "acct_claim" },
      organizations: [{ id: "org_1" }],
    })
    expect(accountIdFromCredential({ access, metadata: { accountID: "acct_meta" } })).toBe("acct_meta")
    expect(accountIdFromCredential({ access: jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acct_claim" } }) })).toBe("acct_claim")
    expect(accountIdFromCredential({ access: jwt({ chatgpt_account_id: "acct_direct" }) })).toBe("acct_direct")
    expect(accountIdFromCredential({ access: jwt({ organizations: [{ id: "org_1" }] }) })).toBe("org_1")
    expect(accountIdFromCredential({ access: "opaque", metadata: {} })).toBeUndefined()
    expect(accountIdFromCredential({ access: "x.bad!.y", metadata: {} })).toBeUndefined()
  })
})

describe("createLimitsService", () => {
  test("lists all OpenAI profiles and fetches only the legacy Codex OAuth profile", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const sources: ProfileSource[] = [
      TOKEN_SHARING_SOURCE,
      LEGACY_SOURCE,
      {
        id: "cred_key",
        label: "API key",
        active: false,
        connectionType: "credential",
        connectionMethod: "key",
        credential: { type: "key", key: "sk-test" },
      },
      { id: "env:OPENAI_API_KEY", label: "OPENAI_API_KEY", active: false, connectionType: "env", envName: "OPENAI_API_KEY" },
    ]
    const service = createLimitsService(
      baseOptions({
        loadProfiles: async () => sources,
        fetch: async (url, init) => {
          requests.push({ url, init })
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )

    const snapshot = await service.get()
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe(`${DEFAULT_BASE_URL}/wham/usage`)
    expect(requests[0]!.init?.method).toBe("GET")
    expect(requests[0]!.init?.headers).toEqual({
      Authorization: "Bearer test-access-token",
      Accept: "application/json",
      "User-Agent": "chatgpt-limits-plugin/test",
      "ChatGPT-Account-ID": "acct_work",
    })
    expect(snapshot.fetchedAt).toBe(NOW)
    expect(snapshot.profiles.map((profile) => [profile.label, profile.status, profile.kind, profile.active])).toEqual([
      ["Personal", "unsupported", "token-sharing", true],
      ["Work", "ok", "chatgpt", false],
      ["API key", "unsupported", "api-key", false],
      ["OPENAI_API_KEY", "unsupported", "api-key", false],
    ])

    const personal = snapshot.profiles[0]!
    expect(personal.method).toBe("chatgpt-token-sharing")
    expect(personal.usageUrl).toBe(CHATGPT_USAGE_URL)
    expect(personal.error.code).toBe("token_sharing")
    expect(personal.error.message).toContain("Sign in with ChatGPT")
    expect(personal.error.message).toContain("не предоставляет API")

    const work = snapshot.profiles[1]!
    expect(work.plan).toBe("team")
    expect(work.windows).toHaveLength(2)
    expect(work.fetchedAt).toBe(NOW)
    expect(work.error).toEqual({ code: "", message: "" })
    expect(work.active).toBe(false)

    expect(snapshot.profiles[2]!.error.message).toContain("API-ключ")
    expect(snapshot.profiles[3]!.error.code).toBe("api_key")
    expect(snapshot.profiles[3]!.method).toBe("env")

    const serialized = JSON.stringify(snapshot)
    for (const secret of ["test-access-token", "test-refresh-token", "sharing-access-token", "sk-test", "acct_work"]) {
      expect(serialized).not.toContain(secret)
    }
  })

  test("deduplicates concurrent non-fresh fetches and caches per profile", async () => {
    let now = 10_000
    let calls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const service = createLimitsService(
      baseOptions({
        now: () => now,
        fetch: async () => {
          calls += 1
          await gate
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )

    const first = service.get()
    const second = service.get()
    await flushAsync()
    expect(calls).toBe(1)
    release?.()
    const [a, b] = await Promise.all([first, second])
    expect(calls).toBe(1)
    expect(a.profiles[0]!.windows[0]!.usedPercent).toBe(12)
    expect(b.profiles[0]!.windows[0]!.usedPercent).toBe(12)

    now = 15_000
    await service.get()
    expect(calls).toBe(1)

    now = 20_000
    await service.get()
    expect(calls).toBe(2)
  })

  test("fresh skips the TTL cache and waits for an older non-fresh in-flight request", async () => {
    let now = 10_000
    let calls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const service = createLimitsService(
      baseOptions({
        now: () => now,
        fetch: async () => {
          calls += 1
          if (calls === 1) await gate
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )

    const first = service.get()
    const second = service.get({ fresh: true })
    await flushAsync()
    expect(calls).toBe(1)
    // The fresh request waits for the older non-fresh request instead of joining it.
    expect(calls).toBe(1)
    release?.()
    const [a, b] = await Promise.all([first, second])
    expect(calls).toBe(2)
    expect(a.profiles[0]!.windows[0]!.usedPercent).toBe(12)
    expect(b.profiles[0]!.windows[0]!.usedPercent).toBe(12)

    now = 15_000
    await service.get()
    expect(calls).toBe(2)

    now = 20_000
    await service.get()
    expect(calls).toBe(3)

    now = 20_001
    await service.get({ fresh: true })
    expect(calls).toBe(4)

    service.clearCache()
    await service.get()
    expect(calls).toBe(5)
  })

  test("one caller's abort does not cancel a shared fetch, other waiters, or cached data", async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let calls = 0
    let upstreamSignal: AbortSignal | undefined
    const service = createLimitsService(
      baseOptions({
        now: () => 10_000,
        fetch: async (_url, init) => {
          calls += 1
          upstreamSignal = init?.signal ?? undefined
          await gate
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )

    const controllerA = new AbortController()
    const controllerB = new AbortController()
    const requestA = service.get({}, controllerA.signal)
    const requestB = service.get({}, controllerB.signal)
    await flushAsync()
    expect(calls).toBe(1)
    expect(upstreamSignal?.aborted).toBe(false)

    controllerA.abort()
    const resultA = await requestA
    expect(resultA.profiles[0]!.status).toBe("error")
    expect(resultA.profiles[0]!.error.code).toBe("aborted")
    // The other waiter still owns the upstream request.
    expect(calls).toBe(1)
    expect(upstreamSignal?.aborted).toBe(false)

    release?.()
    const resultB = await requestB
    expect(resultB.profiles[0]!.status).toBe("ok")
    expect(resultB.profiles[0]!.windows[0]!.usedPercent).toBe(12)

    const cached = await service.get()
    expect(cached.profiles[0]!.status).toBe("ok")
    expect(calls).toBe(1)
  })

  test("aborts the upstream request only when every waiter has aborted", async () => {
    let calls = 0
    let upstreamSignal: AbortSignal | undefined
    const service = createLimitsService(
      baseOptions({
        timeoutMs: 5_000,
        fetch: async (_url, init) => {
          calls += 1
          upstreamSignal = init?.signal ?? undefined
          return new Promise((resolve, reject) => {
            const signal = init?.signal
            if (!signal) return
            signal.addEventListener(
              "abort",
              () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")),
              { once: true },
            )
          })
        },
      }),
    )

    const controllerA = new AbortController()
    const controllerB = new AbortController()
    const requestA = service.get({}, controllerA.signal)
    const requestB = service.get({}, controllerB.signal)
    await flushAsync()
    expect(calls).toBe(1)
    controllerA.abort()
    controllerB.abort()
    const [a, b] = await Promise.all([requestA, requestB])
    expect(a.profiles[0]!.error.code).toBe("aborted")
    expect(b.profiles[0]!.error.code).toBe("aborted")
    expect(upstreamSignal?.aborted).toBe(true)
  })

  test("an aborted fresh request does not invalidate a still-valid cached entry", async () => {
    let now = 10_000
    let calls = 0
    const service = createLimitsService(
      baseOptions({
        now: () => now,
        timeoutMs: 5_000,
        fetch: async (_url, init) => {
          calls += 1
          if (calls === 1) return jsonResponse(USAGE_PAYLOAD)
          return new Promise((resolve, reject) => {
            const signal = init?.signal
            if (!signal) return
            signal.addEventListener(
              "abort",
              () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")),
              { once: true },
            )
          })
        },
      }),
    )

    const initial = await service.get()
    expect(initial.profiles[0]!.status).toBe("ok")
    expect(calls).toBe(1)

    now = 15_000
    const controller = new AbortController()
    const fresh = service.get({ fresh: true }, controller.signal)
    await flushAsync()
    expect(calls).toBe(2)
    controller.abort()
    const aborted = await fresh
    expect(aborted.profiles[0]!.status).toBe("error")
    expect(aborted.profiles[0]!.error.code).toBe("aborted")

    const cached = await service.get()
    expect(cached.profiles[0]!.status).toBe("ok")
    expect(cached.profiles[0]!.windows[0]!.usedPercent).toBe(12)
    expect(calls).toBe(2)
  })

  test("clearCache prevents an in-flight request from repopulating the cache", async () => {
    let calls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const service = createLimitsService(
      baseOptions({
        fetch: async () => {
          calls += 1
          if (calls === 1) await gate
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )

    const first = service.get()
    await flushAsync()
    expect(calls).toBe(1)
    service.clearCache()
    release?.()
    expect((await first).profiles[0]!.status).toBe("ok")
    expect(calls).toBe(1)

    await service.get()
    expect(calls).toBe(2)
  })

  test("resolves credentials on every real fetch so rotation is picked up", async () => {
    let loads = 0
    const seenTokens: string[] = []
    const service = createLimitsService(
      baseOptions({
        cacheTtlMs: 0,
        loadProfiles: async () => {
          loads += 1
          return [
            {
              ...LEGACY_SOURCE,
              credential: {
                ...LEGACY_SOURCE.credential!,
                type: "oauth",
                methodID: "chatgpt-browser",
                access: `token-${loads}`,
              } as ProfileSource["credential"],
            },
          ]
        },
        fetch: async (_url, init) => {
          seenTokens.push((init?.headers as Record<string, string>)["Authorization"]!)
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )
    await service.get()
    await service.get({ fresh: true })
    expect(seenTokens).toEqual(["Bearer token-1", "Bearer token-2"])
  })

  test("keeps last known windows when a refresh fails and exposes the error", async () => {
    let now = 10_000
    let calls = 0
    const service = createLimitsService(
      baseOptions({
        now: () => now,
        fetch: async () => {
          calls += 1
          if (calls === 1) return jsonResponse(USAGE_PAYLOAD)
          if (calls === 2) return jsonResponse({ error: { message: "boom" } }, 500)
          return jsonResponse({
            ...USAGE_PAYLOAD,
            rate_limit: {
              ...USAGE_PAYLOAD.rate_limit,
              primary_window: { ...USAGE_PAYLOAD.rate_limit.primary_window, used_percent: 44 },
            },
          })
        },
      }),
    )

    const first = await service.get()
    expect(first.profiles[0]!.status).toBe("ok")

    now = 30_000
    const failed = await service.get({ fresh: true })
    expect(failed.profiles[0]!.status).toBe("error")
    expect(failed.profiles[0]!.error.code).toBe("http_error")
    expect(failed.profiles[0]!.windows).toEqual(first.profiles[0]!.windows)
    expect(failed.profiles[0]!.plan).toBe("team")
    expect(failed.profiles[0]!.fetchedAt).toBe(10_000)

    // A failed refresh invalidates the TTL, so even a normal call retries.
    now = 30_100
    const recovered = await service.get()
    expect(calls).toBe(3)
    expect(recovered.profiles[0]!.status).toBe("ok")
    expect(recovered.profiles[0]!.windows[0]!.usedPercent).toBe(44)
    expect(recovered.profiles[0]!.error.code).toBe("")
  })

  test("isolates failures between profiles", async () => {
    const second: ProfileSource = {
      id: "cred_second",
      label: "Second",
      active: false,
      connectionType: "credential",
      connectionMethod: "oauth",
      credential: {
        type: "oauth",
        methodID: "chatgpt-headless",
        access: "second-token",
        metadata: { accountID: "acct_second" },
      },
    }
    const service = createLimitsService(
      baseOptions({
        loadProfiles: async () => [LEGACY_SOURCE, second],
        fetch: async (_url, init) => {
          const headers = init?.headers as Record<string, string>
          if (headers["ChatGPT-Account-ID"] === "acct_second") return jsonResponse(USAGE_PAYLOAD)
          return jsonResponse({ error: { message: "Unauthorized" } }, 401)
        },
      }),
    )
    const snapshot = await service.get()
    expect(snapshot.profiles[0]).toMatchObject({ label: "Work", status: "error", windows: [] })
    expect(snapshot.profiles[0]!.error.code).toBe("unauthorized")
    expect(snapshot.profiles[1]).toMatchObject({ label: "Second", status: "ok" })
    expect(snapshot.profiles[1]!.windows).toHaveLength(2)
  })

  test("returns profile-level errors for connections that need auth or cannot resolve", async () => {
    let fetchCalls = 0
    const service = createLimitsService(
      baseOptions({
        loadProfiles: async () => [
          {
            id: "cred_expired",
            label: "Expired",
            active: true,
            connectionType: "credential",
            connectionMethod: "oauth",
            resolveError: {
              code: "needs_auth",
              message: "Профиль OpenAI «Expired» требует повторного входа. Переподключите его через /connect.",
            },
          },
          {
            id: "cred_missing",
            label: "Missing",
            active: false,
            connectionType: "credential",
            connectionMethod: "oauth",
            resolveError: {
              code: "credential_unavailable",
              message: "Не удалось получить доступ к профилю OpenAI «Missing». Переподключите его через /connect.",
            },
          },
        ],
        fetch: async () => {
          fetchCalls += 1
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )
    const snapshot = await service.get()
    expect(fetchCalls).toBe(0)
    expect(snapshot.profiles.map((profile) => [profile.status, profile.error.code])).toEqual([
      ["error", "needs_auth"],
      ["error", "credential_unavailable"],
    ])
  })

  test("supports other OAuth methods only when token sharing is not involved", async () => {
    const service = createLimitsService(
      baseOptions({
        loadProfiles: async () => [
          {
            id: "cred_unknown",
            label: "Unknown",
            active: false,
            connectionType: "credential",
            connectionMethod: "oauth",
            credential: { type: "oauth", methodID: "some-new-method", access: "token" },
          },
          {
            id: "cred_external",
            label: "External",
            active: false,
            connectionType: "credential",
            connectionMethod: "external",
            credential: { type: "external", methodID: "corp" },
          },
        ],
      }),
    )
    const snapshot = await service.get()
    expect(snapshot.profiles[0]).toMatchObject({ status: "unsupported", kind: "unknown", usageUrl: CHATGPT_USAGE_URL })
    expect(snapshot.profiles[0]!.error.code).toBe("unsupported_credential")
    expect(snapshot.profiles[1]).toMatchObject({ status: "unsupported", kind: "external" })
  })

  test("returns an empty profile list when no OpenAI profiles are connected", async () => {
    const service = createLimitsService(baseOptions({ loadProfiles: async () => [] }))
    expect(await service.get()).toEqual({ profiles: [], fetchedAt: NOW })
  })

  test("wraps profile-listing failures as integration_unavailable", async () => {
    const service = createLimitsService(
      baseOptions({
        loadProfiles: async () => {
          throw new Error("storage exploded")
        },
      }),
    )
    const error = await usageError(service.get())
    expect(error.code).toBe("integration_unavailable")
  })

  test("uses a custom base URL without a trailing slash and supports JWT account IDs", async () => {
    let requestedUrl = ""
    let accountHeader: string | undefined
    const access = `x.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct_jwt" } })).toString("base64url")}.y`
    const service = createLimitsService(
      baseOptions({
        baseUrl: "http://127.0.0.1:9999/custom/backend-api/",
        loadProfiles: async () => [
          {
            id: "cred_jwt",
            label: "JWT",
            active: true,
            connectionType: "credential",
            connectionMethod: "oauth",
            credential: { type: "oauth", methodID: "chatgpt-browser", access },
          },
        ],
        fetch: async (url, init) => {
          requestedUrl = url
          accountHeader = (init?.headers as Record<string, string>)["ChatGPT-Account-ID"]
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )
    await service.get()
    expect(requestedUrl).toBe("http://127.0.0.1:9999/custom/backend-api/wham/usage")
    expect(accountHeader).toBe("acct_jwt")
  })
})

describe("HTTP error mapping", () => {
  test("401 maps to unauthorized with reconnect guidance", async () => {
    const service = createLimitsService(baseOptions({ fetch: async () => jsonResponse({ error: "nope" }, 401) }))
    const snapshot = await service.get()
    expect(snapshot.profiles[0]!.error.code).toBe("unauthorized")
    expect(snapshot.profiles[0]!.error.message).toContain("401")
    expect(snapshot.profiles[0]!.error.message).toContain("/connect")
  })

  test("403 maps to forbidden and includes a non-generic upstream message", async () => {
    const generic = createLimitsService(
      baseOptions({ fetch: async () => jsonResponse({ error: { message: "Forbidden" } }, 403) }),
    )
    const genericProfile = (await generic.get()).profiles[0]!
    expect(genericProfile.error.code).toBe("forbidden")
    expect(genericProfile.error.message).not.toContain("(Forbidden)")

    const detailed = createLimitsService(
      baseOptions({ fetch: async () => jsonResponse({ error: { message: "Workspace policy blocks usage" } }, 403) }),
    )
    const detailedProfile = (await detailed.get()).profiles[0]!
    expect(detailedProfile.error.code).toBe("forbidden")
    expect(detailedProfile.error.message).toContain("Workspace policy blocks usage")
  })

  test("429, 5xx and other statuses map to http_error with status", async () => {
    for (const [status, expected] of [
      [429, "429"],
      [500, "500"],
      [502, "502"],
      [404, "404"],
    ] as const) {
      const service = createLimitsService(
        baseOptions({ fetch: async () => new Response("<html>bad gateway</html>", { status }) }),
      )
      const profile = (await service.get()).profiles[0]!
      expect(profile.status).toBe("error")
      expect(profile.error.code).toBe("http_error")
      expect(profile.error.message).toContain(expected)
      expect(profile.windows).toEqual([])
    }
  })

  test("200 with invalid JSON or invalid payload maps to invalid_response", async () => {
    const invalidJson = createLimitsService(baseOptions({ fetch: async () => new Response("not json", { status: 200 }) }))
    expect((await invalidJson.get()).profiles[0]!.error.code).toBe("invalid_response")

    const invalidPayload = createLimitsService(baseOptions({ fetch: async () => jsonResponse({ rate_limit: { primary_window: {} } }) }))
    expect((await invalidPayload.get()).profiles[0]!.error.code).toBe("invalid_response")
  })

  test("fetch failures map to network_error without leaking credentials", async () => {
    const service = createLimitsService(
      baseOptions({
        fetch: async () => {
          throw new TypeError("fetch failed: connect ECONNREFUSED")
        },
      }),
    )
    const profile = (await service.get()).profiles[0]!
    expect(profile.error.code).toBe("network_error")
    expect(profile.error.message).toContain("chatgpt.com")
    expect(profile.error.message).toContain("ECONNREFUSED")
    expect(profile.error.message).not.toContain("test-access-token")
  })

  test("missing access token maps to credential_unavailable", async () => {
    const service = createLimitsService(
      baseOptions({
        loadProfiles: async () => [
          {
            ...LEGACY_SOURCE,
            credential: { type: "oauth", methodID: "chatgpt-browser", access: "   " },
          },
        ],
      }),
    )
    const profile = (await service.get()).profiles[0]!
    expect(profile.status).toBe("error")
    expect(profile.error.code).toBe("credential_unavailable")
    expect(profile.error.message).toContain("/connect")
  })
})

describe("abort and timeout", () => {
  function hangingFetch(): FetchLike {
    return (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal
        if (!signal) return
        if (signal.aborted) {
          reject(signal.reason ?? new DOMException("Aborted", "AbortError"))
          return
        }
        signal.addEventListener("abort", () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")), {
          once: true,
        })
      })
  }

  test("times out when the upstream service hangs", async () => {
    const service = createLimitsService(baseOptions({ timeoutMs: 20, fetch: hangingFetch() }))
    const profile = (await service.get()).profiles[0]!
    expect(profile.error.code).toBe("timeout")
    expect(profile.error.message).toContain("ChatGPT")
  })

  test("propagates caller cancellation as aborted", async () => {
    const controller = new AbortController()
    const service = createLimitsService(baseOptions({ timeoutMs: 5_000, fetch: hangingFetch() }))
    const promise = service.get({}, controller.signal)
    controller.abort()
    const profile = (await promise).profiles[0]!
    expect(profile.error.code).toBe("aborted")
  })

  test("an already-aborted caller signal prevents the request", async () => {
    let called = false
    const controller = new AbortController()
    controller.abort()
    const service = createLimitsService(
      baseOptions({
        fetch: async () => {
          called = true
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )
    const error = await usageError(service.get({}, controller.signal))
    expect(error.code).toBe("aborted")
    expect(called).toBe(false)
  })
})

describe("normalizeServerOptions", () => {
  test("uses documented defaults", () => {
    expect(normalizeServerOptions(undefined)).toEqual({
      integrationId: "openai",
      baseUrl: "https://chatgpt.com/backend-api",
      timeoutMs: 15_000,
      cacheTtlMs: 10_000,
    })
  })

  test("normalizes custom values and clamps ranges", () => {
    expect(
      normalizeServerOptions({
        integrationId: "  my-openai  ",
        baseUrl: "https://example.test/backend-api///",
        timeoutMs: 999_999,
        cacheTtlMs: -50,
      }),
    ).toEqual({
      integrationId: "my-openai",
      baseUrl: "https://example.test/backend-api",
      timeoutMs: 60_000,
      cacheTtlMs: 0,
    })

    expect(normalizeServerOptions({ timeoutMs: 1, cacheTtlMs: 100.6 })).toMatchObject({
      timeoutMs: 1_000,
      cacheTtlMs: 101,
    })
  })

  test("falls back on invalid values", () => {
    expect(
      normalizeServerOptions({
        integrationId: "   ",
        baseUrl: "ftp://example.test",
        timeoutMs: "fast",
        cacheTtlMs: Number.POSITIVE_INFINITY,
      }),
    ).toMatchObject({
      integrationId: "openai",
      baseUrl: DEFAULT_BASE_URL,
      timeoutMs: 15_000,
      cacheTtlMs: 10_000,
    })
  })
})
