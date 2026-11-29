# Coding orchestration and agent loop audit

Audited 2026-11-28. Eight read-only passes: session delegation and the MCP host, the runner lifecycle, coding permissions, Bot tools and routes, engine adapters, the coding tab, the core loop, and the approval gate with the provider clients.

**The passes read `1a8fb38e3`, 90 commits behind `origin/build`** (the local `build` had not been pulled). OpenCode, ACP and Cursor were cut in that gap, so their findings are dropped. Every fix below was made and tested on `95b0bca88`. The open items were not all re-read against it: check the line before acting on one.

"Run" means a test or probe reproduced it. "Read" means traced in code only.

## Fixed in `fix/coding-audit`

| Area | What was wrong | Proof |
|---|---|---|
| Permissions | A redirect stuck to a word (`echo x>>~/.zshrc`, `cat<~/.ssh/id_rsa`, `>|`) was not seen as a write or read. Auto allowed it by rule; on Codex with no model at all. | run |
| Permissions | A heredoc tag with other characters (`<<EOF-X`) hid the commands after it; an unquoted heredoc body hid `$(...)`. | run |
| Permissions | Shell words and wrapper flag values hid the command: `if true; then rm -rf ~; fi` was allowed under Skip; `timeout -s KILL 5 cat ~/.ssh/id_rsa` was not a secret read. | run |
| Permissions | A worker could write `.claude/settings.json`, `.mcp.json`, `.codex/`, `.husky/` in its worktree with no card (allow rules and hooks for its next start). | run |
| Permissions | The session "Always allow" list beat rule asks and taint (`Bash:cat` covered `cat ~/.ssh/id_rsa`), and those cards offered the button. | run |
| Permissions | Linux credential stores (browser profiles, keyrings, gcloud, the app's own cookies) were not secret folders. | run |
| Handoff | Continue and Fork dropped the owner's picked mode (Ask first became the global Auto), the scratch flag, and the helper lineage (a forked helper could delegate). | run |
| Wakes | A Bot the owner removed, or a home Bot that never joined a fork, was still woken with the worker's text. | run |
| Delegation | Helper limits (4 live, 16 lifetime) and the session cap were checked before awaits: 8 calls made together started 8 helpers. `task_send` resumed past the live cap. | run |
| Runner | A start refused after its worktree was made (over budget, a clash) left the worktree and branch with no record. | run |
| Runner | G9: a command that ran quietly for `stallMin` (5 min) was failed as stalled and killed. Codex sends nothing while a command runs. | run |
| Runner | Stop turn during a crash-restart backoff left a live record with no process; later messages queued forever. | run |
| Runner | A measure still reading git could save a session back after its delete. | read |
| Tests | `robust.test.ts` exited 1 on `build` with 8 tests never run; 22 commit tests failed on a host with no global git identity; one delegate test depended on file load time. | run |
| Coding tab | A session past 5,000 events never showed its transcript after a reload and refetched one page 40 times per pass. | run |
| Coding tab | Replayed history wiped the queued count. The delete dialog said the worktree is removed; it is not. | read |
| Approvals | At boot, an approved card folded into a later request was denied and its finished tool call rewritten as cancelled. | run |
| Loop | A run detached after Stop could later append a second `tool_result` to the chat its successor owned, breaking every later request. | run |
| Loop | An owner message for another thread preempted the main chat's routine and re-ran it in that thread. | run |
| Loop | A stopped turn consumed queued steers; a throwing heartbeat dropped the queue behind it; a throwing `denyTool` let the call run. | read |
| Tasks | A sweep waiting on a box probe wrote an old `running` row over a job that had finished; sweeps could overlap. | run |
| Delegation | Wakes were fire-once: a refusal (low memory, a cap, the parent mid-seal) dropped the helper's result while the tool text said "do not poll". Now the wake stays owed on the helper's record (`wakeOwed`), is retried every 30 s, survives a restart, and settles only when delivered or the parent is gone or stopped (`fix/audit-helper-wakes`). | run |
| Delegation | A helper whose turn ended in an error woke nothing until the 30 min idle close and held a live slot. It is now closed as soon as it settles with the error, which wakes the parent and frees the slot. | run |
| Delegation | Stopping a parent left its helpers running, their results dropped. The owner's Stop now stops its helpers (and theirs) with a note; one the owner has sent input themselves (`ownerInputAt`) keeps running. | run |
| MCP host | A crash restart lost the session's `boathouse` MCP server: the host took one `initialize` ever. A host now keeps one MCP session and a new `initialize` replaces it; the old session id gets 404 and its open calls abort. | run |
| Runner | A crash restart that was refused (low memory, a clash, budget, folder gone) skipped `finish()`: the task row stayed running, the MCP host stayed open, the Bot was not told. | run |
| Coding tab | Resume on the error bar did nothing under low memory (200 `needsConfirmation` was ignored). It now says so and offers "Resume anyway", as the New tab does for a start. | run |
| Codex | A failed spawn (missing or unrunnable binary, missing folder, no file handles) had no `error` listener, so the unhandled event killed the whole server. `startServer` now handles it and throws a plain error; the session fails alone, and the sign-in and status probes report it instead of rejecting. The Claude SDK, Claude plan, Claude login and git helper spawns already had listeners. Fixed in `fix/audit-codex`. | run |
| Codex | A steer set `l.steered` but Codex was sent `turn/steer`, which folds the words into the turn and never aborts it: the turn ran to its end, then the runner waited its 12 s steer grace and labelled the finished turn steered. A `now` message now sends `turn/interrupt`, then starts the words as the next turn (falls back to folding in if the interrupt is not confirmed in 5 s). Fixed in `fix/audit-codex`. | run |
| Delegation | The session's MCP host had no gate of its own: the bearer sits in the CLI's environment and its Bash tool sees it (probe, CLI 2.1.327), so a shell could call `delegate_task`, `task_send` or `task_cancel` with no card. The host now asks the session's own gate for every write (mode, Skip, taint, floors, Stop all), one card; `prompts.ask` hands the call to it. The bearer is still in the environment. | run |
| Allow card | The Allow-folder card started the session as a clean `source: 'user'` one and any device token could press it. Now owner-only (the real owner or an owner-grant device), and the session carries the source and taint of the request that raised the card (an old card without them starts as `agent`, tainted). | run |

## Open, by severity

### Medium

- **Unattended runs get no Auto check on "Bot decides" calls** that an owner turn would have classified (`loop.ts` `autoVet`). Read; intent unclear.
- **The Auto classifier sees the audit view of the input**, so a redacted `text` field (computer, browser typing) is judged without the text. Read; may be deliberate.
- **OpenAI-compatible model turns inherit a 30 s headers timeout** that is neither retried nor sent to the fallback. Read.
- **Anthropic feature latches are per process, not per model**; one model's 400 turns a feature off for all. Read.
- **The per-turn model override is per Bot**, so a concurrent turn inherits or clears another turn's fast model. Read.

### Low

- Orphan reaping matches `/claude/` anywhere in the command line: a reused pid could be signalled.
- `l.interrupted` can stay set after an interrupt with no turn in flight and mislabel the next turn.
- Env denylist misses `*_PASS`, `*_PWD`, `*_AUTH`, `*_PAT`, `*COOKIE`.
- `pollPrs` polls a `ready` session with no PR every 2 minutes forever.
- Session card actions and terminal reads accept any device token; the sibling routes are owner-only (extends M4).
- `code_status wait` on a deleted session runs to its timeout.
- Start results tell the Bot it is woken on a clean finish or an owner question; it is not.
- Delete is offered on scratch sessions, where it always fails. Fork and helper links open under the home Bot and switch the chat.
- "Fork session" says "from where this session is now"; it forks from the last commit.
- `consumed` approval rows misreport a call the owner stopped before it ran. A revived card loses its `deviceGuard`. `sweep()` ignores expiry.
- Stuck detector: the per-tool cap of 60 halts healthy turns once Max steps is raised above 60.
- The crash marker `inflight:<agent>` is shared by every thread of a Bot.
- Per-process growth: `chatTaint`, `planned`, `snapshots` are never cleared for ephemeral sessions.
- Stop during triage starting a new turn (loop finding 3) did not reproduce on `95b0bca88`.

### Architecture rule

Core still names coding and other features: `prompt.ts` (Claude Code, the `code` tool), `http.ts` and `agents.ts` (`codeRunsOn`, `codingEngine`), `tasks.ts` (`claude-code:` handles), `approvals.ts` (`EnterWorktree`, `claude_code.`), and `loop.ts` (heartbeat, routines, jobs, memory, `todo_write`, mac and box tools). `coreimports.test.ts` only matches imports and `=== 'id'`, so prefixes, regexes and prose pass.

## Not checked

- No e2e ran: Electron's sandbox cannot start on the audit machine (Ubuntu 24.04, no AppArmor profile), so the coding tab fixes have unit tests only and no `e2e/pr` spec.
- `worktreefiles.ts`, `Files.tsx`, `CodeDiff.tsx`, the terminal views and the settings cards were skimmed or not read.
- Provider behaviour claims (400 wording, header timing, ping frames) were not reproduced against a real API.
