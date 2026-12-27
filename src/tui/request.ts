import { isRecord } from "../guards"
import type { PollerOutcome } from "../limits-poller"
import { normalizeProfileErrorCode, type ProfileErrorInfo } from "../rpc"
import { parseSnapshot } from "../snapshot"

export interface TuiRpcClient {
  get(input: { fresh: boolean }, options: { signal: AbortSignal }): Promise<unknown>
}

export function errorInfo(error: unknown): ProfileErrorInfo {
  if (isRecord(error)) {
    const message =
      typeof error.message === "string" && error.message ? error.message : "Не удалось получить лимиты OpenAI."
    const data = isRecord(error.data) ? error.data : undefined
    const rawCode = typeof data?.code === "string" ? data.code : typeof error.type === "string" ? error.type : undefined
    if (rawCode !== undefined) {
      return { code: normalizeProfileErrorCode(rawCode) || "internal", message }
    }
    if (error instanceof Error) {
      return {
        code: "network_error",
        message: `Не удалось связаться с сервером OpenCode: ${error.message || "неизвестная ошибка"}`,
      }
    }
    return { code: "internal", message }
  }
  return { code: "internal", message: "Не удалось получить лимиты OpenAI." }
}

export async function requestTuiSnapshot(
  rpc: TuiRpcClient,
  fresh: boolean,
  signal: AbortSignal,
): Promise<PollerOutcome> {
  try {
    const raw = await rpc.get({ fresh }, { signal })
    const snapshot = parseSnapshot(raw)
    if (!snapshot) {
      return {
        error: {
          code: "invalid_response",
          message:
            "OpenCode вернул неожиданный ответ RPC. Убедитесь, что серверная часть плагина chatgpt-limits загружена и обновлена.",
        },
      }
    }
    return { snapshot }
  } catch (caught) {
    if (signal.aborted) {
      return { error: { code: "aborted", message: "Обновление лимитов OpenAI отменено." } }
    }
    return { error: errorInfo(caught) }
  }
}
