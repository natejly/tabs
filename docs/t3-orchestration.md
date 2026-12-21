# T3 Code orchestration audit, and what Tabs does about it

## Implementation handoff on 2026-12-21

The November gap table records the audit baseline. These are the current places to continue work in `packages/server/src/plugins/claude-code` and the desktop coding tab.

| Audit area | Implementation and verification |
| --- | --- |
| G1 and G2 | `delegate.ts` and `runner.ts` handle delegated sessions and background tasks. Exercise the approval ceiling, child completion and wake paths with `delegate.test.ts` and `bgtasks.test.ts`. |
| G3 and G4 | Open Session details to rename, fork, inspect linked sessions and see PR state. The composer reads queued messages and context from the session. Check handoff and control routes separately from the desktop layout. |
| G5 and G6 | `NewTabCoding.tsx` handles additional runs and planning. Check the selected engine's capabilities before expecting native plan controls. |
| G7 | `prwatch.ts` handles PR updates. The test suite uses fixtures, so a real forge notification still needs a live PR to verify. |
| G8 | Sessions carry a machine ID. `remoteengine.ts` and the paired-machine paths route remote work. A second machine was not used in this pass. |
| G9 | `watch.test.ts` checks that a silent session, long turn or in-flight tool stays running. The watchdog no longer treats silence alone as failure. |

Focused checks also cover checkpoint restoration, project defaults, attachments, terminal and Git routes, import, search, notifications, ACP profiles and Codex. Live cross-device scenarios remain unverified. Keep the historical reproduction notes below for those checks.

## November audit

Audited 2026-11-26. Follows `docs/t3-parity.md` (2026-11-18), which was written from T3's public repo without opening the installed app. This pass read the installed app.

Sources: T3 Code 0.1.10 `app.asar`, extracted and read (`apps/server/dist/*.mjs`, unminified; nothing run, the app not launched); the `t3-code` tool list and appended system prompt as seen from inside a live T3 session; Tabs at `origin/build` `1a63234ba`. Citations into the T3 bundle are `S:` `server-hANTJVk5.mjs`, `R:` `runtimeLayer-CMUqXtti.mjs`, `M:` `ManagedEndpointRuntime-BwLSmT4D.mjs`, `RT:` `relayTracing-DzPH5i5n.mjs`. "Confirmed" below means traced in code, not reproduced by running, unless a test is named.

## 1. How T3 orchestrates Claude Code

### One MCP server per thread

Every Claude Code session gets one extra MCP server, `t3-code`, over loopback HTTP (`http://127.0.0.1:<port>/mcp`, R:118100, R:50463), not stdio and not an in-process SDK server.

- **Auth.** A per-thread bearer (32 random bytes, stored hashed) scoped to `{threadId, providerSessionId, providerInstanceId, subagent}` plus capabilities (`orchestration`, `worktree`, `pull-requests`, optional `preview`, `device`). Reissue revokes the earlier token; idle tokens die after 24 h; any request with an `Origin` header is refused (R:50465-50509, S:102781). Writes also require the caller to own a live run (S:96568).
- **Pre-approval.** `allowedTools: ["mcp__t3-code__*"]`, so the agent never sees a card for T3's own tools. Under a read-only sandbox a fixed list of 17 read tools is allowed instead (R:118073).
- **Registration.** `mcpServers` is stripped from the `query()` options and registered after init with `setMcpServers` (R:117544, R:117649).
- **Prompt.** About 600 words appended to the `claude_code` preset: when to delegate versus use the native subagent tool, never poll a delegate, how to address another machine, PR linking and watching, `request_secret`, `send_to_user` (R:18708-18727).

### `delegate_task`

Input: `task`, `target {providerInstanceId, driverKind, model, options, environmentId, projectId}`, `title`, `role`, `isolation: shared|worktree`, `mode: async|wait`, `runtimeMode`, `interactionMode` (M:35865).

- The child gets only `task`. No parent history.
- **A child is never broader than its parent** (S:96434). An inherited mode the target provider lacks steps down; an explicitly requested broader one is refused.
- `isolation: worktree` starts from the parent checkout's `HEAD` commit; uncommitted edits stay out (S:99079).
- **The result is pushed, not polled.** On completion the orchestrator queues a wake message into the parent: `Delegated task <id> (title) [status]:` plus the child's last assistant message, inlined up to 16,000 bytes (R:87865). The response's `next` field says "Completion wakes this thread. Do not wait on it or poll it."
- `mode: wait` blocks at most 45 s and then falls back to the wake.
- No depth or concurrency cap in code. "Children start no subagents" is prompt text only (R:18716).
- `task_cancel` stops the child, its descendants, its queued runs and its PR watches.

