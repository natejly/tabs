# Claude Code: Boathouse runs Nate's coding sessions

> Later change: all spending limits were removed (daily, per Bot, per provider and feature, crew cost and coding session budgets). What this page says about them is history.

Status: design, 2026-10-21. Builds on the plugin hooks (`plugins/types.ts`), the approval gate (`approvals.ts`), the widgets registry, the notify plugin, the meetings plugin as the house pattern for a long-running job with a chat card, and the iOS spec (`2026-10-21-ios-app-design.md`) for what the phone can show.

Size: large, about 28 files and 3.5-4k lines including tests (server ~1.4k, protocol ~80, renderer ~1.3k, tests ~900). Three sonnet-sized tasks plus a review pass: (1) protocol types + server plugin (runner, permissions, low-memory check, tools, routes), (2) server git + QA-and-merge queue, (3) desktop renderer (card, panel, session page, pill, command, Apps view). Hard parts: the SDK's streaming-input contract (steering a live turn) and keeping the merge worker honest about git state.

## Why

Nate runs several Claude Code sessions a day from terminals. Boathouse already has the pieces a coding session needs around it: a chat that reaches the phone, an approval gate with audit, ntfy, cost accounting, and a Bot that can act on his behalf. Running the sessions through the Claude Agent SDK lets Boathouse show what each session is doing, answer its permission prompts from the chat or the phone, keep the Mac from being overcommitted, and take finished work through QA and a merge without Nate babysitting a terminal.

## Goals

