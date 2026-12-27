# AGENTS.md

## Repository shape

Single-package OpenCode 2 plugin, TypeScript exported directly (no build step):

- `.` (`src/index.ts`): server half; enumerates every OpenAI connection (`src/profiles.ts`), resolves credentials, registers RPC `chatgpt-limits.get`; parsing/http/classification/cache are split across `src/usage-parse.ts`, `src/http.ts`, `src/classify.ts`, `src/cache.ts`.
- `./tui` (`src/tui.tsx`): TUI home panel (`home.footer` prepended), session sidebar, dialog, `/gpt-limits`; UI pieces live in `src/tui/`, polling in `src/limits-poller.ts`, RPC snapshot parsing in `src/snapshot.ts`.
- `./rpc` (`src/rpc.ts`): shared RPC schema and types.
- `./gui-experimental` (`gui/plugin.toml`): OpenCode Desktop GUI (`gui/init.ts`) — draft card (`gui/draft.ts`), session-header pill (`gui/pill.ts`), dialog (`gui/dialog.ts`), command; polling in `gui/poller.ts`; contract `1.22`, capability `server-rpc` only.

## Invariants

- Access/refresh tokens stay server-side: resolve them via `ctx.integration.get` + `ctx.integration.connection.resolve` in `src/index.ts`; never expose them in RPC output, TUI/GUI state, logs or tests.
- Never send `chatgpt-token-sharing` tokens to `/wham/usage`. OpenAI has no supported usage API for them; show `unsupported` with `https://chatgpt.com/settings/usage`. Never copy another profile's limits to a token-sharing profile, even for the same account.
- Every connected OpenAI profile is listed, including inactive ones. `active` comes from `ctx.integration.connection.active("openai")`.
- Window names come from `limit_window_seconds` (`describeWindowDuration`), never from `primary`/`secondary` position: Pro plans can put the weekly window in `primary_window`.
- `used_percent` is usage, not remaining; UI computes the remaining percent.
- UI strings and README are Russian; tests assert exact Russian messages.
- Keep GUI capabilities minimal (`server-rpc` only). Desktop talks to the plugin only through `Server.RpcAsync`.
- Options are normalized per half: server in `src/options.ts` (re-exported from `src/service.ts`), TUI in `src/tui/options.ts`, GUI in `gui/format.ts`. Keep affected halves and README in sync.
- `gui/format.ts`, `gui/types.ts` and `gui/usage.ts` intentionally mirror `src/format.ts` / `src/rpc.ts` because the GUI half is loaded standalone. `gui/poller.ts` mirrors `src/limits-poller.ts`; `test/contract.test.ts` guards shared formatting/parsing output and the plugin version sync.
- There is no bundler or emit step; `tsc` is typecheck-only.

## Verification

- `npm run check` runs root + GUI typecheck and all tests (`bun test`).
- Focused test: `bun test test/service.test.ts`, `bun test test/format.test.ts`, `bun test test/gui.test.ts`, or `bun test -t "test name"`.
- Unit tests use mocked fetch/clock; no network or real OpenAI credentials are needed.
- Manual RPC check against the running service: `opencode api post /api/rpc/chatgpt-limits/get --data '{"input":{}}'`.
- Live local plugin setup is a symlink at `~/.config/opencode/plugins/chatgpt-limits`. OpenCode 2.6.7 needs `node_modules/chatgpt-limits-plugin -> ..` (created by `postinstall` / `scripts/link-self.mjs`) or it ignores `./gui-experimental`; verify with `opencode api get /api/plugin` (`"gui": true`) and `opencode api get '/api/plugin/gui?id=chatgpt-limits'`.
- If the shared service was already running before the self-link was created, it can cache the failed GUI package resolution. Restarting the service once (`opencode service restart`) fixes `"gui"` registration; normal edits are picked up with `opencode reload`.
- Offscreen GUI snapshots: `/Applications/OpenCode.app/Contents/MacOS/OpenCode --snap /tmp/out.png --at 2 --size 1400x900 --scene draft --plugin-dir "$(pwd)/gui"`. Without a live server this shows the loading state; copy `gui/` to a temp directory, override `requestSnapshot` with a fixture, and (for the dialog) call `openLimits()` after setup to snapshot data and dialog states. The `session` fixture uses Anthropic, so the pill is hidden unless a temp copy bypasses the `isOpenAIProvider` check in `renderPill`.
- TUI manual check: run `opencode --standalone` in tmux, wait for home screen, capture pane; home panel appears above the built-in footer row. `/gpt-limits` needs two Enters when the slash autocomplete is open (first accepts, second runs).

## GUI details that are easy to break

- Draft card uses `ui.frame` with `direction: "col"` (not `"column"`), `fill: "surface-1"`, `border: "border-weak"`, radius 10 and `onPress: view.Handler(...)`.
- The draft card lists every profile; it is intentionally taller than the Go card. It shows up to two main windows per profile (`view.windows.slice(0, 2)`); the dialog shows everything (all main windows, additional limits, spend control, credits).
- Dialog content is in a `ui.col({ scrollY: true, maxH: 560 })` so many profiles remain accessible.
- Spend-control amounts can be long; keep amount and reset time on separate lines in the GUI dialog to avoid clipping the reset text.
- The TUI home panel registers with `prepend: "home.footer"` because the host's own footer bar is appended to the same slot.
- The limits pill is in `session.header` with `order: 5`, placing it left of the built-in context trigger (`order: 10`). It renders only in an active session when `Composer.Model()?.providerId === "openai"`. Read `Composer.Model()` outside `view.Memo(...)`; the memo only caches the rendered pill on plugin signal/clock versions.
- The pill shows only the **active** OpenAI profile (`activePillProfile(views)`): the first window's remaining percent when it has readable windows. Never fall back to inactive/other profiles; an unsupported active profile (`chatgpt-token-sharing`, API key) or an errored profile without saved windows shows a warning icon and `—`. Hover help (`pillHelpText`) describes only the active profile. Warning icon on a limited/stale active profile or top-level RPC error. The start card and dialog still list every profile.
- The pill intentionally matches the context trigger: 16 pt icon, `13 pt` / weight `440` / line height `20` / tracking `-0.04` tabular text, `h: 28`, `px: 6`, `gap: 8`, `radius: 6`.
- `gui/format.ts` keeps `showTitlebar` as a legacy alias for `showSessionHeader` (default `true`).
