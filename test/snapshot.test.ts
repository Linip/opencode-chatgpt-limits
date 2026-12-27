import { describe, expect, test } from "bun:test"
import { parseSnapshot } from "../src/snapshot"
import { errorInfo, requestTuiSnapshot, type TuiRpcClient } from "../src/tui/request"
import { normalizeUiOptions } from "../src/tui/options"
import { SNAPSHOT } from "./fixtures"

describe("TUI snapshot parser", () => {
  test("accepts and normalizes the server snapshot", () => {
    expect(parseSnapshot(SNAPSHOT)).toEqual(SNAPSHOT)
  })

  test("drops malformed profiles and windows while clamping values", () => {
    const parsed = parseSnapshot(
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
            error: { code: "some-new-code", message: "boom" },
            junk: "ignored",
          },
          { id: "broken-profile", label: "Broken", kind: "something", status: "ok" },
        ],
        fetchedAt: 12_345,
        extra: true,
      },
      0,
    )
    expect(parsed?.fetchedAt).toBe(12_345)
    expect(parsed?.profiles).toHaveLength(1)
    expect(parsed?.profiles[0]).toMatchObject({ id: "cred_work", active: false })
    expect(parsed?.profiles[0]!.windows).toEqual([
      { id: "primary", usedPercent: 100, windowSeconds: 18_000, resetsAt: 1000, limitReached: false },
      { id: "secondary", usedPercent: 0, windowSeconds: 604_800, resetsAt: 2000, limitReached: true },
    ])
    expect(parsed?.profiles[0]!.additionalLimits).toHaveLength(1)
    expect(parsed?.profiles[0]!.additionalLimits[0]!.name).toBe("Extra")
    expect(parsed?.profiles[0]!.error).toEqual({ code: "internal", message: "boom" })
  })

  test("rejects malformed root payloads", () => {
    for (const payload of [undefined, null, [], {}, { profiles: null }, { profiles: "nope" }]) {
      expect(parseSnapshot(payload)).toBeUndefined()
    }
  })
})

describe("TUI request adapter", () => {
  function client(get: TuiRpcClient["get"]): TuiRpcClient {
    return { get }
  }

  test("returns a parsed snapshot", async () => {
    const controller = new AbortController()
    const result = await requestTuiSnapshot(client(async () => SNAPSHOT), false, controller.signal)
    expect(result.snapshot).toEqual(SNAPSHOT)
    expect(result.error).toBeUndefined()
  })

  test("maps an unexpected RPC shape to invalid_response", async () => {
    const controller = new AbortController()
    const result = await requestTuiSnapshot(client(async () => ({ nope: true })), true, controller.signal)
    expect(result.snapshot).toBeUndefined()
    expect(result.error?.code).toBe("invalid_response")
  })

  test("maps thrown RPC errors through errorInfo", async () => {
    const controller = new AbortController()
    const rpcError = Object.assign(new Error("rpc failed"), {
      data: { code: "integration_unavailable" },
    })
    const result = await requestTuiSnapshot(
      client(async () => {
        throw rpcError
      }),
      false,
      controller.signal,
    )
    expect(result.error).toEqual({ code: "integration_unavailable", message: "rpc failed" })

    const malformed = await requestTuiSnapshot(
      client(async () => {
        throw Object.assign(new Error("rpc not registered"), { type: "rpc.not_found" })
      }),
      false,
      controller.signal,
    )
    expect(malformed.error?.code).toBe("rpc_error")
    expect(errorInfo("oops")).toEqual({ code: "internal", message: "Не удалось получить лимиты OpenAI." })
    expect(errorInfo(new Error("offline"))).toEqual({
      code: "network_error",
      message: "Не удалось связаться с сервером OpenCode: offline",
    })
  })

  test("maps a signal abort to the aborted code", async () => {
    const controller = new AbortController()
    const pending = requestTuiSnapshot(
      client(
        (_input, { signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true })
          }),
      ),
      false,
      controller.signal,
    )
    controller.abort()
    expect((await pending).error?.code).toBe("aborted")
  })
})

describe("TUI options", () => {
  test("normalizes defaults and custom values", () => {
    expect(normalizeUiOptions(undefined)).toEqual({
      refreshIntervalMs: 60_000,
      showHomePanel: true,
      showSidebar: true,
      thresholds: { warningAt: 70, dangerAt: 90 },
      integrationId: "openai",
    })
    expect(
      normalizeUiOptions({
        refreshIntervalMs: 5,
        showHomePanel: false,
        showSidebar: false,
        warningAt: 50,
        dangerAt: 80,
        integrationId: "  my-openai  ",
      }),
    ).toEqual({
      refreshIntervalMs: 10_000,
      showHomePanel: false,
      showSidebar: false,
      thresholds: { warningAt: 50, dangerAt: 80 },
      integrationId: "my-openai",
    })
    expect(normalizeUiOptions({ refreshIntervalMs: 1_000_000 }).refreshIntervalMs).toBe(600_000)
  })
})
