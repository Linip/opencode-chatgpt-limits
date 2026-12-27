import { describe, expect, test } from "bun:test"
import { createLimitsPoller as createTuiPoller, type PollerTimers } from "../src/limits-poller"
import { createLimitsPoller as createGuiPoller } from "../gui/poller"
import { SNAPSHOT } from "./fixtures"

async function flushAsync(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

interface FakeTimers {
  readonly timers: PollerTimers
  timeouts: Map<number, { handler: () => void; ms: number }>
  intervals: Map<number, { handler: () => void; ms: number }>
  fireNextTimeout(): void
  countIntervals(): number
}

function createFakeTimers(): FakeTimers {
  let nextId = 1
  const timeouts = new Map<number, { handler: () => void; ms: number }>()
  const intervals = new Map<number, { handler: () => void; ms: number }>()
  return {
    timeouts,
    intervals,
    timers: {
      setTimeout(handler, ms) {
        const id = nextId++
        timeouts.set(id, { handler, ms })
        return id
      },
      clearTimeout(handle) {
        timeouts.delete(handle as number)
      },
      setInterval(handler, ms) {
        const id = nextId++
        intervals.set(id, { handler, ms })
        return id
      },
      clearInterval(handle) {
        intervals.delete(handle as number)
      },
    },
    fireNextTimeout() {
      const first = timeouts.entries().next()
      if (first.done) return
      const [id, entry] = first.value
      timeouts.delete(id)
      entry.handler()
    },
    countIntervals() {
      return intervals.size
    },
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

for (const [name, createLimitsPoller] of [
  ["TUI poller", createTuiPoller],
  ["GUI poller", createGuiPoller],
] as const) {
  describe(name, () => {
    test("starts, updates state, polls on an interval and disposes cleanly", async () => {
      const fake = createFakeTimers()
      const requests: boolean[] = []
      const changes: number[] = []
      const poller = createLimitsPoller({
        request: async (fresh) => {
          requests.push(fresh)
          return { snapshot: SNAPSHOT }
        },
        onChange: () => changes.push(1),
        refreshIntervalMs: 60_000,
        internalError: (caught) => ({ code: "internal", message: String(caught) }),
        timers: fake.timers,
      })

      expect(poller.state()).toEqual({ profiles: null, error: null, loading: true, refreshing: false })
      poller.start()
      expect(poller.state().refreshing).toBe(true)
      await flushAsync()
      expect(requests).toEqual([false])
      expect(poller.state()).toEqual({ profiles: SNAPSHOT.profiles, error: null, loading: false, refreshing: false })
      expect(changes.length).toBeGreaterThanOrEqual(2)
      expect(fake.countIntervals()).toBe(1)

      const interval = [...fake.intervals.values()][0]!
      interval.handler()
      await flushAsync()
      expect(requests).toEqual([false, true])

      poller.dispose()
      expect(fake.countIntervals()).toBe(0)
      const changesAfterDispose = changes.length
      await poller.refresh(true)
      expect(requests).toEqual([false, true])
      expect(changes.length).toBe(changesAfterDispose)
    })

    test("deduplicates in-flight calls and makes fresh wait for an older non-fresh request", async () => {
      const fake = createFakeTimers()
      const first = deferred<{ snapshot: typeof SNAPSHOT }>()
      const second = deferred<{ snapshot: typeof SNAPSHOT }>()
      const gates = [first, second]
      const requests: boolean[] = []
      const poller = createLimitsPoller({
        request: (fresh) => {
          requests.push(fresh)
          return gates[requests.length - 1]!.promise
        },
        onChange: () => {},
        refreshIntervalMs: 60_000,
        internalError: (caught) => ({ code: "internal", message: String(caught) }),
        timers: fake.timers,
      })

      const a = poller.refresh(false)
      const duplicate = poller.refresh(false)
      const fresh = poller.refresh(true)
      await flushAsync()
      expect(requests).toEqual([false])

      first.resolve({ snapshot: SNAPSHOT })
      await flushAsync()
      expect(requests).toEqual([false, true])
      const duplicateFresh = poller.refresh(true)
      expect(requests).toEqual([false, true])

      second.resolve({ snapshot: SNAPSHOT })
      await Promise.all([a, duplicate, fresh, duplicateFresh])
      expect(requests).toEqual([false, true])
      expect(poller.state().profiles).toEqual(SNAPSHOT.profiles)
      expect(poller.state().loading).toBe(false)
    })

    test("retries transient startup failures with the configured backoff", async () => {
      const fake = createFakeTimers()
      const outcomes = [
        { error: { code: "network_error" as const, message: "offline" } },
        { error: { code: "timeout" as const, message: "slow" } },
        { snapshot: SNAPSHOT },
      ]
      let calls = 0
      const poller = createLimitsPoller({
        request: async () => outcomes[Math.min(calls++, outcomes.length - 1)]!,
        onChange: () => {},
        refreshIntervalMs: 60_000,
        internalError: (caught) => ({ code: "internal", message: String(caught) }),
        timers: fake.timers,
      })

      const first = poller.refresh(false)
      await first
      expect(calls).toBe(1)
      expect(poller.state()).toMatchObject({ profiles: null, error: null, loading: true, refreshing: false })
      expect([...fake.timeouts.values()].map((item) => item.ms)).toEqual([500])

      fake.fireNextTimeout()
      await flushAsync()
      expect(calls).toBe(2)
      expect([...fake.timeouts.values()].map((item) => item.ms)).toEqual([1_500])

      fake.fireNextTimeout()
      await flushAsync()
      expect(calls).toBe(3)
      expect(poller.state()).toMatchObject({ profiles: SNAPSHOT.profiles, error: null, loading: false })
      expect(fake.timeouts.size).toBe(0)
    })

    test("does not retry non-transient or aborted startup errors", async () => {
      for (const code of ["unauthorized", "aborted"] as const) {
        const fake = createFakeTimers()
        let calls = 0
        const poller = createLimitsPoller({
          request: async () => {
            calls += 1
            return { error: { code, message: "stop" } }
          },
          onChange: () => {},
          refreshIntervalMs: 60_000,
          internalError: (caught) => ({ code: "internal", message: String(caught) }),
          timers: fake.timers,
        })
        await poller.refresh(false)
        expect(calls).toBe(1)
        expect(fake.timeouts.size).toBe(0)
        expect(poller.state().loading).toBe(false)
        expect(poller.state().profiles).toBeNull()
        expect(poller.state().error).toEqual(code === "aborted" ? null : { code, message: "stop" })
      }
    })

    test("debounces scheduled refreshes and cancels pending timers on dispose", async () => {
      const fake = createFakeTimers()
      let calls = 0
      const poller = createLimitsPoller({
        request: async () => {
          calls += 1
          return { snapshot: SNAPSHOT }
        },
        onChange: () => {},
        refreshIntervalMs: 60_000,
        internalError: (caught) => ({ code: "internal", message: String(caught) }),
        timers: fake.timers,
      })

      poller.scheduleRefresh(1_500)
      poller.scheduleRefresh(300)
      expect(fake.timeouts.size).toBe(1)
      expect([...fake.timeouts.values()][0]!.ms).toBe(300)
      fake.fireNextTimeout()
      await flushAsync()
      expect(calls).toBe(1)

      poller.scheduleRefresh(300)
      poller.dispose()
      expect(fake.timeouts.size).toBe(0)
      fake.fireNextTimeout()
      await flushAsync()
      expect(calls).toBe(1)
    })

    test("reports an unexpected thrown error as internal and clears loading", async () => {
      const poller = createLimitsPoller({
        request: async () => {
          throw new Error("boom")
        },
        onChange: () => {},
        refreshIntervalMs: 60_000,
        internalError: (caught) => ({
          code: "internal",
          message: `Внутренняя ошибка плагина: ${(caught as Error).message}`,
        }),
      })
      await poller.refresh(false)
      expect(poller.state()).toMatchObject({
        loading: false,
        refreshing: false,
        error: { code: "internal", message: "Внутренняя ошибка плагина: boom" },
      })
      poller.dispose()
    })
  })
}
