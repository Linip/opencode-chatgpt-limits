import { UsageError } from "./errors"
import type { ProfileUsageData } from "./usage-parse"

interface CachedEntry {
  readonly data: ProfileUsageData
  expiresAt: number
}

interface InflightEntry {
  promise: Promise<ProfileUsageData>
  readonly controller: AbortController
  readonly fresh: boolean
  waiters: number
}

export interface UsageCache {
  /**
   * Returns cached data or joins/starts a shared fetch. `fresh` skips the TTL
   * cache and waits for an older non-fresh in-flight request before starting
   * a new network request. Each caller's signal only cancels that caller; the
   * shared upstream request is aborted only when every waiter has left.
   */
  fetch(
    id: string,
    load: (signal: AbortSignal) => Promise<ProfileUsageData>,
    fresh: boolean,
    signal?: AbortSignal,
  ): Promise<ProfileUsageData>
  peek(id: string): ProfileUsageData | undefined
  clear(): void
}

function abortedError(): UsageError {
  return new UsageError("aborted", "Обновление лимитов OpenAI отменено.")
}

function isAborted(error: unknown): boolean {
  return error instanceof UsageError && error.code === "aborted"
}

export function createUsageCache(ttlMs: number, now: () => number): UsageCache {
  const entries = new Map<string, CachedEntry>()
  const inflight = new Map<string, InflightEntry>()
  let generation = 0

  function waitFor(entry: InflightEntry, callerSignal?: AbortSignal): Promise<ProfileUsageData> {
    entry.waiters += 1
    let released = false
    const release = () => {
      if (released) return
      released = true
      entry.waiters -= 1
    }
    if (!callerSignal) {
      return entry.promise.finally(release)
    }
    return new Promise<ProfileUsageData>((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        callerSignal.removeEventListener("abort", onAbort)
        release()
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        if (entry.waiters <= 0) entry.controller.abort(callerSignal.reason)
        reject(abortedError())
      }
      const finish = () => {
        if (settled) return false
        settled = true
        cleanup()
        return true
      }
      entry.promise.then(
        (data) => {
          if (finish()) resolve(data)
        },
        (error: unknown) => {
          if (finish()) reject(error)
        },
      )
      if (callerSignal.aborted) onAbort()
      else callerSignal.addEventListener("abort", onAbort, { once: true })
    })
  }

  function start(
    id: string,
    load: (signal: AbortSignal) => Promise<ProfileUsageData>,
    fresh: boolean,
  ): InflightEntry {
    const controller = new AbortController()
    const startGeneration = generation
    const entry: InflightEntry = {
      promise: Promise.resolve() as unknown as Promise<ProfileUsageData>,
      controller,
      fresh,
      waiters: 0,
    }
    const promise = load(controller.signal)
      .then((data) => {
        if (startGeneration === generation) {
          entries.set(id, { data, expiresAt: now() + ttlMs })
        }
        return data
      })
      .catch((error: unknown) => {
        if (!isAborted(error)) {
          const hit = entries.get(id)
          if (hit) entries.set(id, { data: hit.data, expiresAt: 0 })
        }
        throw error
      })
      .finally(() => {
        if (inflight.get(id) === entry) inflight.delete(id)
      })
    // The request may outlive all waiters; keep a rejected shared promise handled.
    void promise.catch(() => {})
    entry.promise = promise
    inflight.set(id, entry)
    return entry
  }

  async function fetchProfile(
    id: string,
    load: (signal: AbortSignal) => Promise<ProfileUsageData>,
    fresh: boolean,
    callerSignal?: AbortSignal,
  ): Promise<ProfileUsageData> {
    if (callerSignal?.aborted) throw abortedError()
    for (;;) {
      if (!fresh) {
        const hit = entries.get(id)
        if (hit && hit.expiresAt > now()) return hit.data
      }
      const existing = inflight.get(id)
      if (existing) {
        if (!fresh || existing.fresh) return waitFor(existing, callerSignal)
        try {
          await waitFor(existing, callerSignal)
        } catch (error) {
          if (callerSignal?.aborted) throw error
          // The older non-fresh request failed; still honor fresh by retrying.
        }
        continue
      }
      return waitFor(start(id, load, fresh), callerSignal)
    }
  }

  return {
    fetch: fetchProfile,
    peek(id) {
      return entries.get(id)?.data
    },
    clear() {
      entries.clear()
      generation += 1
    },
  }
}
