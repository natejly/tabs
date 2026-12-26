# Cursor SDK as a coding engine (Preview, off by default)

**Preview.** Everything here is built against the SDK's types and code and a scripted fake; no live Cursor session has confirmed the hook order, the hook payloads or the sandbox yet. The settings card says "Preview" until one does.

Plugin `plugins/cursor-engine/`, engine id `cursor`, label "Cursor SDK" (plugin id `cursor-engine`: agents migrate strips a plugin called `cursor`). It sits beside the `cursor-cli` (`cursor-agent` CLI) and `grok-cli` wrappers, which keep their own ids and routes; this engine's routes are `/api/cursor-sdk/*` and its Settings row is `models.cursor-sdk` (Settings > Models > Coding agents). The plugin is **off by default** (the card has a switch) and unverified against a live Cursor sign-in.

## P101 additions (2026-12)

Restored from `faadcdfcc^` with `@cursor/sdk` 1.4.1 and `fakesdk.mjs`, then:

- **Images:** a picture rides the send as `{ text, images: [{ data, mimeType }] }` (`CODE_ENGINE_ATTACH.cursor.images`); a PDF is still refused.
- **Mid-turn steering:** plain Enter while a turn runs calls `Run.steer(text)` through the worker (`op: steer`, not awaited, so Stop still gets through). `complete_delivered` / `queued` echo the message uuid (the queued bubble clears); `revert_to_followup`, an error or a picture starts the next turn with the words. Send now (`priority: now`) cancels the run and sends the words as the next turn. The runner treats `cursor` like `codex` for this (`runner.steer`).
- **Checkpoint rewind:** each finished run id is kept (`rec.cursorRuns`, a rewind point stores the count as `ct`); a rewind sets `rec.cursorKeep` to the run it goes back to and the next start asks the worker to `rewind` before `Agent.resume`: it lists the agent's runs from `createAgentPlatform().store`, takes the starting checkpoint of the run after the kept one and re-saves it as the head (the move T3 Code and cursor-agent make). Rewind to before the first message forgets the conversation as for the other engines.
- **Read-only helpers:** the `task` tool is on; it shows as a sub-agent card (`Agent`), its answer is the helper's own words, and its progress goes to the session terminal. It goes through the hook gate like any tool, and the canary and tripwire still kill a run whose child runs an unasked command or edit. The hint tells the agent helpers must not change anything. Cursor's own curated helper toolsets are not verified here.
- **Sandbox in restricted modes:** `sandboxOptions.enabled` is true in every mode except a bypass (Skip permissions) session; plan mode (`permissionMode` or `ccMode` plan) opens the agent in the SDK's `plan` mode.
- **Reasoning:** SDK `thinking` messages become thinking blocks.
- **Packaging:** `scripts/cursor-stage.mjs` and the `package.mjs` / `electron-builder.config.mjs` staging are back (macOS only; the platform package is darwin-arm64).

Tests: `cursor.test.ts` (scripted SDK), `cursor-stage.test.mjs`. Under the owner's current Skip rule (only vault, send and payment still ask) a Skip Bot starts a session without the start card; the older tests that expected floors for it were changed on purpose. Same shape as `docs/codex-engine.md`: runner, cards, Computer tab and boot recovery are shared.

## Channel: `@cursor/sdk` 1.4.1, not ACP

T3 Code (`packages/provider-cursor`, `docs/user/cursor.md`) drives Cursor through the official `@cursor/sdk` local-agent runtime and does not use Cursor's ACP. Boathouse does the same. The SDK runs in a **worker process** (`worker.mjs`, one per session, own process group), so Stop can SIGKILL it and the shells it started, and the agent's shell gets a scrubbed env. Telemetry: the SDK sends its own analytics (Statsig) and has no opt-out variable; Boathouse cannot turn it off. It stays on 1.4.1; 1.4.2 is only worth taking if its changes are needed.

## Approvals: the hook gate (and why `enforcesAsk` is still false)

The SDK has no callback, but it runs `preToolUse` and `beforeShellExecution` **hooks** (command hooks from `hooks.json`; permission `allow` / `deny` / `ask`; `failClosed: true` blocks the tool when the hook fails; several hooks merge with deny winning, so a repo or team hook cannot re-allow). Boathouse uses them:

