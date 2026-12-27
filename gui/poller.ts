import { STARTUP_RETRY_DELAYS_MS, isTransientStartupError } from "./format"
import type { LimitsSnapshot, ProfileErrorInfo, ProfileSnapshot } from "./types"

export type PollerOutcome =
  | { readonly snapshot: LimitsSnapshot; readonly error?: undefined }
  | { readonly snapshot?: undefined; readonly error: ProfileErrorInfo }

export interface PollerState {
  readonly profiles: readonly ProfileSnapshot[] | null
  readonly error: ProfileErrorInfo | null
  readonly loading: boolean
  readonly refreshing: boolean
}

export interface PollerTimers {
  setTimeout(handler: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
  setInterval(handler: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

export interface LimitsPollerOptions {
  request(fresh: boolean): Promise<PollerOutcome>
  onChange(state: PollerState): void
  refreshIntervalMs: number
  internalError(caught: unknown): ProfileErrorInfo
  isTransient?: (code: string) => boolean
  timers?: PollerTimers
  startupRetryDelays?: readonly number[]
}

export interface LimitsPoller {
  state(): PollerState
  start(): void
  refresh(fresh?: boolean): Promise<void>
  scheduleRefresh(delayMs: number): void
  clearDebounce(): void
  dispose(): void
}

const globalTimers: PollerTimers = {
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (handler, ms) => setInterval(handler, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
}

export function createLimitsPoller(options: LimitsPollerOptions): LimitsPoller {
  const timers = options.timers ?? globalTimers
  const retryDelays = options.startupRetryDelays ?? STARTUP_RETRY_DELAYS_MS
  const transient = options.isTransient ?? isTransientStartupError

  let profiles: ProfileSnapshot[] | null = null
  let error: ProfileErrorInfo | null = null
  let loading = true
  let refreshing = false
  let disposed = false
  let started = false
  let inFlight: Promise<void> | undefined
  let inFlightFresh = false
  let debounceTimer: unknown
  let debounceActive = false
  let refreshTimer: unknown
  let refreshTimerActive = false
  let startupRetries = 0

  function state(): PollerState {
    return { profiles, error, loading, refreshing }
  }

  function notify(): void {
    if (!disposed) options.onChange(state())
  }

  function clearDebounce(): void {
    if (debounceActive) {
      timers.clearTimeout(debounceTimer)
      debounceActive = false
      debounceTimer = undefined
    }
  }

  function scheduleRefresh(delayMs: number): void {
    if (disposed) return
    clearDebounce()
    debounceActive = true
    debounceTimer = timers.setTimeout(() => {
      debounceActive = false
      debounceTimer = undefined
      void refresh(true)
    }, delayMs)
  }

  async function fetchOnce(fresh: boolean): Promise<void> {
    let retryScheduled = false
    try {
      const result = await options.request(fresh)
      if (disposed) return
      if (result.snapshot) {
        clearDebounce()
        startupRetries = 0
        profiles = result.snapshot.profiles
        error = null
      } else {
        const info = result.error ?? { code: "internal", message: "Не удалось получить лимиты OpenAI." }
        if (info.code === "aborted") return
        if (profiles === null && startupRetries < retryDelays.length && transient(info.code)) {
          // The GUI half can load before the server RPC is registered or the
          // server is connected; stay in the loading state and retry shortly.
          const delay = retryDelays[startupRetries]!
          startupRetries += 1
          retryScheduled = true
          error = null
          loading = true
          scheduleRefresh(delay)
        } else {
          error = info
        }
      }
    } catch (caught) {
      if (!disposed) error = options.internalError(caught)
    } finally {
      if (!disposed) {
        if (!retryScheduled) loading = false
        refreshing = false
        notify()
      }
    }
  }

  async function refresh(fresh = false): Promise<void> {
    if (disposed) return
    while (inFlight) {
      if (!fresh || inFlightFresh) return inFlight
      await inFlight
      if (disposed) return
    }
    refreshing = true
    inFlightFresh = fresh
    notify()
    let current: Promise<void>
    current = fetchOnce(fresh).finally(() => {
      if (inFlight === current) {
        inFlight = undefined
        inFlightFresh = false
      }
    })
    inFlight = current
    return current
  }

  return {
    state,
    start() {
      if (disposed || started) return
      started = true
      refreshTimerActive = true
      refreshTimer = timers.setInterval(() => {
        void refresh(true)
      }, options.refreshIntervalMs)
      void refresh(false)
    },
    refresh,
    scheduleRefresh,
    clearDebounce,
    dispose() {
      if (disposed) return
      disposed = true
      if (refreshTimerActive) {
        timers.clearInterval(refreshTimer)
        refreshTimerActive = false
        refreshTimer = undefined
      }
      clearDebounce()
    },
  }
}
