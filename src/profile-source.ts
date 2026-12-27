import type { ProfileErrorInfo } from "./rpc"

export type CredentialValue =
  | {
      readonly type: "oauth"
      readonly methodID: string
      readonly refresh?: string
      readonly access: string
      readonly expires?: number
      readonly metadata?: Record<string, unknown>
    }
  | { readonly type: "key"; readonly key: string; readonly metadata?: Record<string, unknown> }
  | { readonly type: "external"; readonly methodID: string; readonly metadata?: Record<string, unknown> }

/** One connection returned by the OpenCode OpenAI integration, with its resolved credential. */
export interface ProfileSource {
  readonly id: string
  readonly label: string
  readonly active: boolean
  readonly connectionType: "credential" | "env"
  readonly connectionMethod?: "key" | "oauth" | "external"
  readonly envName?: string
  readonly credential?: CredentialValue
  readonly resolveError?: ProfileErrorInfo
}
