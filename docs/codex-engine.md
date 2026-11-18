# Codex as a coding engine

Researched against **codex-cli 0.164.0** (`/opt/homebrew/bin/codex`, 2026-11-18) from its own `--help`, `codex app-server generate-ts` / `generate-json-schema` (the full protocol), and a no-login probe in an isolated `CODEX_HOME` (`initialize`, `account/read`, `model/list`; `thread/start` only to read the reply shape). No turn was run: a turn needs an OpenAI sign-in, and none was used or read.

Codex is a third engine under the existing Claude Code sessions (see `docs/opencode-engine.md` for the shared design): the runner, cards, approvals, the Computer tab, budgets and boot recovery are unchanged. Plugin `plugins/codex-cli/`, engine id `codex`.

## Protocol chosen: `codex app-server` (JSON-RPC over stdio)

| Option | Verdict |
| --- | --- |
| `codex exec --json` | One-shot. `exec` has `--sandbox` and `--approve-for-me` but no way to answer an approval request, so Boathouse's gate could not decide anything. Not used. |
| `codex proto` | Gone from this CLI (the hidden command list has `app-server` instead). |
| `codex app-server` | Newline-delimited JSON-RPC 2.0 (the `jsonrpc` field is omitted) over stdio. Per-command and per-patch **server requests** that wait for the client's answer. **Used**, one process per session. |

Flow (all in `query.ts`; wire plumbing in `rpc.ts`, spawn in `cli.ts`):

1. Spawn `codex app-server -c analytics.enabled=false -c check_for_update_on_startup=false` in its own process group, cwd = the session folder, env through `childEnv` minus every OpenAI key (`cli.ts codexEnv`).
2. `initialize` + `initialized`; `account/read` (signed in? ChatGPT or API key); `model/list`.
3. `thread/start { cwd, approvalPolicy: "untrusted", sandbox: "workspace-write", model? }` or `thread/resume { threadId }` (the thread id is the session's `sdkSessionId`).
4. Each user message: `turn/start { threadId, input }`, or `turn/steer` while a turn is running.
5. Notifications become the SDK-shaped messages the runner reads: `item/started` (command, file change, MCP call, web search) to `tool_use`, `item/completed` to `tool_result` and agent text, `item/commandExecution/outputDelta` to the session terminal (streaming), `thread/tokenUsage/updated` to the session's tokens, `turn/completed` to `result` (completed, failed with Codex's own message, interrupted).

## Approvals map onto `canUseTool`

Codex sends a **server request** and waits. Every one goes to `options.canUseTool` (the gate: `prompts.ask`, the same policy, Skip permissions, Coding permission list, "edits" mode, taint, force-push floor and approval card as Claude Code). Nothing is answered any other way.

| Codex request | Gate call | Allow / deny answer |
| --- | --- | --- |
| `item/commandExecution/requestApproval` | `Bash` with the exact command (`cd <dir> && ...` when it runs outside the folder) | `accept` / `decline` |
| same, with a network context | `WebFetch` for the host | same |
| `item/fileChange/requestApproval` | one call per file in the announced patch: `Write` (add), `Edit` (update), `Bash rm` (delete); an unannounced patch asks about `grantRoot` or `/` so it never reads as "inside the folder" | `accept` / `decline` (every file must be allowed; the first denial stops the asking) |
| `mcpServer/elicitation/request` (an MCP tool call) | `mcp__<server>__<tool>`, never auto-allowed | `accept` / `decline` |
| `item/permissions/requestApproval` (extra network or filesystem access) | not asked | granted nothing |
| `item/tool/requestUserInput` | not asked | empty answers |
| `execCommandApproval`, `applyPatchApproval` (v1) and any unknown request | not asked | denied / JSON-RPC error |

