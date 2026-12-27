import { UsageError } from "./errors"
import { isRecord, nonEmptyString } from "./guards"
import type { ServerOptions } from "./options"
import type { ProfileSource } from "./profile-source"
import { parseUsageResponse, type ProfileUsageData } from "./usage-parse"

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface FetchProfileInput {
  readonly source: ProfileSource
  readonly accessToken: string
  readonly accountId?: string
  readonly options: ServerOptions
  readonly fetchImpl: FetchLike
  readonly now: () => number
  readonly userAgent: string
  readonly signal?: AbortSignal
}

function upstreamErrorMessage(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined
  let raw: unknown
  if (typeof payload.error === "string") raw = payload.error
  else if (isRecord(payload.error)) raw = payload.error.message
  else if (typeof payload.detail === "string") raw = payload.detail
  else if (typeof payload.message === "string") raw = payload.message
  const message = nonEmptyString(raw)
  if (!message) return undefined
  return message.length > 300 ? `${message.slice(0, 297)}...` : message
}

function httpError(status: number, payload: unknown): UsageError {
  const upstream = upstreamErrorMessage(payload)
  if (status === 401) {
    return new UsageError("unauthorized", "Профиль OpenAI отклонил вход (HTTP 401). Переподключите его через /connect.", {
      status,
    })
  }
  if (status === 403) {
    const detail = upstream && !/^forbidden$/i.test(upstream) ? ` (${upstream})` : ""
    return new UsageError(
      "forbidden",
      `Доступ к лимитам ChatGPT запрещён (HTTP 403)${detail}. Проверьте профиль и при необходимости переподключите его через /connect.`,
      { status },
    )
  }
  if (status === 429) {
    return new UsageError("http_error", "Сервис ChatGPT временно ограничил запросы (HTTP 429). Попробуйте позже.", {
      status,
    })
  }
  if (status >= 500) {
    return new UsageError("http_error", `Сервис ChatGPT временно недоступен (HTTP ${status}). Попробуйте позже.`, {
      status,
    })
  }
  return new UsageError("http_error", `Сервис ChatGPT вернул ошибку HTTP ${status}. Попробуйте позже.`, { status })
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return "неизвестная ошибка сети"
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const name = (error as { name?: unknown }).name
  return name === "TimeoutError" || name === "AbortError"
}

function requestSignal(caller: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new DOMException("The ChatGPT usage request timed out.", "TimeoutError"))
  }, timeoutMs)
  const onAbort = () => controller.abort(caller?.reason)
  if (caller) {
    if (caller.aborted) controller.abort(caller.reason)
    else caller.addEventListener("abort", onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer)
      caller?.removeEventListener("abort", onAbort)
    },
  }
}

function requestFailure(error: unknown, caller: AbortSignal | undefined, timedOut: boolean, timeoutMs: number): UsageError {
  if (caller?.aborted) {
    return new UsageError("aborted", "Обновление лимитов OpenAI отменено.", { cause: error })
  }
  if (timedOut || isTimeoutError(error)) {
    const seconds = Math.max(1, Math.round(timeoutMs / 1000))
    return new UsageError("timeout", `Сервис ChatGPT не ответил за ${seconds} с. Попробуйте обновить позже.`, {
      cause: error,
    })
  }
  return new UsageError("network_error", `Не удалось связаться с chatgpt.com: ${errorText(error)}`, { cause: error })
}

export async function requestProfileUsage(input: FetchProfileInput): Promise<ProfileUsageData> {
  const { source, accessToken, accountId, options, fetchImpl, now, userAgent, signal } = input
  if (signal?.aborted) {
    throw new UsageError("aborted", "Обновление лимитов OpenAI отменено.")
  }
  if (!accessToken) {
    throw new UsageError("credential_unavailable", `OpenCode не вернул токен профиля OpenAI «${source.label}». Переподключите его через /connect.`)
  }

  const url = `${options.baseUrl.replace(/\/+$/, "")}/wham/usage`
  const requestState = requestSignal(signal, options.timeoutMs)
  try {
    let response: Response
    let text: string
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "User-Agent": userAgent,
      }
      if (accountId) headers["ChatGPT-Account-ID"] = accountId
      response = await fetchImpl(url, {
        method: "GET",
        headers,
        signal: requestState.signal,
      })
      text = await response.text()
    } catch (error) {
      throw requestFailure(error, signal, requestState.didTimeout(), options.timeoutMs)
    }

    let payload: unknown
    let parsed = true
    try {
      payload = JSON.parse(text)
    } catch {
      parsed = false
    }

    if (!response.ok) throw httpError(response.status, payload)
    if (!parsed) {
      throw new UsageError("invalid_response", "ChatGPT вернул некорректный JSON. Попробуйте обновить позже.")
    }

    const fetchedAt = now()
    const usage = parseUsageResponse(payload, fetchedAt)
    return { ...usage, fetchedAt }
  } finally {
    requestState.cleanup()
  }
}
