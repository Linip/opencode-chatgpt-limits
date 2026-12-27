import { accountIdFromCredential } from "./auth"
import { CHATGPT_USAGE_URL, SUPPORTED_OAUTH_METHODS, TOKEN_SHARING_METHOD } from "./constants"
import { nonEmptyString } from "./guards"
import type { ProfileSource } from "./profile-source"
import type { ProfileErrorInfo, ProfileKind, ProfileSnapshot } from "./rpc"
import { emptyCredits, emptySpendControl, type ProfileUsageData } from "./usage-parse"

export type Classification =
  | { readonly snapshot: ProfileSnapshot }
  | {
      readonly source: ProfileSource
      readonly kind: "chatgpt"
      readonly method: string
      readonly accessToken: string
      readonly accountId?: string
    }

function emptyProfile(source: ProfileSource, kind: ProfileKind, method: string): ProfileSnapshot {
  return {
    id: source.id,
    label: source.label,
    active: source.active,
    kind,
    method,
    plan: "",
    status: "unsupported",
    fetchedAt: 0,
    windows: [],
    additionalLimits: [],
    spendControl: emptySpendControl(),
    credits: emptyCredits(),
    error: { code: "", message: "" },
    usageUrl: "",
  }
}

export function unsupportedProfile(
  source: ProfileSource,
  kind: ProfileKind,
  method: string,
  code: ProfileErrorInfo["code"],
  message: string,
  usageUrl = "",
): ProfileSnapshot {
  return {
    ...emptyProfile(source, kind, method),
    status: "unsupported",
    error: { code, message },
    usageUrl,
  }
}

export function errorProfile(
  source: ProfileSource,
  kind: ProfileKind,
  method: string,
  error: ProfileErrorInfo,
  stale?: ProfileUsageData,
): ProfileSnapshot {
  return {
    ...emptyProfile(source, kind, method),
    status: "error",
    plan: stale?.plan ?? "",
    fetchedAt: stale?.fetchedAt ?? 0,
    windows: stale?.windows ?? [],
    additionalLimits: stale?.additionalLimits ?? [],
    spendControl: stale?.spendControl ?? emptySpendControl(),
    credits: stale?.credits ?? emptyCredits(),
    error,
  }
}

export function okProfile(
  source: ProfileSource,
  kind: ProfileKind,
  method: string,
  data: ProfileUsageData,
  usageUrl = "",
): ProfileSnapshot {
  return {
    ...emptyProfile(source, kind, method),
    status: "ok",
    plan: data.plan,
    fetchedAt: data.fetchedAt,
    windows: data.windows,
    additionalLimits: data.additionalLimits,
    spendControl: data.spendControl,
    credits: data.credits,
    usageUrl,
  }
}

export function classifySource(source: ProfileSource): Classification {
  if (source.resolveError) {
    const method = source.connectionMethod ?? (source.connectionType === "env" ? "env" : "credential")
    return { snapshot: errorProfile(source, "unknown", method, source.resolveError) }
  }
  if (source.connectionType === "env") {
    const envName = source.envName ?? source.label
    return {
      snapshot: unsupportedProfile(
        source,
        "api-key",
        "env",
        "api_key",
        `Профиль «${source.label}» использует API-ключ из переменной окружения ${envName}. Лимиты подписки ChatGPT для API-ключей недоступны.`,
      ),
    }
  }
  const credential = source.credential
  if (!credential) {
    return {
      snapshot: errorProfile(source, "unknown", source.connectionMethod ?? "credential", {
        code: "credential_unavailable",
        message: `OpenCode не вернул данные доступа профиля OpenAI «${source.label}». Переподключите его через /connect.`,
      }),
    }
  }
  if (credential.type === "key") {
    return {
      snapshot: unsupportedProfile(
        source,
        "api-key",
        "key",
        "api_key",
        `Профиль «${source.label}» использует API-ключ OpenAI. Лимиты подписки ChatGPT к API-ключам не применяются.`,
      ),
    }
  }
  if (credential.type === "external") {
    return {
      snapshot: unsupportedProfile(
        source,
        "external",
        nonEmptyString(credential.methodID) ?? "external",
        "unsupported_credential",
        `Профиль «${source.label}» использует внешний источник ключа. Лимиты подписки ChatGPT для него недоступны.`,
      ),
    }
  }

  const method = nonEmptyString(credential.methodID) ?? source.connectionMethod ?? "oauth"
  if (method === TOKEN_SHARING_METHOD) {
    return {
      snapshot: unsupportedProfile(
        source,
        "token-sharing",
        method,
        "token_sharing",
        `Профиль «${source.label}» подключён через «Sign in with ChatGPT» (chatgpt-token-sharing). OpenAI не предоставляет API для чтения лимитов такого входа — откройте ChatGPT → Настройки → Использование.`,
        CHATGPT_USAGE_URL,
      ),
    }
  }
  if (!SUPPORTED_OAUTH_METHODS.has(method)) {
    return {
      snapshot: unsupportedProfile(
        source,
        "unknown",
        method,
        "unsupported_credential",
        `Способ входа OpenAI «${method}» не поддерживается для чтения лимитов. Откройте ChatGPT → Настройки → Использование.`,
        CHATGPT_USAGE_URL,
      ),
    }
  }
  const accessToken = nonEmptyString(credential.access) ?? ""
  return {
    source,
    kind: "chatgpt",
    method,
    accessToken,
    accountId: accountIdFromCredential({ access: accessToken, metadata: credential.metadata }),
  }
}