### Thread control, scheduling, PRs, secrets

| Area | Tools | What matters |
|---|---|---|
| Threads | `t3_thread_send` (auto, queue, steer, restart), `_wait`, `_interrupt`, `_configure`, `t3_queue`, `t3_pending_request`, `_transfer` (fork, merge back), `create_threads`, `t3_thread_launch` | A caller can write only to threads whose modes are within its own. `_configure` cannot change another thread's permission mode. `_pending_request` answers questions, never approvals. |
| Scheduling | `schedule_task`, list, run now, delete | interval, fixed time, once, webhook. Stored with the creator's modes. |
| Pull requests | link, unlink, list, `watch_pull_request`, guides | A watch wakes the thread on failed checks, passed checks, new reviews, conflicts; ends on merge, after 8 read failures, or 10 comment-only wakes (S:5132, R:47712). |
| Secrets | `request_secret` | The agent gets a one-use reference or a 0600 file path, never the value. |
| Worktrees | `t3_worktree_handoff`, status, list | Moves the current thread into a new worktree. Dirty state is not carried. |

### The Claude adapter

One `query()` call site (R:117634), streaming input always, one CLI process per thread.

| Topic | T3 | Tabs (`plugins/claude-code/runner.ts`) |
|---|---|---|
| Permission mode | Maps thread mode to SDK `default / acceptEdits / auto / bypassPermissions / plan`; `canUseTool` always installed | Always `'default'`; every decision in `canUseTool` and `policy.ts`. Stricter, on purpose. |
| Plan mode | SDK `plan` mode; `ExitPlanMode` becomes a plan card | `ExitPlanMode` is a plan card, but there is no way to enter plan mode; `/plan` sends text |
| Partial messages | `includePartialMessages: true`, coalesced at 50 ms | `false` |
| Background tasks | On. Frames after a turn go to a wake buffer and trigger a "Background task completed." turn (R:122374, R:127280) | On. A turn that ends with tasks running keeps the session open until their notifications and the CLI's follow-up turn finish (`turnEnded` in `runner.ts`) |
| Settings isolation | None: `settingSources` and `strictMcpConfig` never passed | Bot sessions: project and local only, `strictMcpConfig: true` |
| Checkpoints | Hidden git refs, conversation rewound with `resumeSessionAt` | Same design (`checkpoint.ts`, `rewind.ts`) |
| Model switch | Live `setModel` + `applyFlagSettings` | Same (`modelswitch.ts`) |
| Cost | `total_cost_usd` never read; context-window usage shown | Cost shown; context usage not |
| Restart | Auto-continue, at most 3 per 5 min | Sessions go idle; owner resumes. Crash recovery restarts at most 3 per 5 min |
| Orphan cleanup | Watcher shell kills the process group when the server's pipe closes | pid reaped at next boot |

### Machines and "cloud"

- **No cloud compute and no moving a thread between machines.** `ManagedEndpointRuntime` supervises a `cloudflared` tunnel so phones and the web client reach the user's own machine (M:149828). A thread lives in the environment that created it.
- **Linked environments** (Labs flag, off by default): one T3 server stores a token for another and forwards the same MCP tool calls to it (`POST {url}/mcp`, S:96620). The link carries an access ceiling, the caller's mode travels in a `T3-Mode-Limit` header, and work started through a link may only touch threads that link started (S:96458). Plain http is refused except on loopback or a Tailscale address (RT:9205).
- `t3_thread_transfer` is a same-machine fork and merge-back. A fork prefers the provider's native fork and falls back to a deterministic text digest (no model call, 16,000-byte cap, R:3196).
- Worth copying: retry keys on every mutating tool (`clientRequestId` derives the command, thread and message ids, S:99905); compare-and-set on worktree rebinding; capability flags in the peer descriptor so a mismatched version is refused with a clear message.

## 2. Where Tabs stands

Re-scoring the 45 rows of `docs/t3-parity.md` against the code: **36 have, 9 partial, 0 missing** (the doc says 16 / 18 / 11). Built since: provider switch and fork (`handoff.ts`), scratch sessions, native session import and search, per-turn checkpoints and rewind, commit list, review guide, attachments, `/goal`, worktree settings, ACP and Cursor engines, outside-agent MCP.

