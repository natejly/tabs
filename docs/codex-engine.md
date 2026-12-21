# Codex as a coding engine

## Account reuse on 2026-12-21

Tabs asks the local [Codex app server](https://developers.openai.com/codex/app-server/) for the account type and available models. An existing explicit ChatGPT connection takes precedence. With no such connection, an enabled Codex plugin and a ChatGPT-backed CLI account make the models available in Bot chat. An API-key-only CLI session does not qualify. Disconnect in Settings → Models opts that Tabs data directory out of automatic reuse and leaves Codex signed in.

Coding uses the session runner. Bot chat starts a separate ephemeral, read-only thread for each model step. Tabs passes the conversation and its tool definitions, returns a requested tool to its own approval loop and closes the process. This adds startup time, and an early tool request can arrive before token totals. Use another provider for unattended runs and inline completions.

Local smoke check with Codex 0.177.4 found 11 models, received a text reply and returned a test function call to Tabs. The function was not executed. Repeat with `plugins/codex-cli/chat.test.ts` for offline coverage of discovery, disconnect, account types and tool handling.

## Original engine investigation

Researched against **codex-cli 0.164.0** (`/opt/homebrew/bin/codex`, 2026-11-18) from its own `--help`, `codex app-server generate-ts` / `generate-json-schema` (the full protocol), and a no-login probe in an isolated `CODEX_HOME` (`initialize`, `account/read`, `model/list`; `thread/start` only to read the reply shape). No turn was run: a turn needs an OpenAI sign-in, and none was used or read.

Codex is an engine under the existing Claude Code sessions: the runner, cards, approvals, the Computer tab, budgets and boot recovery are unchanged. Plugin `plugins/codex-cli/`, engine id `codex`.

## Protocol chosen: `codex app-server` (JSON-RPC over stdio)

| Option | Verdict |
| --- | --- |
| `codex exec --json` | One-shot. `exec` has `--sandbox` and `--approve-for-me` but no way to answer an approval request, so Boathouse's gate could not decide anything. Not used. |
| `codex proto` | Gone from this CLI (the hidden command list has `app-server` instead). |
| `codex app-server` | Newline-delimited JSON-RPC 2.0 (the `jsonrpc` field is omitted) over stdio. Per-command and per-patch **server requests** that wait for the client's answer. **Used**, one process per session. |

Flow (all in `query.ts`; wire plumbing in `rpc.ts`, spawn in `cli.ts`):

1. Spawn `codex --disable plugins --disable apps --disable hooks app-server -c analytics.enabled=false -c check_for_update_on_startup=false` in its own process group, cwd = the session folder, env through `childEnv` minus every OpenAI key (`cli.ts codexEnv`), `TMPDIR` a private per-session folder. The `--disable` flags are left off when the owner turns on "Use my global Codex setup".
2. `initialize` + `initialized`; `account/read` (signed in? ChatGPT or API key); `model/list`.
3. `thread/start { cwd, approvalPolicy: "untrusted", permissions: "boathouse", developerInstructions, model?, config, experimentalRawEvents: true }` or `thread/resume` / `thread/fork { threadId, ... }` (`config` = the `boathouse` permission profile from `profile.ts` and the MCP switches below; Codex must answer `activePermissionProfile: boathouse` or the session does not start) (the thread id is the session's `sdkSessionId`). The session's handshake sets `experimentalApi: true` for the raw events (see "The sandbox escape"); status and sign-in do not.
4. Each user message: `turn/start { threadId, input, model?, effort? }` (a pending model/effort switch rides it once, see "Sub-agents, usage and model switch"), or `turn/steer` while a turn is running.
5. Notifications become the SDK-shaped messages the runner reads: `item/started` (command, file change, MCP call, web search) to `tool_use`, `item/completed` to `tool_result` and agent text, `item/commandExecution/outputDelta` to the session terminal (streaming), `thread/tokenUsage/updated` to the session's tokens, `turn/completed` to `result` (completed, failed with Codex's own message, interrupted).

## Approvals map onto `canUseTool`

Codex sends a **server request** and waits. Every one goes to `options.canUseTool` (the gate: `prompts.ask`, the same policy, Skip permissions, Coding permission list, "edits" mode, taint, force-push floor and approval card as Claude Code). Nothing is answered any other way.

| Codex request | Gate call | Allow / deny answer |
| --- | --- | --- |
| `item/commandExecution/requestApproval` | `Bash` with the exact command (`cd <dir> && ...` when it runs outside the folder) | `accept` / `decline` |
| same, when it may run outside the sandbox (below) | the same `Bash` call marked `_outsideSandbox`: a floor card of its own | same |
| same, with a network context | `WebFetch` for the host | same |
| `item/fileChange/requestApproval` | one call per file in the announced patch: `Write` (add), `Edit` (update), `Bash rm` (delete); an unannounced patch asks about `grantRoot` or `/` so it never reads as "inside the folder" | `accept` / `decline` (every file must be allowed; the first denial stops the asking) |
| `mcpServer/elicitation/request` (an MCP tool call) | `mcp__<server>__<tool>`, never auto-allowed | `accept` / `decline` |
| `item/permissions/requestApproval` (extra network or filesystem access) | not asked | granted nothing |
| `item/tool/requestUserInput` | a question card (`AskUserQuestion` through the gate); a secret question is never drawn | the owner's answers by question id (empty for a secret one) |
| `execCommandApproval`, `applyPatchApproval` (v1) and any unknown request | not asked | denied / JSON-RPC error |

Boathouse never answers `acceptForSession`, an exec-policy amendment or a network-policy amendment, so Codex never learns an "always" rule. A deny is `decline`: the turn goes on and the model sees the refusal (Codex has no field for our reason text; OpenCode's reply does).

## Sandbox and approval policy

- `approvalPolicy: "untrusted"`: Codex asks before every command except its own short list of known read-only ones (`ls`, `cat`, `rg`, `git status` and the like), and before every patch. **Those read-only commands run without a card**, inside the sandbox. `on-request` would let the model decide when to ask, `never` would ask nothing, so neither is used. Exec-policy rules cannot force a prompt for all commands (a rule needs a first token) and live in `CODEX_HOME`, which is the owner's, so they are not used.
- `permissions: "boathouse"` (a named permission profile, `profile.ts`): reads the whole disk except a deny list (the data root, the owner's secret folders, the coding CLIs' folders, `.env` files), writes only the session folder and its private `$TMPDIR` (`/tmp` is not writable), no network. `sandbox: "workspace-write"` is not used: Codex runs an approved command with no sandbox at all under it, while a profile stays in force. A file patch and a command the model asked to run with `require_escalated` are not covered by the profile; each is its own floor card (next section).
- The policy is set per thread (and again on resume), so it overrides the owner's `~/.codex/config.toml` and a repo's `.codex/config.toml` (Codex only loads a project's config once the owner trusts it).
- **Never** `--dangerously-bypass-approvals-and-sandbox`, `danger-full-access` or `approval_policy = never`. A test pins this (`codex.test.ts`).
- **Skip permissions** is applied by the gate (it waives everything but the floors), not by a Codex flag. Codex keeps asking; Boathouse answers.

## The sandbox escape: an approval can run a command outside the sandbox

Found by the live baseline (`qa-live/BASELINE.md`, bug 2) and verified against Codex 0.164 with the generated protocol schema (`codex app-server generate-json-schema [--experimental]`), direct app-server probes and a red team.

- A model tool call can carry `sandbox_permissions: "require_escalated"` (and optionally a `justification`, which arrives as the request's `reason`). In the stable schema the approval request has no escalation field; the experimental one has a nullable `additionalPermissions`. A reasonless escalation has exactly the shape of a plain request.
- The only decisions are `accept`, `acceptForSession`, an exec-policy amendment, a network-policy amendment, `decline` and `cancel`. **There is no "approve inside the sandbox".** `accept` runs the command as the model asked, outside the file sandbox (probes wrote to `/Users/Shared`, `~` and a scratch path outside the session folder). Network stayed blocked.
- The model's own tool call is visible only in raw Responses items (`rawResponseItem/completed`, opt in with `experimentalApi` plus `thread/start { experimentalRawEvents: true }`; Codex calls it internal). It streams before the approval request. A resumed thread cannot opt in.
- **The check is best effort, not a guarantee.** Codex's default tool is a JavaScript `exec` that can build the escalation key at run time (`[k]: 'require_escalated'` with `k` and the value joined from pieces), or carry options over from an earlier turn with `store`/`load`. Both wrote outside the sandbox from a normal card in testing. Boathouse cannot see either.

So **a normal approval card does not promise the command stays inside the sandbox**, and the cards say nothing about it. Boathouse marks the cases it can detect and makes them a different card and a floor:

| The request | The card |
| --- | --- |
| a `reason`, a non-empty `additionalPermissions`, or a raw model CALL item (never an `_output`) in the same turn naming `sandbox_permissions` (not `use_default`), `require_escalated`, `with_escalated_permissions` or `with_additional_permissions` (escaped spellings such as `\x5f` are decoded) | `Codex: Bash (outside the sandbox)`: one warning line, then the exact command (line 2), the folder, and the model's reason (cleaned: one line, no bidi, 300 chars) or "no reason given" |
| no raw model calls seen for the turn (a resumed thread, or a Codex that dropped the option) | `Codex: Bash (sandbox unconfirmed)`: the same layout, "Sandbox status unknown" |
| anything else | the normal card, with no statement about the sandbox |

The session card shows the first two lines of the detail, so every Codex approval card has the command on line 2, warning cards included. The resume card (after a server restart) shows the command too, with a visible `[command cut: N more characters]` marker when it is cut, and its key leaves the marker out; a marked call never rides an earlier approval and is asked every time.

The marked card is a floor, handled as a force push is: no "Always allow for this session" button, no session allow, no Coding permission list, no repo "edits" mode, no Skip permissions (also not when Skip is turned on while it waits), no Auto, no chat rule, no quick check or model approval. Known limits: matching is per turn, not per call, so after one escalation every later command in that turn is marked; a resumed session marks every command; the match is text based. Stopping an escape completely would need `approvalPolicy: never` (nothing asked) or a Codex that answers "approve in the sandbox". The `granular` approval policy (`sandbox_approval: false` auto-rejects escalations) behaves like `on-request` for in-sandbox commands, so it would stop the per-command asks and break the network-needing worker pushes; it is not used here.

## /tmp, $TMPDIR and the owner's own Codex setup

- **/tmp.** Codex's old `workspace-write` default made `/tmp` and `$TMPDIR` writable. A shared `$TMPDIR` held a tsx compile cache that later code ran from with full rights, so a sandboxed write there was a way out. The `boathouse` profile writes only the session folder and `:tmpdir`, and the app-server starts with `TMPDIR` set to a private per-session folder `<data root>/codex-tmp/<session id>` (0700, removed when the session ends; the sandbox still lets commands write it, so builds and tests run).
- **The owner's plugins, apps, hooks and MCP servers** (Codex loads them from the owner's own config, so a Boathouse session had `unified-computer-use`, which controls native apps and is not a command, patch or MCP elicitation, so no card sees it). By default a session starts `codex --disable plugins --disable apps --disable hooks app-server`, then switches off every MCP server `mcpServerStatus/list` reports with a per-thread `config: { mcp_servers: { <name>: { enabled: false } } }`. A name Codex refuses the override for is dropped and the start retried; if the status call fails the session fails (it never runs with the tools on). Verified live: a session's tool list has no computer-use, `node_repl`, docs or connector tools. The owner's skills (text instructions) still load.
- **Coding setting "Use my global Codex setup"** (`codexGlobalSetup`, default off; owner only, with the rest of `PUT /api/claude-code/config`, classified `owner` in `routeclass.test.ts`) turns the isolation off for new sessions. The /tmp lockdown stays.

## Sub-agents, usage and model switch

Verified against the generated protocol of codex 0.164.0 (`codex app-server generate-ts`): `ThreadItem` has `collabAgentToolCall` (`tool`: `spawnAgent`, `sendInput`, `wait`, `closeAgent`, ...; `receiverThreadIds`; `prompt`; `model`; `agentsStates`) and `subAgentActivity` (`kind`, `agentThreadId`, `agentPath`); a sub-agent is its own thread and `thread/started` carries `parentThreadId`. The raw spellings are not hand-written: that generator is the reference.

- **Sub-agents** (`subagents.ts`). A `spawnAgent` call becomes a Task-shaped `tool_use` named `Agent` (description = first line of the prompt), so the runner's subagent tracking draws the same group card as for Claude. The child thread's items (its own `threadId`) are linked to the spawn call by `receiverThreadIds`, a `subAgentActivity` of kind `started`, or `thread/started` with a known `parentThreadId` (oldest waiting spawn first); until then they are held (200 per thread). Child tool calls carry `parent` and `agent`, and a child's words are `thinking` rows with the same, never the session's answer text. The child's approvals still go to the gate. The other collab tools draw nothing.
- **Usage** (`usage.ts`). Codex reports cumulative totals per thread. The session's `tokens` get the delta of every thread (sub-agents included); the sum of a turn is recorded once, when the turn ends, in `ctx.usage` with `source: "codex"` (`subscription` billing, cost 0, for a ChatGPT sign-in; `api_key` for an API key). A resumed thread's first main-thread total replays its history and is only a baseline. `account/rateLimits/updated` snapshots are kept per session (`limitsOf(id)`); `resetAtOf(id)` gives when an exhausted window resets (epoch ms), for the usage-limit auto-resume.
- **Model and effort switch** (`switch.ts`, `claude-code/modelswitch.ts`). `POST /api/claude-code/sessions/:id/model { model?, effort? }` (owner only) answers `{ applied: "now" | "next-turn", model?, effort? }`. Codex: the choice rides the next `turn/start` once and the thread keeps it; a model `model/list` does not offer is refused (400) and nothing changes; Boathouse's `max` effort is Codex's `xhigh`. Claude over the SDK: `Query.setModel()` and `applyFlagSettings({ effortLevel })`, effective at once; a terminal (pty) session or one that is not running takes it when it next starts. Another engine answers 409 that it cannot switch. The session's model chip is the control.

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
- A **ChatGPT** sign-in is the owner's subscription, so it runs attended chats only (the session's `source` must be `user`), like Claude plan. Otherwise the session fails with a `ConfigError`: "Codex with a ChatGPT sign-in only runs attended chats; sign in with an API key ... or pick another coding engine for background work." An **API key** sign-in (`codex login --with-api-key`) runs anywhere.

## Model selection

`options.model`, else the Bot's model, is used only when `model/list` offers it (`openai:` and `codex:` prefixes are dropped). A Claude alias or another provider's id falls to Codex's own default, with a line in the session log. Costs are not known to Boathouse (Codex reports tokens only), so `costUsd` stays 0 and the per-session USD budget is not enforced for Codex; tokens are recorded.

## Plugin id

The plugin is **`codex-cli`**, the engine **`codex`**. A plugin called `codex` was cut earlier and `agents/index.ts` migrate strips `cursor`, `codex` and `coding` from every stored Bot plugin list at each boot. Re-using `codex` would have that cleanup delete the new plugin from every Bot (and `cutcursorcodex.test.ts` asserts the stale id stays unknown). A new id needs no migration; the test now also asserts that the new plugin exists and only the stale id is stripped. The folder is `plugins/codex-cli/` (`coreimports.test.ts` finds plugin folders by id).

## Surfaces

- Settings > Models: a Codex status card (installed, version, signed in); the "Coding engine" default and the Bot editor's select list Codex.
- Connections > Apps: a **Codex** tile (the standard on/off) opening the Codex page: status and sign-in, defaults (use Codex for new sessions, model, approvals), its sessions (engine `codex`), and the repos and permissions shared with Claude Code (`ReposSettings`, reused as is).

## On another computer

Codex can run on a paired computer (the coding start box's Computer picker, or a Bot's `code start` with a `machine`). `codex app-server` is spawned through that computer's daemon, and speaks the same JSON-RPC over the bridge; the CLI, its sign-in and its HOME are that computer's.

- Needs `codex` on that computer (probed with `command -v`; refused naming the computer if missing). Models: one entry (`default`), the CLI picks.
- The server's `OPENAI_*`, `CODEX_HOME`, PATH and any KEY/TOKEN/SECRET never reach it: the env is scrubbed and the server's own sign-in is not used; the isolated per-session HOME is under that computer's `~/.cache/tabs-codex/<id>` and is removed at the end.
- The same `boathouse` profile and `canUseTool` mapping apply; the deny list is built from that computer's home, not the server's. The ChatGPT-sign-in rule is checked against that computer's real account (`account/read`): a ChatGPT sign-in over there is attended only. Signed out over there reads "that is <computer>'s own sign-in".
- A Bot whose coding engine is Codex spawns `codex` there when the start names no engine, with a `standing` authorization (an owner start is `approval`).
- A server restart stops the remote process and the session reads as idle; Resume starts a new one. Engine accounts, scratch folders and new worktrees stay server-only; the in-app browser MCP is not wired for a remote session.

## Not supported

The owner's MCP servers beyond per-call gating, `acceptForSession`, steering priority (`next`), a USD budget, the Codex desktop app's daemon, and anything needing a real sign-in was untested (see below).

## Tests

- `plugins/codex-cli/codex.test.ts`: message translation, the approval mapping, deny runs nothing, approve runs, the escalation floor card (a reasonless raw escalation, a reason, Skip, the permission list, a standing allow, `always`, a resumed thread, no raw events), patch gating, Skip permissions, permission list, taint, Stop kills the server and the command, boot recovery, resume, failure and sign-in messages, the attended-only refusal, admit errors, in-app sign-in. All against `fakecodex.mjs` (also: `SPAWN` sub-agent script, cumulative token totals, rate-limit snapshots, the total replayed on resume), a scripted stand-in speaking the app-server shapes (no network, no Codex config).
- `plugins/codex-cli/parity.test.ts`: the sub-agent linking, token deltas, reset time and turn config as pure units; `claude-code/modelswitch.test.ts`: the Claude switch through the fake SDK.
- `claude-code/remoteengine.test.ts`: Codex and Cursor on another computer (probe, gates, spawn opts and env, Bot `codingEngine`, attended-only, restart); `e2e/pr/feat-remote-codex-cursor.spec.ts`: the start box asks that computer for its engines.
- `e2e/pr/feat-codex-engine.spec.ts`: tile, app page, Models card, Bot editor, session, approval card, streamed output, Computer tab, Stop.
- Live probe (opt in): `BOATHOUSE_LIVE_CODEX=1 npx tsx --test src/plugins/codex-cli/live.test.ts` from `packages/server`. Needs no login: isolated HOME and CODEX_HOME, `initialize`, `account/read` and `model/list` against the real `codex`. It does not start a turn.