1. Per session, `hooks.ts` makes a private HOME (`<data>/cursor/sessions/<id>/home`) whose `~/.cursor/hooks.json` is the SDK's "user" layer, with both hooks pointing at `hook.mjs`, `failClosed: true`. `~/.cursor/sdk` is a symlink (made, never read) to the real sign-in. The owner's real `~/.cursor` hooks, MCP servers and `~/.claude` settings are never loaded; `settingSources` is `['user','team','mdm']` (never `project` or `plugins`).
2. `hook.mjs` asks a private unix socket (0700 directory, random token) held by the engine. Every shell command and file write/delete goes to `options.canUseTool`, the same gate, policy, floors and cards as Claude Code. A hook that cannot reach Boathouse, gets a bad answer or loses the connection **denies** (exit 2). An unknown tool is treated as a write; a write with no path asks about `/`.
3. `tools` is restricted to `shell, read, edit, grep, glob, ls, readLints, updateTodos, readTodos`: no sub-agents (`task`), MCP, `applyAgentDiff`, web fetch or computer use. `local.fs` was considered and rejected: it removes the shell.

`enforcesAsk` stays **false**, because none of the following can be proven from the SDK's types and its minified code, and Boathouse cannot run the real SDK here:

- that the `user` settings source really loads our `hooks.json` (the file layout is read from the SDK's code, never exercised);
- that every mutating path runs `preToolUse`: the shell, the `edit` tool group (Write, StrReplace, ...) and anything the SDK adds later; a tool in the `edit` group that bypasses the generic tool pipeline would be ungated;
- that a sub-process Cursor starts (a shell that runs `git`, an editor, a package script) is covered: the hook gates the command line, not what it does.

Ungated paths, listed plainly: any mutating tool call that does not pass `preToolUse`/`beforeShellExecution` (unknown); every side effect of an approved shell command; the sandbox (`sandboxOptions.enabled` is requested, but 1.4.1 has no `readBoundary` and nothing confirms it started, so it is not claimed to protect anything, including the Boathouse data dir and the parent `.env`: a command that reads them goes through the gate as a shell command).

So, because it is false: every session starts with a card (`mcp__cursor__start_session`, never auto-allowed, every mode) saying Boathouse cannot prove every path is gated; a session with `rec.tainted` is refused at boot; the settings and the engine selects show the "Agent decides what to ask" chip.

### Hardening of the gate itself

- **Startup files:** the SDK runs each hook as `$SHELL -lc '<cmd> <<CURSOR_HOOK_EOF ...'` with the worker's env, so a shell startup file in HOME could answer for the hook. The worker env sets `SHELL=/bin/zsh` and `ZDOTDIR=/var/empty` (zsh reads none of HOME's), drops `BASH_ENV`/`ENV`; HOME's startup files are created empty and read-only.
- **Tamper check:** a fingerprint of the hook config, the startup files, `~/.claude/settings*.json` and `~/.cursor/mcp.json` in the private HOME is taken at boot and re-checked before every send, before every allow, on every tool event and every 300 ms. Any change kills the worker.
- **Policy:** `rec.privateHome` goes into the policy input, so `~` and `$HOME` resolve to the private HOME and a command or edit that names it is owner data (a floor even under Skip). The secrets-folder list (`.cursor/`, `.codex/`) belongs to #1059.
- **Server proof:** the hook and the engine prove they hold the token with HMACs over fresh nonces (the token is never sent), and the hook checks the socket's type, owner and inode against what the engine made. A look-alike server cannot make a hook allow.
- **Start card under Skip:** `mcp__cursor__start_session` carries `_sensitive: 'takeover'`, a Skip floor, so it is asked even for a Bot on Skip permissions.

## Backups (detect and stop)