Still partial: sessions are not keyed by repo and worktree (row 8); no start queue or batch start (13); no fan-out verb (14); Bitbucket (19); no plan-mode entry (28); cost only on Claude (40); phone thread view (41); routines (43); orchestration tools for the session's own agent (45).

### Gaps that matter

| # | Gap | Evidence | Size |
|---|---|---|---|
| G1 | **A coding session's own agent cannot orchestrate.** Its only Tabs tool is `boathouse_browser`. | `browsermcp.ts` lists one tool | L |
| G2 | Background tasks are off in Claude sessions. | `runner.ts:841` | L |
| G3 | Coding tab: Fork and Hand to Bot are in `tab/api.ts` with server routes, and nothing calls them. No rename. No delete. No parent/child view. | `tabApi.fork`, `addBot`, `removeBot` have no callers | S-M |
| G4 | Coding tab: no PR state or checks, no context usage, and the "N queued" count is client state (wrong after reload). | `Composer.tsx`, `CodeSessionTab.tsx` | M |
| G5 | No fan-out of one prompt to several engines or models. | start box takes one engine | M |
| G6 | No plan-mode entry. | `permissionMode: 'default'`, no `setPermissionMode` | M |
| G7 | No PR watch that wakes a session. `pollPrs` only settles on merge. | `finish.ts` | M |
| G8 | "Where it runs" is hard-coded "This Mac"; no machine id on a session. | `NewTabCoding.tsx`, `CodeSession.cwd` | M-L |
| G9 | A stall watchdog that only the Claude pty path feeds may fail a quiet Codex or OpenCode turn after 5 minutes. Suspected, not reproduced. | `watch.ts`, `codex-cli/query.ts` | S |

## 3. Handoff soundness

There is no machine-to-machine or cloud handoff of a tab or session in Tabs. `plugins/handoff` is the turn-end summary card. What exists is a set of per-plugin holds and grants; each was traced for what it carries, what authorises it, and what a restart does.

| # | Sev | Finding | Where |
|---|---|---|---|
| H1 | high | Two desktops on one server evict each other's Bot-browser relay forever: the server closes the old socket on attach, the desktop reconnects 500 ms after any close, and calls pending on the replaced socket are never rejected. | `boathouse-browser/relay.ts` attach, `desktop/main/botRelay.ts` |
| H2 | high | With a remote server, Hand to Bot posts the owner's site cookies off the Mac while the copy says "It stays on this Mac". Plain http is only warned about. | `desktop/main/web.ts` webShare, `renderer/lib/webTab.ts` |
| M1 | med | Stop all does not release tabs handed to a Bot: `halted` is set first, then `releaseAll` is refused by the halted check and the error swallowed. | `relay.ts` call, `boathouse-browser/index.ts` |
| M2 | med | Open tabs have no server-side record. Stage, web-tab URLs, split state and drafts are per-window `localStorage`. | `renderer/lib/stage.ts` |
| M3 | med | Execution location is implicit. Session paths are server-host paths with no machine id, while the desktop's folder picker, reveal, open-in-editor and previews act on the local machine. | `runner.ts`, `desktop/main/ipc.ts` |
| M4 | med | The device gate is reimplemented five ways (`denyNonOwner`, `ownerOrPhone`, `notPhone`, `ownerOrDevice`, `canDrive`); a paired Mac can do less than a paired phone, and still retries the owner-only relay forever. | several |
| M5 | med | The screen-control lease has no timeout. A phone drives over plain HTTP, so one that dies while in control blocks the Bot until restart. | `computer/control.ts` |
| M6 | med | A crash between persisting a new session and spawning it leaves a `queued`, not-live record that boot recovery skips and that blocks its worktree. `continuedOn` is written only after the new session starts. | `runner.ts` startSession, recoverSessions; `handoff.ts` |
| M7 | med | Any paired device token can delete, merge or archive a Bot and delete a crew's files, against the "chat-level controls only" policy. | `http.ts`, `crew/bench.ts`, `crew/index.ts` |
| M8 | med | SSE replay takes the newest 1,000 entries; a client away for longer advances past rows it never received. | `transcript.ts`, `Chat.tsx` |
| L1 | low | The `computer.handoff` card stays active after a hand-back, Stop or restart and keeps polling a screenshot. | `computer/handoff.ts` |
| L2 | low | Host commands are orphaned across a server restart; nothing cancels them. | `bridge.ts` |
| L3 | low | Coding send, steer, start and fork have no retry key. A retried POST double-sends or makes a second worktree. | `routes.sessions.ts`, `ownerstart.ts` |
| L4 | low | Re-pairing a Mac after its token expires fails and burns the code. | `devices/index.ts` |
| L5 | low | A Bot-to-Bot message is recorded delivered before it is sent, and a failed send never fails the exchange. | `agents/botmsg.ts` |
| L6 | low | Hand to Bot compensation lives in the renderer; a reload between share and send leaves a 7-day login and no task. | `renderer/lib/handOff.ts` |
| L7 | low | A backup includes `server.json` and `machine-id`, so a restore beside the original clones the owner token and machine identity. | `backup/engine.ts` |