Boathouse never answers `acceptForSession`, an exec-policy amendment or a network-policy amendment, so Codex never learns an "always" rule. A deny is `decline`: the turn goes on and the model sees the refusal (Codex has no field for our reason text; OpenCode's reply does).

## Sandbox and approval policy

- `approvalPolicy: "untrusted"`: Codex asks before every command except its own short list of known read-only ones (`ls`, `cat`, `rg`, `git status` and the like), and before every patch. **Those read-only commands run without a card**, inside the sandbox. `on-request` would let the model decide when to ask, `never` would ask nothing, so neither is used. Exec-policy rules cannot force a prompt for all commands (a rule needs a first token) and live in `CODEX_HOME`, which is the owner's, so they are not used.
- `sandbox: "workspace-write"`: an approved command still can only write inside the session folder and has no network.
- The policy is set per thread (and again on resume), so it overrides the owner's `~/.codex/config.toml` and a repo's `.codex/config.toml` (Codex only loads a project's config once the owner trusts it).
- **Never** `--dangerously-bypass-approvals-and-sandbox`, `danger-full-access` or `approval_policy = never`. A test pins this (`codex.test.ts`).
- **Skip permissions** behaves exactly as for OpenCode: it is applied by the gate (it waives everything but the floors), not by a Codex flag. Codex keeps asking; Boathouse answers.

## Stop, interrupt and process lifecycle

- Stop in the runner calls `close()`: the gate asks are aborted and the app-server's process group is **SIGKILLed**, plus the process group of every descendant (Codex starts each command in its own group, as OpenCode does), so an approved `sleep 300` dies with Stop. Reuses `killGroup` from the OpenCode plugin (#975/#977).
- `interrupt()` (Stop all, the owner's Esc) aborts the pending asks and sends `turn/interrupt`; the `interrupted` turn is read as the owner's own interrupt.
- A server that exits unexpectedly fails the session with its status; a query that throws tears the server down (the runner does not close a query that threw).
- The pid is stored on the session. Boot recovery calls `isProcess(pid)` (the command line must contain `codex ... app-server`, which guards pid reuse) and then `kill` (SIGKILL to the group).
- Every live server is also killed on `process.on('exit')`.

## Auth

- Codex signs in with its own `codex login` and keeps the login in its own home. Boathouse **never reads or stores it**, never reads `~/.codex`, and passes no OpenAI key to it.
- It cannot reuse the `chatgpt` plugin's sign-in: that is Boathouse's own OAuth client with credentials sealed in Boathouse's data folder; Codex needs its own token in its own `auth.json`. The only bridge would be `account/login/start` with `chatgptAuthTokens`, which would hand Codex another client's token. Not done.
- Sign-in without Terminal: Connections > Apps > Codex has **Sign in with ChatGPT**, which runs `account/login/start { type: "chatgptDeviceCode" }` (no local callback port): the page shows an openai.com link and a one-time code, Codex finishes and stores its own login (`account/login/completed`). Only an `https://*.openai.com` link is ever shown. `codex login` in Terminal plus **Check again** works too.
- A **ChatGPT** sign-in is the owner's subscription, so it runs attended chats only (the session's `source` must be `user`), like Claude plan and OpenCode. Otherwise the session fails with a `ConfigError`: "Codex with a ChatGPT sign-in only runs attended chats; sign in with an API key ... or pick another coding engine for background work." An **API key** sign-in (`codex login --with-api-key`) runs anywhere.

## Model selection

`options.model`, else the Bot's model, is used only when `model/list` offers it (`openai:` and `codex:` prefixes are dropped). A Claude alias or another provider's id falls to Codex's own default, with a line in the session log. Costs are not known to Boathouse (Codex reports tokens only), so `costUsd` stays 0 and the per-session USD budget is not enforced for Codex; tokens are recorded.

## Plugin id

The plugin is **`codex-cli`**, the engine **`codex`**. A plugin called `codex` was cut earlier and `agents/index.ts` migrate strips `cursor`, `codex` and `coding` from every stored Bot plugin list at each boot. Re-using `codex` would have that cleanup delete the new plugin from every Bot (and `cutcursorcodex.test.ts` asserts the stale id stays unknown). A new id needs no migration; the test now also asserts that the new plugin exists and only the stale id is stripped. The folder is `plugins/codex-cli/` (`coreimports.test.ts` finds plugin folders by id).

## Surfaces

- Settings > Models: a Codex status card (installed, version, signed in) after OpenCode's; the "Coding engine" default and the Bot editor's select list Codex.
- Connections > Apps: a **Codex** tile (the standard on/off) opening the Codex page: status and sign-in, defaults (use Codex for new sessions, model, approvals), its sessions (engine `codex`), and the repos and permissions shared with Claude Code (`ReposSettings`, reused as is).

## Not supported

Images and file attachments, Codex sub-agents, the owner's MCP servers beyond per-call gating, `acceptForSession`, steering priority (`next`), a USD budget, the Codex desktop app's daemon, and anything needing a real sign-in was untested (see below).

## Tests

- `plugins/codex-cli/codex.test.ts`: message translation, the approval mapping, deny runs nothing, approve runs, patch gating, Skip permissions, permission list, taint, Stop kills the server and the command, boot recovery, resume, failure and sign-in messages, the attended-only refusal, admit errors, in-app sign-in. All against `fakecodex.mjs`, a scripted stand-in speaking the app-server shapes (no network, no Codex config).
- `e2e/pr/feat-codex-engine.spec.ts`: tile, app page, Models card, Bot editor, session, approval card, streamed output, Computer tab, Stop.
- Live probe (opt in): `BOATHOUSE_LIVE_CODEX=1 npx tsx --test src/plugins/codex-cli/live.test.ts` from `packages/server`. Needs no login: isolated HOME and CODEX_HOME, `initialize`, `account/read` and `model/list` against the real `codex`. It does not start a turn.
