# Cursor as a coding engine

Plugin `plugins/cursor-engine/`, engine id `cursor` (plugin id `cursor-engine`: agents migrate strips a plugin called `cursor`). Same shape as `docs/codex-engine.md`: runner, cards, Computer tab and boot recovery are shared.

## Channel: `@cursor/sdk` 1.4.1, not ACP

T3 Code (`packages/provider-cursor`, `docs/user/cursor.md`) drives Cursor through the official `@cursor/sdk` local-agent runtime and says it does not use Cursor's ACP. Boathouse does the same. The SDK runs in a **worker process** (`worker.mjs`, one per session, own process group) so Stop can SIGKILL it and the shells it started, and so the agent's shell gets a scrubbed env (`childEnv`: no keys, tokens or `BOATHOUSE_*`; `CURSOR_API_KEY` is never passed).

## enforcesAsk: false (verdict)

Evidence, from the SDK's own `.d.ts` (1.4.1) and T3's docs ("The public SDK does not currently expose native agent fork or interactive approval callbacks"):

- No `canUseTool`/permission callback or hook before a shell command or edit. `tool_call` events arrive when the tool is already running.
- The only levers are `local.sandboxOptions.enabled` and `local.autoReview` (Cursor's own classifier), neither interactive.
- `resourceProviderOptions.override{Shell,Write,Delete}Executor` could in principle intercept, but the executor interfaces are unpublished ("typed by shape alone"), we would have to implement shell execution ourselves, and nothing shows every edit tool routes through them. Unverifiable without a real account, so not used.

So Boathouse never claims to gate Cursor. Settings shows an "Agent decides what to ask" chip (`CursorStatus.enforcesAsk`). Mitigations: sandbox on and Auto-review on always; repo-level Cursor settings (`project` source: hooks, MCP) not loaded; attended chats only; and a detect-and-stop **tripwire** (force push, hard reset, edit outside the session folder cancels the run). The tripwire notices after the tool starts; it does not prevent.

## Install and sign-in

- "Not installed" = the SDK cannot be resolved (or no worker beside a bundle). "Not signed in" = `Cursor.auth.status()` says logged-out. Status, models and sign-out go through the SDK in a one-shot worker; Boathouse never reads `~/.cursor`.
- Sign in without a Terminal: the worker calls `Cursor.auth.login({ openBrowser: false })`; only an https `cursor.com` link is shown. The SDK stores its own login.
- Cursor runs on the owner's sign-in (a subscription), so `rec.source !== 'user'` fails before anything starts with `NeedsUnattendedModel` (`needs_unattended_model`).

## Not done / unverified

Packaged app run (staging is in `scripts/package.mjs` via `scripts/cursor-stage.mjs`: worker to `Resources/server/cursor-worker.mjs`, `@cursor/sdk` and `@cursor/sdk-darwin-arm64` into `Resources/server/node_modules`, its Mach-O files signed; `pnpm package` was not run, and the packaged worker needs a real Node 22.13+ on the Mac because the RunAsNode fuse is off), real SDK event shapes beyond the types (tool names and args are mapped defensively), real sandbox/Stop behaviour, images, sub-agents, steering mid-run (messages queue for the next turn), USD budget (tokens only). Tests use `fakesdk.mjs`; no real SDK run.
