import type { Accessor } from "solid-js"
import type { ProfileErrorInfo, ProfileSnapshot } from "../rpc"

export interface LimitsState {
  readonly profiles: Accessor<ProfileSnapshot[]>
  readonly error: Accessor<ProfileErrorInfo | null>
  readonly loading: Accessor<boolean>
  readonly refreshing: Accessor<boolean>
  /** Wall clock refreshed periodically so countdowns stay current even without new data. */
  readonly now: Accessor<number>
}