- **Canary:** a `tool_call` for a shell command or edit with no ALLOWED hook ask (matched by the hook's `tool_use_id`; each ask covers one event; a denied or forged ask counts for nothing) kills the worker group. The SDK may announce a tool just before its hook runs, so it waits up to 2 s for the ask first; an ask the owner refused clears the wait.
- **Tripwire:** every `tool_call` event (running and completed, with whatever args it has) runs the full Claude Code danger check (`dangerHit`: force push, hard reset, delete outside the folder) and an edit-outside-the-folder check. A trip kills the worker's process group immediately (no polite cancel) and the session ends with "may already have run": the event arrives once a tool is under way.

## Install and sign-in

- "Not installed" = the SDK cannot be resolved from the worker's own folder, no worker beside the bundle, or no Node 22.13+ (the packaged app's RunAsNode fuse is off, so a real Node is looked up like other CLIs). "Not signed in" = `Cursor.auth.status()` says logged-out. Status, models and sign-out go through the SDK in a one-shot worker; Boathouse never reads `~/.cursor`.
- Sign in without a Terminal: `Cursor.auth.login({ openBrowser: false })`; only an https `cursor.com` link is shown. The SDK stores its own login.
- Cursor runs on the owner's sign-in (a subscription): `rec.source !== 'user'` fails before anything starts with `NeedsUnattendedModel` (`needs_unattended_model`). Per-turn checks (a routine's `code message` to an owner-started session) wait on the shared guard and `CodeEngine.attendedOnly` from #1046; a `test.todo` marks the test to add then.

## Worker hygiene

- Env: `childEnv` plus a drop list (SSH agent, `NODE_OPTIONS`, `CURSOR_*` including the backend/website overrides, `GIT_ASKPASS`/`GIT_SSH*`, `OP_*`, `AWS_*`/Azure/GCP/kube/docker/vault, loader variables). `CURSOR_API_KEY` is never passed.
- The worker kills its own process group and every descendant group when stdin closes (so a SIGKILLed server leaves no shell). Boot recovery kills the group by pid; `isProcess` matches the exact command line `<node> <worker> session <id> [sdk]` (source or packaged `cursor-worker.mjs`).
- Worker output is line-capped (8 MB); a longer line kills the worker. Only new bytes are scanned for a newline.
- Assistant text is accumulated per run and flushed whole before a tool call and at the result.

## Packaging

`scripts/cursor-stage.mjs` lists what the packaged app needs; `scripts/package.mjs` stages the worker (`Resources/server/cursor-worker.mjs`), the hook (`cursor-hook.mjs`), `@cursor/sdk` and `@cursor/sdk-darwin-arm64` into `Resources/server/node_modules`; the SDK's Mach-O files are in the signing list. `pnpm package` was not run.

## Not done / unverified against real Cursor

Everything about the real SDK (hook loading, tool names and args in hook payloads and events, sandbox, Stop, resume store layout under the private HOME, whether `~/.cursor/sdk` as a symlink is accepted), the packaged app, images, sub-agents, mid-run steering (messages queue for the next turn), a USD budget (tokens only). Tests use `fakesdk.mjs`, whose hook runner mimics the documented behaviour; `evil/bigline.mjs` is the oversize-line fixture.

## Tabs' own tools (browser, delegate, send a file): off

Claude Code, Codex and ACP sessions get the session tool host (`claude-code/browsermcp.ts`, `CodeEngine.hostTools`). This engine does not, and so gets none of those tools. Read from `@cursor/sdk` 1.4.1's types and code, never from a live session.

What would work: `mcpServers` (or `local.customTools`) can carry one server for one agent. The repo's and plugins' servers stay unloaded (`settingSources` has neither), the "user" `mcp.json` is the private HOME's (removed at start and watched), and the SDK's loader reads no MCP file for `team` or `mdm`. The host's handler would gate each call itself, and Stop closes the host.

Why it stays off:

1. **The browser brings web pages into a session whose shell Tabs cannot make ask.** A page read marks the session tainted, and this engine refuses a tainted session (`TAINTED`) because the hook gate is unproven. Offering the browser would taint it mid-run, then refuse its next start.
2. **The hook cannot tell our calls from another server's.** Any MCP server needs `mcp` in `tools`, which switches on the whole MCP family. The SDK runs `preToolUse` for such a call with `tool_name: "MCP:<tool>"` and no server name. `hookCalls` treats that as an unknown write (a second card, to edit `/`), and letting it through by name would let through a tool of the same name from any server.

To turn it on: a live session first has to show the hook gate holds (the list above), and that a hook payload names the server. Then add `'mcp'` to the worker's tools, pass the host from `query.ts` and set `hostTools`.