There is no shared model of "where this lives and who holds it". Thirteen plugins each keep their own: devices, bridge, agent box, code runner location, screen control, browser control (server), browser grants (desktop main), login shares, coding sessions, outside agents, Bot exchanges, missions, and the Stage. The two worth generalising are the host-tool path, which pins a location before approval, and missions, which has explicit restart semantics.

## 4. What this pass builds

Decisions made here, each open to change:

1. **Session orchestration (G1)** goes on the existing per-session `boathouse` MCP host, so Claude, Codex, OpenCode and ACP sessions get it with no engine changes. Tools: `list_engines`, `delegate_task`, `task_status`, `task_send`, `task_cancel`.
2. **A child is never broader than its parent**: same home Bot, participants, repo and effective approval mode; it inherits taint; `origin: 'agent'` because a model wrote its brief.
3. **One level deep, enforced in code** (T3 leaves this to the prompt). A delegated session gets no orchestration tools.
4. **No new gate.** Mutating calls go through the session's own permission pipeline, so the parent's mode decides whether `delegate_task` shows a card. T3 pre-approves its tools; Tabs does not.
5. **Worktree isolation only.** A child starts from the parent's last commit. Shared-checkout help stays with the engine's own subagent tool. Upgrade path: a clash exemption for a live parent's children.
6. **Wake on completion**, once per child run, as the parent's next turn; a finished parent is resumed unless the owner stopped it.
7. **Guidance lives in tool descriptions**, the one channel every engine reads, not in a system prompt.

8. **A helper never wakes a Bot.** The parent session gets the result; the parent's own end still wakes its Bots.
9. **Limits:** 4 live helpers per parent, 16 over a parent's lifetime, 30 calls a minute, plus the global session cap and the low-memory refusal. Only an `idle` parent is resumed by a wake; a failed or owner-stopped one is not.
10. **Own tools follow the level.** The three mutating tools are exempt from the "MCP is never auto-approved" rule, only while that session's own host serves them: Ask first cards, Auto and Act go through the quick check. Engines whose agent decides its own asks always card a delegated start.

Shipped:

| PR / branch | Scope |
|---|---|
| #1244 `fix/handoff-browser-leases` | H1, H2, M1, M5, L1 |
| #1245 `fix/handoff-device-gates` | M7 (as `denyNonApp`: app clients keep delete and merge, `web` and `telegram` tokens are refused), M8, L4, L5 |
| `feat/t3-orchestration` | G1; M6; session delete owner-only; 50,000-character follow-ups; rename; helper lineage; server-side queued count; the coding tab's Fork, Hand to Bot, rename, delete and Helpers (G3, part of G4); coding permissions default to Auto; a session's question, approval and clean finish said once |

L3 (retry keys) was dropped: no client was found that retries a POST, so it is speculative until one does.

## 5. Not in this pass

| Item | Why not now |
|---|---|
| G2 background tasks | Needs the runner to keep a session alive past a turn and to run wake turns. It changes what "turn ended" means across `runner.ts`, the idle close, and the Bot's wait. Its own PR. `delegate_task` covers the background-agent case meanwhile. |
| G5 fan-out, G6 plan mode, G7 PR watch | Each is a feature with UI and its own tests. G7 can reuse the wake path G1 adds. |
| M2 tabs across devices | Needs a product decision: a shared layout, or a per-device list other devices can open from. The second is small (one collection, two routes, a New tab section) and has no conflict resolution. |
| M3, G8 execution location | Needs a `hostId` on session records and the desktop disabling local-only actions when it differs. Prerequisite for any real "run this elsewhere". |
| M4 one capability check | Mechanical, wide diff; do it alone so review is easy. |
| Linked machines | T3's version is an agent on machine A calling tools on machine B's server. Tabs' outside-agent `/mcp` endpoint is the same shape but loopback-only; opening it to a paired server needs the mode ceiling and the started-by fence T3 uses, and M3 first. |
| L2, L6, L7 | Low severity; L7 may be intended for restore. |