- **A `claude-code` plugin** (`packages/server/src/plugins/claude-code/`), toggleable like meetings and voice: `defaultEnabled: true`, off in Settings turns everything off, per-Bot toggle in Apps.
- **Sessions through `@anthropic-ai/claude-agent-sdk`** (TypeScript): start in a chosen repo or worktree (or a new worktree off the repo's base branch), stream events, interrupt, steer, stop, and resume by session id, including a session id from a terminal run.
- **Permissions go through Boathouse's approval flow.** Every SDK permission prompt becomes an approval card in the owning Bot's chat, an inbox item, and an ntfy ping. `bypassPermissions` is never used; the code refuses it.
- **Cost** per session (USD, turns, tokens by model) shown live and recorded in Usage.
- **Low-memory confirmation:** below 20% free memory a start (or resume) is not performed until the owner confirms in a dialog that shows the percentage. It never blocks silently and never auto-starts. There is no cap on concurrent sessions.
- **QA-and-merge queue:** one job at a time. Run the repo's QA command on the session's branch, merge it into the target checkout, and push only on a click. Never `--force`, never `reset --hard`.
- **Bot tools** to start, check, steer, stop and queue a merge, so chat and the phone drive sessions.
- **Desktop:** a Coding card inline in chat, a Claude Code panel (active / queued / finished), a session page (live activity with compact tool folds, per-file diffs, test results, steer box), approval cards and notifications, a merge-queue view with a Push button, a subtle rail pill (no new nav icon) opened from the Apps card or `/code`.
- **iOS parity** within what the iOS spec renders: card fallback text, approval cards, inbox items, ntfy pings, and the chat tools.

## Non-goals

- Replacing the terminal. Nate's own `claude` runs are untouched; Boathouse only starts sessions it is asked to start, and can adopt one by session id.
- A second permission policy. The SDK's own rules in `~/.claude/settings.json` and the repo's `.claude/settings.json` still apply first (they decide what prompts at all); Boathouse decides only what the SDK would have asked a human.
- Editing files from the UI, a code editor, or a terminal pane.
- Multi-repo sessions, remote machines, Docker boxes. Sessions run on the Mac in the repo path.
- Automatic merging or pushing. Push is always a click (or an inbox action), and nothing merges without passing QA.
- Rebase, squash, cherry-pick, branch deletion, worktree removal. Worktrees are created, never deleted, by the plugin.
- A native panel on the phone (v2 of the iOS app). The phone reads cards and drives sessions through chat.

## Anti-goals

- `permissionMode: 'bypassPermissions'`, `allowDangerouslySkipPermissions`, or any path where a permission request resolves without `decide()` in `approvals.ts`.
- A force push, `reset --hard`, `clean`, `branch -D`, or any history rewrite from the plugin, under any setting. The git wrapper has an allowlist and tests pin it.
- Two merge jobs running at once, or a merge left half done (a `MERGE_HEAD` in the target after the worker stops).
- A session spawning while memory is below 20% free without an explicit owner confirmation, from the panel, the Bot tool or the card.
- Secrets in the event log, the card or the audit: API keys, OAuth tokens, `.env` contents. Tool inputs and outputs stored by the plugin are capped and pass through the vault scrubber when it exists.
- The SDK subprocess inheriting Boathouse's `ANTHROPIC_API_KEY` by accident: auth is an explicit setting.

## Constraints

- One new server dependency: `@anthropic-ai/claude-agent-sdk` (0.3.307 at the time of writing; the type declarations at `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts` are the contract, verify every field named below against them). It bundles the CLI as a platform package (`claude-agent-sdk-darwin-arm64`, about 274 MB unpacked); Node 20 is fine. Docs: https://code.claude.com/docs/en/agent-sdk/typescript.md, `.../permissions.md`, `.../sessions.md`, `.../cost-tracking.md`, `.../streaming-vs-single-mode.md`.
- Core files stay generic. No `claude-code` strings in `http.ts`, `loop.ts`, `approvals.ts`, `snapshot.ts`, `prompt.ts`. Everything goes through manifest hooks already in `plugins/types.ts`. The one shared change is the protocol: new types and the `'code'` panel item type for the renderer.
- Surfaces are the existing nine (`Surface` in protocol). No plugin-defined surface.
- Tests: `node:test` via `tsx`, no network, no real SDK process. The SDK is a module-level seam (`env.query`) so tests script it.
- Never port 4000 or `~/.boathouse` in tests.
- Git in tests runs against temp repos created by the test (git is on the Mac; tests `skip` if `git --version` fails).

## Design

### Server: `plugins/claude-code/`

Files: `index.ts` (manifest), `store.ts` (records, card sync, config), `runner.ts` (SDK sessions), `perms.ts` (permission routing), `memory.ts` (the low-memory probe), `git.ts` (allowlisted git), `merge.ts` (QA-and-merge worker), `tools.ts`, `routes.ts`, tests beside them.

**Manifest.** `id: 'claude-code'`, `name: 'Claude Code'`, `icon: 'code'` (builder picks an existing icon), `defaultEnabled: true`, `suggestable: false`, `hot: ['claude_code_status']`, `outbound: []`, `collections: ['claude_code_sessions', 'claude_code_merges', 'claude_code_config']`, `schema: ['CREATE TABLE IF NOT EXISTS claude_code_events(session_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(session_id, seq))']`. `status(ctx)`: `ready` when at least one repo is configured, else `needs_connection` with hint "Add a repo in the Claude Code panel". `widgets: { 'claude-code.session': {...} }`. `migrate` = crash recovery. `start` = the queue tick and idle closer, returns the stop function. `onAgentDelete` stops and deletes that Bot's sessions (worktrees stay). `inbox.act` handles the merge Push action. `guide` text for Bots: "Sessions run on the owner's Mac in a repo they chose. Start one for a task with a clear brief; check status before steering; queue a merge only when the session says it is done and tests pass. Never claim a merge or push happened unless claude_code_status says so."

**Config** (`claude_code_config`, single doc `main`):

```
CodeConfig = {
  repos: CodeRepo[]            // CodeRepo = { id, path, label, base: string /* 'origin/build' */, mergeInto?: string /* path of the checkout whose branch receives merges */, qa?: string /* shell command; default detected */ }
  // no concurrent-session cap and no memory floor (owner decision, 2026-10-21)
  // free-memory check is a fixed 20% confirm threshold, not a setting
  maxBudgetUsd: number         // per session, default 10; passed to the SDK as maxBudgetUsd
  idleCloseMin: number         // default 30: an idle live session is closed (process exits; resumable)
  auth: 'apiKey' | 'cli'       // default 'cli': the owner's Claude CLI login, no key passed (see Decided below)
  model?: string               // default: the SDK default
  defaultAgentId?: string      // Bot whose chat gets cards for sessions started from the panel; default main
}
```

**Session record** (`claude_code_sessions`, public shape `CodeSession` in protocol):

```
CodeSession = {
  id, agentId, repoId, cwd, branch?, title, prompt, model?, source: Initiator,
  sdkSessionId?: string,         // from the SDK init message; what resume uses
  state: 'queued' | 'running' | 'waiting' | 'idle' | 'stopped' | 'failed',
  live: boolean,                 // a subprocess is attached (false after stop, idle close, crash or restart)
  step?: string,                 // "Editing src/foo.ts", "Running pnpm test", "Thinking"
  files: string[],               // paths the session edited or wrote (from Edit/Write/MultiEdit/NotebookEdit inputs, relative to cwd, capped at 200)
  costUsd: number, turns: number, tokens: { input, output, cacheRead, cacheWrite },
  lastText?: string,             // the last assistant text, capped at 2 KB
  waiting?: { approvalId: string; title: string },
  error?: string, createdAt, startedAt?, endedAt?,
  merge?: { jobId: string; state: CodeMergeJob['state'] }
}
```

Private bookkeeping stays on the stored record (`cardId`, `stderrTail`), stripped by `pub()` like meetings.

**Events** (`claude_code_events`, one row per compact event, `seq` per session, `GET .../events?after=`): `{ seq, at, kind: 'text' | 'tool_use' | 'tool_result' | 'result' | 'status' | 'note', ... }`. `tool_use` is `{ id, name, input }` with input capped at 2 KB; `tool_result` is `{ toolUseId, tail, isError }` with a 2 KB tail; `text` is the final assistant text of a message (not partial deltas); `result` is `{ costUsd, turns, durationMs, subtype }`; `status` is a state change; `note` is a Boathouse line ("Waiting for approval: Bash", "Waiting for the owner"). Rows are trimmed to the newest 5000 per session. Events are what the session page renders; the SDK's own transcript under `~/.claude/projects` stays the source for resume. Everything stored passes through `ctx.vault?.scrubAll` when present.

**Runner** (`runner.ts`). One in-memory `Live` per attached session: `{ query, input: PushQueue<SDKUserMessage>, abort: AbortController }`.

- `startSession(ctx, s)` spawns directly. `create` and `resume` first run `admit`: the plugin must be on (else 404), and if `mem.level() < 20` and the request has no `confirm: true`, they start nothing and return `{ needsConfirmation: true, freeMemoryPct }` (the route answers 200 with that body; the desktop shows a dialog and resends with `confirm: true`). The tick (`start` hook, every 15 s) only closes idle sessions, and stops every live session when the plugin is off.
- Spawn: `env.query({ prompt: input, options })` with `options = { cwd, resume?, model?, permissionMode: 'default', canUseTool, includePartialMessages: false, maxBudgetUsd, abortController, stderr: keep a 4 KB tail, settingSources: ['user', 'project', 'local'], env }`. The SDK's `env` replaces `process.env`, so it is `{ ...process.env }` with the Anthropic key variables (`ANTHROPIC_API_KEY`, `CLAUDE_KEY`) removed under `auth: 'cli'` (the CLI then uses its own login) or `ANTHROPIC_API_KEY` set from `resolveKey(ctx, 'anthropic')` under `auth: 'apiKey'` (the plugin is `needs_connection` with "Add an Anthropic key" when there is none). Never set `allowedTools`: a bare entry there auto-approves and skips `canUseTool` (the SDK warns `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`). The runner asserts, in code, that `options.permissionMode !== 'bypassPermissions'`, that `allowDangerouslySkipPermissions` is absent and that `allowedTools` is absent; a test reads the options the fake received. `cwd` must exist (checked before spawning).
- Streaming input: `prompt` is an `AsyncIterable<SDKUserMessage>` backed by a push queue that blocks on `await` so the process stays open for steering (`interrupt`, `setPermissionMode` and follow-ups only work in streaming mode). The first item is the owner's prompt. Steer pushes `{ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }`; `SDKUserMessage` carries `priority?: 'now' | 'next' | 'later'`, so Steer sends `priority: 'now'` and the "Queue for after" variant `'next'` (the builder confirms the semantics in the installed `sdk.d.ts` comments; if a mid-turn message is not delivered until the turn ends, Steer calls `interrupt()` first and says so in a `note`). Stop ends the queue, aborts, and calls `query.close()`.
- Message loop, per `SDKMessage`:
  - `system/init`: store `sdkSessionId`, `model`, state `running`, `startedAt`.
  - `assistant`: for each content block, `text` → event `text`, `lastText`; `tool_use` → event `tool_use`, `step` from a small label map (Bash → "Running <first 60 chars>", Edit/Write → "Editing <path>", Read → "Reading <path>", Grep/Glob → "Searching", Agent/Task → "Delegating", default → the tool name), and `files` gains `file_path` for the edit tools.
  - `user` with `tool_result` blocks → event `tool_result`; `tool_use_result` (the SDK's structured tool output, e.g. Edit's `filePath` and `structuredPatch`) is the preferred source for `files` when present.
  - `tool_progress` → `step` gets " · 12s".
  - `result`: event `result`. `total_cost_usd` and `modelUsage` are cumulative for the session (the docs say a resumed call includes earlier spend, Claude Code 2.1.277+), so `costUsd = result.total_cost_usd` and `tokens` come from `result.usage`; `ctx.usage.record({ agentId, source: 'claude-code', model, tokens: delta })` records, per model, the `modelUsage` delta since the previous result (clamped at zero) so Usage shows it once. State → `idle`. `subtype !== 'success'` (`error_max_turns`, `error_max_budget_usd`, `error_during_execution`, ...) → `error` from `errors` or the subtype ("Budget of $10 reached"), state stays `idle` (the session is still open) with a `note`.
  - Generator end or thrown error → `live: false`; `failed` with the error (plus the stderr tail) when the session was not stopped by the owner; `stopped` otherwise.
- `steer(id, text)`, `interrupt(id)` (`query.interrupt()`, state `idle`), `stop(id)` (abort + end input + `close()`, state `stopped`, `live: false`), `resume(id, prompt?)` (a new `query` with `resume: sdkSessionId` in the same `cwd`; if `prompt` is empty, the first pushed message is "Continue."). Resuming a session the plugin never ran: `POST /sessions` with `resume: '<uuid>'` and a `cwd` creates the record and resumes it (the transcript must exist under `~/.claude/projects` on this Mac).
- Idle closer: every tick, a `live` session in `idle` for longer than `idleCloseMin` is aborted and marked `live: false` with a `note` ("Closed after 30 min idle; Resume continues it").
- Card sync after every change, throttled to one `tx.update` per 500 ms per session (the final state always flushes).
- `migrate` (boot): every record with `live: true` becomes `live: false`, state `idle` if it was `running | waiting | idle`, with a `note` "Server restarted; Resume continues it". Any `claude_code_merges` job in `running` becomes `failed` ("server restarted") and, if the target has a `MERGE_HEAD`, the worker runs `merge --abort` there first.

**Permissions** (`perms.ts`). `canUseTool(toolName, input, { signal, suggestions, title, displayName, decisionReason })` maps the SDK tool to a surface: `Bash` → `host_shell`; `Edit | Write | MultiEdit | NotebookEdit` → `host_write`; `Read | Glob | Grep | LS` → `host_read`; `WebFetch | WebSearch` → `outbound`; `Agent | Task` → `subagent`; anything else (MCP tools) → `host_shell`. Then:

```ts
const g = await ctx.approvals.gate({
  t: targetFor(ctx, s), surface, toolName: `claude_code.${toolName}`, toolUseId: uid(), toolEntryId: uid(), // no tool entry: the approval card is the card
  input, summary: title ?? `${displayName ?? toolName}`, detail: detailOf(toolName, input), title: `Claude Code: ${displayName ?? toolName}`,
  signal, source: s.source, onAsk: (approvalId) => onAsk(ctx, s, approvalId, summary),
})
```

`targetFor` is `{ agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }` for the owning Bot, so the card lands in that chat. `detailOf` is the command for Bash, the path plus a short old/new excerpt for edits, the URL for web tools, the JSON (capped 4 KB) otherwise. The owner's per-Bot surface mode applies as it does for any tool: always-allow passes without a card, auto-review asks the reviewer, needs-approval asks the owner. `onAsk` sets state `waiting`, syncs the card, and pings ntfy (below). The result maps to `{ behavior: 'allow', updatedInput: g.input ?? input, updatedPermissions: owner chose Always ? suggestions : undefined }` or `{ behavior: 'deny', message: 'The owner declined: <reason>' }` (a `skipped` card, because the owner replied in chat, denies with "The owner replied in chat instead; ask again if it still matters"). The SDK itself never times a permission out (a pending `canUseTool` blocks the tool forever), so the gate's rules are the timeout: an owner-started session waits as long as the owner takes, an unattended one (a routine or a Bot's own initiative) expires after the gate's unattended TTL and denies. After the decision, state returns to `running` and the `note` event records the outcome. Audit is the gate's own `approval_requested` / `approval_decided`.

Known ceiling: `approvals.steer()` skips every pending card of a Bot when the owner replies in that Bot's chat, so chatting with the owning Bot while a session waits denies the tool. Starting sessions from a dedicated Bot avoids it; documented in the panel's help line.

**Notifications.** `onAsk` calls `ntfyNotifier.push(ctx, agentId, { title: 'Claude Code needs approval', message: <summary, 100 chars>, urgent: true, click: 'boathouse://inbox/approval:<approvalId>' })` through the notify plugin's exported sender, same as routines. The gate already publishes the inbox item. The merge worker pushes "QA passed, ready to push" and "QA failed" the same way (not urgent). The notify plugin's rate limit (20/h per Bot, approvals exempt there but not here) is accepted.

**Low-memory check** (`memory.ts`). `memoryLevel(): number` is the percent of memory the OS considers available: on macOS `sysctl -n kern.memorystatus_level` (the number macOS's own memory-pressure logic uses; 32 on this Mac right now), elsewhere `os.freemem() / os.totalmem() * 100`. Cached for 10 s. `ponytail: one probe, one threshold; a pressure-event subscription if the 15 s tick is too slow`. Below 20% the start dialog reads "Only 12% of this Mac's memory is free. Start anyway?".

**Git** (`git.ts`). `git(cwd, args, { timeout = 60_000 })` runs `execFile('git', args, { cwd, timeout, maxBuffer: 8 MB })`. Allowed first arguments: `status, diff, log, rev-parse, merge-base, show, branch (list only), worktree (add, list), fetch, merge, push, ls-files, check-ref-format`. Any argument matching `/^(-f|--force|--force-with-lease|--hard|--delete|-D|--mirror|--prune)$|^\+/` or a first argument of `reset | clean | rebase | checkout | push --force` throws `GitRefused` before spawning. `merge --abort` is allowed. A test enumerates the refused forms.

Helpers: `worktrees(repo)` (`git worktree list --porcelain` → `{ path, branch, head }[]`), `addWorktree(repo, name, base)` (`git fetch` the base's remote if it has one, then `git worktree add -b <name> <repo>/.claude/worktrees/<name> <base>`; name must match `/^[\w.-]{1,64}$/`), `isClean(cwd)`, `branchOf(cwd)`, `diffFiles(cwd, base)` for the diff view: `git diff --name-status <merge-base(base, HEAD)>` plus `git status --porcelain` for untracked; per-file patch from `git diff <merge-base> -- <path>` or `git diff --no-index /dev/null <path>` for untracked, 200 KB cap per file, `binary: true` when git says so.

**QA-and-merge queue** (`merge.ts`). `CodeMergeJob` (`claude_code_merges`):

```
{ id, sessionId, repoId, branch, cwd, mode: 'qa' | 'merge', state: 'queued' | 'running' | 'passed' | 'failed' | 'conflict' | 'merged' | 'pushed',
  qaCommand?, qaExit?, qaTail?: string /* last 20 KB */, error?, createdAt, startedAt?, endedAt?, mergedInto?, pushedAt? }
```

One worker, a module-level promise chain, so jobs run strictly one at a time in creation order. A job's steps:

1. `isClean(cwd)` must be true, else `failed`: "Uncommitted changes on <branch>; steer the session to commit first".
2. QA: `repo.qa`, else detected from `package.json` scripts (`pnpm typecheck && pnpm test` when both exist, one of them when one exists), else `failed`: "No QA command for this repo". Runs with `sh -c`, 20 min timeout, `cwd`, output tail 20 KB kept, `PORT`/`BOATHOUSE_DATA_ROOT` not set by the worker (the repo's own tests pick theirs). Non-zero exit → `failed`. `mode: 'qa'` ends here with `passed`.
3. Merge: `repo.mergeInto` required (else `failed`: "Set a merge target for this repo"). The target must be clean and on a branch (`rev-parse --abbrev-ref HEAD` not `HEAD`). `git -C <target> merge --no-ff --no-edit <branch>`. Conflict → `git merge --abort`, state `conflict` with the conflicting paths from `git diff --name-only --diff-filter=U` captured before the abort. Success → `merged`, `mergedInto` = the target's branch; an inbox item (`kind: 'result'`, actionable, action `push`) and an ntfy ping.
4. Push: only `POST /merges/:id/push` or the inbox action. `git -C <target> push` with no other arguments. `pushed` on success, else `error` with the tail of stderr and the state stays `merged`.

Each state change audits `code_merge` with `{ jobId, sessionId, state }` and syncs the session card's `merge` field. `DELETE /merges/:id` only for `queued`.

**Tools** (`tools.ts`), all scoped to sessions the calling Bot owns (`agentId`), like meetings:

- `claude_code_start { repo, prompt, title?, worktree?, branch?, model?, resume? }` (`write: true`): `repo` is a configured repo id or label; `worktree` is `'new'` (default when the repo has a `base`: a new worktree named from `branch` or a slug of the title), `'none'` (run in the repo path), or an existing worktree path from the repo's list. Returns the session id, cwd and branch. Posts the card into the Bot's current chat.
- `claude_code_status { id? }`: without `id`, every session of this Bot as `id · title · state · $cost · step`; with `id`, the record plus `lastText`, `files`, the merge state, and the last 20 events as one-liners.
- `claude_code_steer { id, text }` (`write: true`).
- `claude_code_stop { id }`.
- `claude_code_merge { id, mode? }` (`write: true`): queues QA (`mode: 'qa'`) or QA-and-merge (default).

Policy is the normal `writes` surface for the `write: true` tools; no tool bypasses anything. Tool results from the session are the owner's own agent's output, not untrusted.

**Widget `claude-code.session`.** `data: CodeCardData = { sessionId, title, repo: label, branch?, state, live, step?, files: string[] /* first 30 */, filesCount, costUsd, turns, startedAt, endedAt?, waiting?: { approvalId, title }, merge?: { jobId, state } }`. `fallback` (what the phone shows): `Coding "<title>" · <state> · <step> · <n> files · $<cost>`, under 600 chars. Widget state `active` while queued or live, `done` when stopped or closed idle, `failed` when failed. Actions, all through the manifest so policy and audit apply: `stop` (`run` → `stop`), `steer` (`input: { text: { type: 'string', max: 4000 } }`, `run` → `steer`), `merge` (`run` → enqueue, `confirm: true`), `resume` (`run` → resume). Open is client-side.

**Routes** (`routes.ts`, owner auth):

- `GET /api/claude-code/summary` → `{ active, queued, waiting, memoryPct, mergeRunning, mergeReady }` for the pill and the Apps card.
- `GET | PUT /api/claude-code/config` (zod-validated; repo paths must exist and be git work trees; `mergeInto` must be a work tree of the same repo).
- `GET /api/claude-code/repos/:id/worktrees` → the worktree list for the picker.
- `GET /api/claude-code/sessions?all=1`, `POST /api/claude-code/sessions { repoId, worktree: 'new' | 'none' | <path>, branch?, prompt, title?, agentId?, model?, resume? }`, `GET /sessions/:id`, `POST /sessions/:id/steer { text }`, `POST /sessions/:id/interrupt`, `POST /sessions/:id/stop`, `POST /sessions/:id/resume { prompt? }`, `DELETE /sessions/:id` (not live), `GET /sessions/:id/events?after=&limit=` (default 200, max 1000), `GET /sessions/:id/diff` → `{ files: { path, status: 'A' | 'M' | 'D' | '?', binary?, patch? }[] }`.
- `GET /api/claude-code/merges`, `POST /api/claude-code/merges { sessionId, mode }`, `POST /merges/:id/push`, `DELETE /merges/:id`.

No new SSE channel. The card updates ride the `entry` channel; the panel and session page poll (`ponytail: polling every 1.5 s while a code panel is open, 5 s for the pill; a generic plugin SSE channel if the latency shows`).

### Protocol (`packages/protocol/src/index.ts`)

`CodeRepo`, `CodeConfig`, `CodeSession`, `CodeSessionState`, `CodeEvent`, `CodeMergeJob`, `CodeCardData`, `CodeDiffFile`, `CodeSummary`. `PanelItem.type` gains `'code'` on the renderer side (`lib/panel.ts`).

### Desktop renderer

Files: `lib/code/{api.ts (or a block in api.ts), store.ts, events.ts, command.ts}`, `widgets/claude-code/index.tsx`, `components/code/{CodePanel.tsx, NewSessionDialog.tsx, SessionList.tsx, MergeQueue.tsx, ReposSettings.tsx, CodeSessionPage.tsx, ActivityStream.tsx, DiffView.tsx, CodePill.tsx, CodeAppView.tsx}`, and small edits: `lib/panel.ts` (`'code'`), `components/Viewer.tsx` (branch), `components/Sidebar.tsx` (pill beside `MeetingPill`), `lib/commands.ts` + `components/Composer.tsx` (`/code`), `components/apps/views.ts` (`'claude-code': CodeAppView`).

- **Coding card** (`widgets/claude-code`): kit `Card / Row / Chip / Meta / Actions` like the meeting card. Title, repo · branch, a state chip (Queued, Running, Waiting for you, Idle, Stopped, Failed), the current step, files touched (first 5 plus "+n"), cost and turns, a merge chip when queued or merged. Buttons: Steer (opens a one-line input in the card; posts the `steer` action), Stop (action), Open (`openBeside({ type: 'code', id: sessionId, title })`). Waiting state shows "Answer the card above or in Inbox".
- **Panel** (`CodePanel`, panel item `{ type: 'code', id: 'home' }`): tabs Sessions, Merge queue, Repos. Sessions: Active, Queued, Finished groups; each row is title, repo/branch, state chip, step, cost, buttons Open / Stop. "New session" opens `NewSessionDialog`: repo (select), where (select: new worktree, repo checkout, or any existing worktree from the list), branch name (only for new worktree, prefilled from the title), Bot (select, default from config), model (select from the existing `ModelSelect` list, "SDK default" first), prompt (textarea). Merge queue: jobs with mode, state chip, QA exit, a collapsible output drawer, conflict paths, Push button on `merged`, Remove on `queued`. Repos: list with Add (path text field with a "Pick folder" button if the desktop exposes a folder picker IPC, otherwise text), base, merge target (select from the repo's worktrees), QA command, and the global fields (max concurrent, memory floor, per-session budget, auth, default Bot).
- **Session page** (`CodeSessionPage`, panel item `{ type: 'code', id: <sessionId> }`): header with title, repo/branch, state chip, cost, and Steer / Interrupt / Stop / Resume / Queue merge buttons by state. Tabs: Activity, Changes, Tests. Activity maps events to `Entry`-shaped items (`events.ts`: `tool_use` + its `tool_result` → one `tool_call` body with `status`, `output`, `startedAt/endedAt`; `text` → `assistant_text`; `note` → `notice`) and renders them through `groupEntries` + `ToolGroup` / `ToolCard` / `Markdown`, so folds look like the chat. Autoscroll while running, with a "jump to latest" pill once the owner scrolls up. Changes: the diff endpoint, a file list on the left, the unified patch on the right with `patchLineClass` from `lib/plugins.ts`; "Refresh" and a changed-files count. Tests: the newest merge job for this session (QA command, exit, output), a "Run QA" button (`mode: 'qa'`) and "QA and merge". Steer box pinned at the bottom: textarea, Enter sends, Shift+Enter newline, disabled when not live with a Resume hint.
- **Dock icon** (replaces the rail pill; `lib/code/dock.ts` and `CodeDockHost`, registered into the active-plugin dock): one floating right-edge icon per live session, hidden when none is live; the popover shows status, Open, Stop, an inline steer box and the plugin settings. Formerly: pill (`CodePill` in the rail, where `MeetingPill` sits): hidden when nothing is active or queued; otherwise a small pill with a code glyph and "2 coding", amber dot when something waits for approval, pulsing when running. Click opens the panel. Data from `store.ts`: `useSyncExternalStore` over a poller of `/summary` (5 s, only while the window is visible, 1.5 s while a `code` panel is open).
- **`/code` command**: `/code` opens the panel; `/code <text>` opens New session with the prompt prefilled and the current chat's Bot selected; `/code stop` stops the newest live session of that Bot (toast with the title). `codeCommand()` is a pure function with tests, like `meetingCommand`.
- **Apps card**: `appViews['claude-code'] = CodeAppView` with `showWhenNotReady = true`: a line with session counts and an Open button (the panel). Per-Bot toggle and the global toggle are the existing ones.
- **Approvals**: the existing `ApprovalCard` renders the gate's cards. Optional `reviews['claude-code.edit']` showing old/new for Edit requests if the builder has time (the gate's `review` field).
- Settings: nothing new on the Settings page; the plugin's settings live in the panel's Repos tab (the Apps card links there).

### iOS parity (per the iOS spec)

The phone renders `widget` entries as their `fallback` text, approval cards natively with the same resolve route, inbox items with inline actions, and ntfy pings. This plugin keeps each of those useful: the fallback carries state, step, file count and cost; permission cards are ordinary approvals; the merge-ready inbox item has a Push action; the pings deep-link to the inbox item. Starting, steering, stopping and merging from the phone go through chat ("start a coding session in boathouse: ...") via the Bot tools. The panel, diffs and the activity stream are "Open on your Mac" until the iOS v2 milestone.

## Tests

Server (`node:test`, `assert/strict`, files under `plugins/claude-code/*.test.ts`, each runnable alone with `pnpm --filter @boathouse/server exec tsx --test <file>`):

- **Fake SDK seam.** `env.query` replaced by a fake that records the options it got, exposes the pushed input messages, and yields a scripted `SDKMessage[]` (init, assistant with tool_use, user with tool_result, result) with awaitable pauses. `env.memoryLevel` and `env.now` are seams too.
- Runner: start posts a card and an init event; `sdkSessionId` and state follow the script; `files` collects edit paths; `costUsd`, `turns` and `ctx.usage` rows follow `result`; steer pushes a user message; stop aborts and marks `stopped`; resume passes `resume: <sdkSessionId>` and the same cwd; generator error → `failed` with the stderr tail; options never contain `bypassPermissions` or `allowDangerouslySkipPermissions` (and the runner throws if asked to); `auth: 'cli'` strips the key variables from `env`, `auth: 'apiKey'` sets it.
- Admission: below 20% free, `create`/`resume` without `confirm` start nothing and return the percentage, with `confirm` they start, at 20% they start with no prompt; there is no concurrency cap; with the plugin off nothing starts and routes are 404; idle closer closes after `idleCloseMin` and resume reopens.
- Permissions: a `canUseTool` call creates an `approval` entry in the owning Bot's chat with the mapped surface and an inbox item; `allow-once` resolves to `allow` with `updatedInput`; `deny` to `deny` with the reason; the owner replying in chat (steer) → deny with the "replied in chat" message; a Bot whose `host_shell` mode is always-allow gets no card; the ntfy sender is called once per ask with `urgent: true` and no secrets in the body.
- Git wrapper: every refused form throws before spawning (`execFile` seam asserts it was never called); allowed forms pass; `addWorktree` on a temp repo creates the branch off the base.
- Merge worker (temp repos): uncommitted → `failed`; QA exit 1 → `failed` with the tail; QA pass with `mode: 'qa'` → `passed`; merge into a clean target → `merged` and the target's log has the merge commit; conflicting branch → `conflict`, no `MERGE_HEAD` left, conflict paths listed; two jobs queued run in order and never overlap (a QA command that writes timestamps proves it); push runs `git push` with no extra arguments against a bare remote; `migrate` with a stale `running` job marks it failed and aborts a leftover merge.
- Tools: below 20% free memory `claude_code_start` starts nothing (even with extra `confirm: true` args; the tool has no such argument) and tells the Bot the owner must start it from the panel; a Bot sees only its sessions; `claude_code_start` with `worktree: 'new'` creates the worktree; `claude_code_merge` enqueues; `claude_code_stop` on another Bot's session is "No such session".
- Routes: config validation (a non-repo path is 400), diff endpoint shape on a temp repo with one committed change and one untracked file, events paging with `after`.

Desktop (pure logic, no component harness): `codeCommand` cases; `events.ts` mapping (a `tool_use` + `tool_result` pair becomes one `tool_call` entry with `done`, an unanswered `tool_use` is `running`, text becomes `assistant_text`); the summary store's poll interval switching.

Manual checklist (dev run with its own `PORT` and `BOATHOUSE_DATA_ROOT`):

1. Apps shows Claude Code with the hint; Open → Repos; add this repo with base `origin/build` and merge target the `build` worktree.
2. `/code add a hello route` → New session prefilled; Start → the Coding card appears in chat, the pill shows "1 coding", the session page streams tool folds.
3. The first Bash prompt → approval card in chat, an inbox item, an ntfy ping on the phone; Approve → the session continues; Deny → the session reports the denial.
4. Steer from the card and from the page; Interrupt; Stop; Resume continues the same SDK session (`claude --resume <id>` in a terminal shows the same history).
5. Changes tab shows the diff per file; Tests tab runs QA; Queue merge → merged in the target; Push button pushes; nothing pushes by itself.
6. With free memory under 20%: Start shows the confirm dialog with the percentage; Cancel starts nothing, Start anyway starts it.
7. Restart the server mid-session: the card shows "Server restarted; Resume continues it"; Resume works.
8. Turn the plugin off in Settings: tools, routes and the pill go away; on again, sessions are listed.
9. From the phone: ask the Bot to start a session; answer the approval card; read the card fallback text.

## Decided by Claude (owner may override)

- `auth: 'cli'` by default (owner decision): sessions use the logged-in Claude CLI credentials, the owner's subscription, through the Agent SDK. No API key is passed (the key variables are stripped from the SDK's env). `auth: 'apiKey'` stays as an optional alternative in settings and uses the Anthropic key Boathouse resolves.
- `permissionMode: 'default'` always; the owner's per-Bot surface modes decide what prompts need a click. No `acceptEdits`, no `plan`, no `auto`.
- SDK settings sources `user`, `project`, `local` are loaded, so Nate's CLAUDE.md, hooks, skills and permission rules apply like in the terminal.
- No partial-message streaming; the activity stream updates per message and per tool call.
- The memory probe is `kern.memorystatus_level` on macOS; below 20% a start needs the owner's confirmation.
- Merge is `--no-ff`; push is never automatic; the target is a configured checkout, not a branch name, so the plugin never checks branches out.
- Worktrees are created under `<repo>/.claude/worktrees/<name>` (where this repo already keeps them) and never removed by the plugin.
- Polling instead of a new SSE channel for the panel and page.
- Cards for sessions started from the panel go to the configured default Bot (main).
- A `skipped` card (owner replied in chat) denies the tool rather than re-asking.

## Left to the builder

- Exact copy for states, notes and the help line; the step labels for less common tools.
- Whether `priority: 'now'` on a pushed user message steers mid-turn (read the installed `sdk.d.ts` comments; fall back to `interrupt()` first).
- The folder picker: use an existing IPC if the desktop has one, else a text field.
- Whether the `reviews['claude-code.edit']` preview ships in v1.
- Tail sizes, poll intervals, and the card's file-list truncation.

## Decisions the owner should confirm

Resolved by the owner on 2026-10-21:

1. Auth defaults to the logged-in Claude CLI (subscription); an API key is an optional alternative.
2. No concurrent-session limit. The 15% memory floor is replaced by a confirm prompt below 20% free memory.
3. Sessions started from the panel post their card to `main` unless a Bot is chosen.
