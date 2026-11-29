# Coding orchestration and agent loop audit

Audited 2026-11-28. Eight read-only passes: session delegation and the MCP host, the runner lifecycle, coding permissions, Bot tools and routes, engine adapters, the coding tab, the core loop, and the approval gate with the provider clients.

**The passes read `1a8fb38e3`, 90 commits behind `origin/build`** (the local `build` had not been pulled). OpenCode, ACP and Cursor were cut in that gap, so their findings are dropped. Every fix below was made and tested on `95b0bca88`. The open items were not all re-read against it: check the line before acting on one.

"Run" means a test or probe reproduced it. "Read" means traced in code only.

## Fixed in `fix/coding-audit` and `fix/audit-loop-models`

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
| Loop | The per-turn fast model (`turnRoute` `turnModel`) was kept per Bot: a second chat of the same Bot ran on it, and a second chat ending cleared it (the fast turn's tool call then ran instead of being handed to the Bot's model). Now keyed by Bot and chat. | run |
| Providers | A slow response-header wait on an OpenAI-compatible model (local server, ChatGPT plan) was cut at 30 s with a plain Error that was not retried and never reached the fallback model. Model turns now wait up to the first-token cap (180 s, `BOATHOUSE_TTFT_MS`), and a timeout is a `TtftTimeout`: one retry, then the fallback. | run |

## Open, by severity

### Medium

- **Wakes are fire-once** (`delegate.ts` wake). A transient refusal (low memory, cap, parent mid-seal) drops the child's result for good while the tool text says "do not poll". Run. Fix: keep the wake owed on the child and retry.
- **An error-ended helper turn does not wake its parent** until idle close (30 min default), and holds a live slot. Run. Fix: key the wake on state, not `live`.
- **A crash restart loses the session's `boathouse` MCP server**: the host takes one `initialize` ever. Run at the transport. Fix: a transport per MCP session, or re-create the host in `recoverLive`.
- **Stopping a parent leaves its helpers running**, and their results are then dropped. Read. Needs a product decision.
- **`callOrch` has no gate of its own.** The bearer is in the engine's environment, so the session's own shell could call `delegate_task` with no card. Read; that the CLI passes the variable to Bash is unverified.
- **The Allow-folder card starts the session untainted, as `source: 'user'`,** and any device token can press it. Read.
- **A refused crash restart skips `finish()`**: the task row stays running, the MCP host stays open, the Bot is not told. Read.
- **Codex steer**: `l.steered` is set but Codex never aborts, so a steered turn ends 30 s late and is labelled steered. Read.
- **A failed spawn can crash the server** (Codex): no `error` listener before the pid check. Run on the old tree.
- **Resume on the error bar does nothing under low memory**: the route answers 200 with `needsConfirmation` and the client ignores it. Read.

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

### Looked at, not changed

- **Anthropic feature latches are per process, not per model.** Dead in production: `createClaude` (`claude.ts`, with its `fallbackOn`/`compactOn`/`contextEditOn`/`searchOn`/`strictOn` latches) is called only from tests and evals (`claude.errors.test.ts`, `claude.stream-failure.test.ts`, `claude.thinking.test.ts`, `eval/qcheck.eval.test.ts`, `eval/automode.eval.ts`); `main.ts` builds the router from the Claude plan CLI, the ChatGPT plan and local models. Left alone: removing the dead Anthropic client is a separate decision.
- **Unattended runs get no Auto check on "Bot decides" calls.** Confirmed, and not a bug in the gate: `approvals.ts` classifies routine, Bot-to-Bot (`agent`) and `task` calls, but only when the loop sends them there. In `loop.ts` `autoVet` requires `source === 'user'`, so a Bot-decides call that an owner turn would classify (shell, Mac, MCP, writes outside files/canvas) takes the `decide` shortcut and runs with no check and no card on every non-owner turn. Test: `autonomy.unattended.test.ts` (an owner turn is classified once and a deny verdict stops it; routine, agent and task turns are never classified and the call runs). The `source === 'user'` clause dates from the first vetting commit (`6c8e89e90`); the later "Auto covers unattended runs" commit (`4720ec644`) extended the gate and the classifier profile but left this clause, so intent is unclear and probably an oversight. A stricter rule (let unattended sources set `autoVet`, with `autoForced` so the gate classifies them) would run every such call through the stronger 15 s unattended check; a verdict of unsure becomes a card nobody answers, which expires and tells the model it did not run (three stop the run). On the Claude plan that means more skipped steps in routines and workers, not more safety prompts. Owner decision: keep as is, or classify and treat unsure as deny-and-continue.
- **The Auto classifier sees the audit view of the input.** Confirmed: the gate passes `auditInput ?? input`, so a `text` field a tool lists in `auditRedact` (the Bot's browser `type`) arrives as `textChars: N`. Test: `automode.typedtext.test.ts`. No comment, test or doc says this is meant; the first Auto commit (`ea76a1477`) already read `p.auditInput ?? p.input`, and `auditRedact` was written to keep message bodies out of the audit log, not out of the safety check. Options: (a) leave it (the check sees the action and where, never the typed words); (b) pass the real `input` through `redactValue` (secrets are still scrubbed) so typed text is judged, at the cost of sending typed content to the Background/medium model; (c) pass the real text only for tools that opt in. Recommendation: (b) or (c) for the browser, since typing is the one place an injected page can dictate content; iMessage bodies are behind the send floor and never reach the classifier either way.

### Architecture rule

Core still names coding and other features: `prompt.ts` (Claude Code, the `code` tool), `http.ts` and `agents.ts` (`codeRunsOn`, `codingEngine`), `tasks.ts` (`claude-code:` handles), `approvals.ts` (`EnterWorktree`, `claude_code.`), and `loop.ts` (heartbeat, routines, jobs, memory, `todo_write`, mac and box tools). `coreimports.test.ts` only matches imports and `=== 'id'`, so prefixes, regexes and prose pass.

## Not checked

- No e2e ran: Electron's sandbox cannot start on the audit machine (Ubuntu 24.04, no AppArmor profile), so the coding tab fixes have unit tests only and no `e2e/pr` spec.
- `worktreefiles.ts`, `Files.tsx`, `CodeDiff.tsx`, the terminal views and the settings cards were skimmed or not read.
- Provider behaviour claims (400 wording, header timing, ping frames) were not reproduced against a real API.
