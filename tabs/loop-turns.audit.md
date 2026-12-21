# Tabs audit: agent loop (turns, tool execution, steering, stop, recovery)

Checkout: `/Users/natejly/Desktop/personal-agent/wt-graph` at `origin/build` fcaede318 (2026-12-13).
Method: read-only code reading plus graphify lookups. No tests, builds or app runs, so every finding below is reasoned from code and none was reproduced.
Paths are relative to the checkout. Line numbers are for this commit.

None of the five open PRs (#1512, #1513, #1517, #1518, #1519) touches `loop.ts`, `toolpipeline.ts`, `stuck.ts`, `tasks.ts`, `checkpoint.ts`, `ctx.ts`, `transcript.ts`, `approvals.ts` or the `recovery`, `steerack`, `steerplan`, `core` plugins, so none of these findings is fixed by one.

## Summary

| Id | Severity | Kind | Where | What |
|---|---|---|---|---|
| loop-turns-01 | medium | bug | `packages/server/src/loop.ts:879` | Withdrawing the only pending steer leaves `steerPending` set for the rest of the turn |
| loop-turns-02 | medium | bug | `packages/server/src/loop.ts:1807` | A steer taken at an `endsTurn` tool round is consumed but never answered |
| loop-turns-03 | medium | reliability | `packages/server/src/loop.ts:1239` | The crash-recovery marker is per Bot, but turns run per thread |
| loop-turns-04 | medium | reliability | `packages/server/src/loop.ts:621` | Boot-time task wakes start a turn before plugins start |
| loop-turns-05 | medium | bug | `packages/server/src/loop.ts:553` | An owner message that preempts a Bot-to-Bot turn drops the colleague's request |
| loop-turns-06 | medium | bug | `packages/server/src/plugins/recovery/index.ts:69` | A dismissed interrupted turn comes back on a later boot |
| loop-turns-07 | low | ux | `packages/server/src/loop.ts:1156` | An auto-resumed owner turn is shown as a proactive background turn |
| loop-turns-08 | low | bug | `packages/server/src/loop.ts:1194` | A detached run's late return writes into the newer run's chat |
| loop-turns-09 | low | bug | `packages/server/src/loop.ts:590` | A Stop that races its own send loses the preempted turn and its queue |
| loop-turns-10 | low | reliability | `packages/server/src/loop.ts:1312` | A message taken off the queue is not durable until its history row is written |
| loop-turns-11 | low | reliability | `packages/server/src/loop.ts:1249` | "Interrupted by restart" does not warn that the call may have run |
| loop-turns-12 | low | bug | `packages/server/src/stuck.ts:8` | The per-tool cap ignores the configured round limit and mislabels the stop |
| loop-turns-13 | low | bug | `packages/server/src/loop.ts:675` | `onSteer` hooks get the Bot's open chat, not the steered thread |
| loop-turns-14 | low | bug | `packages/server/src/loop.ts:1718` | Reply-end nudges run before a pending steer is read |

## Findings

### loop-turns-01: withdrawing the only pending steer leaves `steerPending` set (medium, bug, confidence high)

`packages/server/src/loop.ts:879` (also `:892` for Cancel, `:844`, `:2118`).

- **Scenario.** The owner types into a running turn, then uses Edit, Remove or Cancel on the waiting bubble before the Bot reads it (`POST /api/queued/:messageId` → `Loop.queued`). The edit/remove branch (876-887) and the cancel path (892-894) take the message out of the queue but never call `steerRead`. `takeSteers` returns early at 844 when no steer is left, so `steerContent` (which calls `steerRead` at 853) is never reached. `steerPending` stays set until the turn ends (1190).
- **Effect.** Every later tool call in that turn starts with `steerSignal` already aborted (2118). `code` waits return at once with "The owner sent a message; stopping the wait." (`plugins/claude-code/tools.ts:192`) and foreground `task` calls detach to the background (`tools/task.ts:189`), though no message will arrive. A Bot supervising a coding session repeats wait → instant return each round until the round limit. If the steer had been sent with Send now during a tool, `cutPending` also stays: the next model request is aborted at its start (1571) and "(Continue.)" is appended.
- **Why tests miss it.** `midturn.test.ts:256` withdraws `s2` and `s3` but leaves `s1`, which is delivered and clears the flag. No test withdraws the last steer and then runs a steer-aware tool.
- **Smallest fix.** In `Loop.queued`, after either splice: `if (!run.queue.some((q) => q.steer)) this.steerRead(run.sid)`.

### loop-turns-02: a steer taken at an `endsTurn` tool round is never answered (medium, bug, confidence high)

`packages/server/src/loop.ts:1807`.

- **Scenario.** A Bot is in Plan mode. The owner types "also cover the migration" while the model is writing or running `submit_plan` (the same holds for the missions and crew `endsTurn` tools). At the tool boundary, line 1798 removes the steer from the queue, marks its bubble delivered and appends it to history with the tool results. Line 1807 then sees an `endsTurn` tool, appends "(done)" and returns.
- **Effect.** No model round reads the message. The bubble looks delivered, there is no reply and nothing is queued. The same shape exists when a denial halt (1821) follows a boundary that took steers.
- **Why tests miss it.** Steer tests use ordinary tools. `widgets.test.ts:434` only asserts `def.endsTurn === true`.
- **Smallest fix.** `if (!steers.length && uses.some(... endsTurn ...))`, mirroring `awaiting = !steers.length && ...` at 1800, so the turn takes one more round to answer the owner.

### loop-turns-03: the crash-recovery marker is per Bot, but turns run per thread (medium, reliability, confidence medium)

`packages/server/src/loop.ts:1239` (written 1260, cleared 1328, read 1123; also `approvals.ts` `reviveable` and `plugins/recovery/sync.ts:31`).

- **Scenario.** A Bot runs a mission step in its own thread (`plugins/missions/runner.ts:133` sends with `sessionId: tid`; the loop keeps one Run per thread) while the owner's turn runs in the Bot's main chat. Both turns write the same kv key `inflight:<agentId>` and each clears it in its `finally`.
  - The step turn ends first: the marker is cleared while the main turn still runs. If the app then quits or crashes, `interruptedOf` finds no marker, so the main turn is neither resumed nor announced.
  - Crash with both running: the marker holds whichever turn wrote last. If that is the thread, `f.session !== agent.currentSessionId`, so nothing resumes, and `approvals.reviveable` refuses to restore the main chat's pending approval card.
- **Why tests miss it.** Resume and recover tests set the marker by hand for one session. `loop.detach.test.ts:39` covers two threads for preemption only.
- **Smallest fix.** Key the marker by session (`inflight:<agentId>:<sessionId>`, or one JSON map per Bot) and read it that way in `interruptedOf`, `touchInflight`, `approvals.reviveable` and the recovery plugin.
- **Confidence note.** The code path is certain. It needs a thread turn to overlap a main-chat turn of the same Bot.

### loop-turns-04: boot-time task wakes start a turn before plugins start (medium, reliability, confidence medium)

`packages/server/src/loop.ts:621` (trigger: `packages/server/src/ctx.ts:158`).

- **Scenario.** A Bot on a plugin-provided model (Claude plan, Cursor or Grok CLI) had a subagent or background shell job running, and no turn in flight, when the server restarted. `ctx.ts:158` runs `tasks.recover()`, which closes the task and calls `loop.sendPrompt({ initiator: 'task' })` (`tasks.ts:172`, `:295`). No Run exists for the Bot, so `place()` creates one and starts its drain at once (621). The turn reaches `ctx.claude.stream` during the awaited plugin `migrate` loop, before `ctx.plugins.start()` (`ctx.ts:177`) registers the client (`plugins/claude-plan/index.ts:33`).
- **Effect.** `providers/router.ts:27` throws "Turn on Claude plan in Settings → Models first.", shown as an error card. The job's result turn is spent: its text stays in history unanswered. For API-key models the turn runs, but against plugins that have not started.
- **Why tests miss it.** `resume.test.ts:308` covers `holdResumes()` for `loop.resume()` only. Commit 762713c1f fixed this exact failure for resumed turns and left new Runs ungated.
- **Smallest fix.** In `place()` (and `resumeHeld`): `run.done = this.bootGate ? this.bootGate.then(() => this.drain(agent.id, run)) : this.drain(agent.id, run)`.
- **Confidence note.** Ordering is inferred from the code and from that commit's description; it was not run.

### loop-turns-05: an owner message that preempts a Bot-to-Bot turn drops the colleague's request (medium, bug, confidence medium)

`packages/server/src/loop.ts:553` (also `:1156`, `:1186`).

- **Scenario.** Bot A calls `message_bot { to: B, replyTo: 'me' }`. B starts the turn (source `agent`, priority 2). The owner sends B a message: line 550 preempts the turn, and line 553 carries only `routine` and `task` turns, so the agent turn is aborted and never re-run. `afterTurn` is skipped on abort (1186), so the agents plugin's `turnDone` → `completeExchange` never runs.
- **Effect.** A gets neither a reply nor a failure. A delegated call (`waitReply`, `plugins/agents/botmsg.ts:23`) polls until the 10-minute tool deadline.
- **Related path.** The resume branch (1156) never calls `afterTurn`. A Bot-to-Bot turn interrupted by a restart is resumed and answered, but the answer is not handed back to the sender.
- **Why tests miss it.** Preempt tests cover routine (`proactive.test.ts:73`, `steer.test.ts:342`) and task (`steer.test.ts:363`) turns. `steer.test.ts:678` covers the opposite direction.
- **Smallest fix.** Include `agent` in the carry at 553 so the turn re-runs after the owner's. For resumes, persist `from` in the inflight marker, or mark the exchange failed when the turn is aborted.
- **Confidence note.** The path is certain. Whether dropping agent turns was intended is not documented; the comment at 548 lists only routine, heartbeat and task.

### loop-turns-06: a dismissed interrupted turn comes back on a later boot (medium, bug, confidence high)

`packages/server/src/plugins/recovery/index.ts:69` (also `plugins/recovery/resume.ts:60`, `loop.ts:1103`).

- **Scenario, auto-resume (the default).** A turn crashes the server twice. The cap (`MAX_AUTO_RESUMES` 2) holds it on the third boot and the owner dismisses it. `dismissEntry` only sets the journal status; `inflight:<agentId>` stays. On the next boot `holdResume` reads status `dismissed`, resets `resumes` to 0, computes `auto = true` and returns `false`, so `loop.resume()` re-runs the turn the owner dismissed, which is also the turn that crash-looped.
- **Scenario, ask or careful.** `holdResume` returns `true` on every boot, so `loop.ts:1103` adds another stored "…interrupted and is waiting for you" notice each time, while the recovery list shows nothing to act on (`itemsOf` lists only `interrupted`). A held turn the owner has not touched also gets one more stored notice per boot.
- **Why tests miss it.** Recovery tests cover hold, the cap and the owner's Resume. None dismisses and boots again.
- **Smallest fix.** When a `turn` entry is dismissed, clear the loop's marker (`kvSet(ctx.db, 'inflight:<agentId>', '')`), so the loop forgets the turn.

### loop-turns-07: an auto-resumed owner turn is shown as a proactive background turn (low, ux, confidence high)

`packages/server/src/loop.ts:1156` (effect at `:1494`).

- **Scenario.** The owner asks something at 22:30 and the app restarts mid-turn. Auto-resume runs the turn with source `task` (E30, an accepted decision), but passes neither `plain` nor `why`, so `pro` is set in `converse`.
- **Effect.** The answer does not stream, it carries the badge "A background task finished", and outside active hours `proactiveExtras` marks it held: no sidebar preview, and it is listed again in the next digest. The empty-reply nudge is off and `NO_REPLY` is silent.
- **Why tests miss it.** `gatecore.test.ts:247` asserts only the source the gate sees. Resume tests assert history text.
- **Smallest fix.** Remember that the interrupted turn was the owner's and pass `{ plain: true }` at 1156, keeping source `task` for the gate.

### loop-turns-08: a detached run's late return writes into the newer run's chat (low, bug, confidence medium)

`packages/server/src/loop.ts:1194` (also `:1190`, `:1199`).

- **Scenario.** The owner runs a side request during a main turn; it finishes and its exchange waits in `run.merges`. The owner presses Stop, and the turn hangs for more than 10 s on something that ignores the abort (a hook or a CLI model client). A new message detaches the run (`unwind`, 630-641) and starts a new one. When the old `runTurn` finally returns, the `finally` blocks at 1188-1196 and 1199 run `steerRead(sid)` and `flushMerges(run)` without the `detached()` guard used on the lines right after.
- **Effect.** The side exchange is appended to the session while the new turn is mid-flight, between an assistant `tool_use` and its `tool_result` if tools are running. `Messages.repair` (`transcript.ts:339`) inspects only the last message, so the Anthropic API rejects every later request in that chat. `steerRead` also clears `steerPending` and `cutPending` that belong to the new run.
- **Why tests miss it.** `steer.test.ts:412` and `loop.detach.test.ts` cover `put()` and the marker for a detached run, not merges or steer flags.
- **Smallest fix.** Guard both calls with `!detached()`, and hand `run.merges` to the newer run when detached.

### loop-turns-09: a Stop that races its own send loses the preempted turn and its queue (low, bug, confidence high for the path)

`packages/server/src/loop.ts:590` (preempt at `:550-555`).

- **Scenario.** A routine or task-result turn is running. The owner sends a message and presses Stop before the send reaches the server (`stoppedIds`). `sendPrompt` still preempts: it aborts the running turn and splices its queue into `carry`. Line 590 then returns without calling `place()`.
- **Effect.** The re-run of the preempted turn and every queued follower (for example a finished subagent's result) are dropped, without the "A result arrived while the Bot was stopped" notice that `interrupt()` gives.
- **Why tests miss it.** `steer.test.ts:859` runs stop-before-send with nothing else running.
- **Smallest fix.** Add `&& !stoppedEarly` to the preempt condition at 550.

### loop-turns-10: a message taken off the queue is not durable until its history row is written (low, reliability, confidence medium)

`packages/server/src/loop.ts:1312` (queue saved without it at `:805`).

- **Scenario.** `next()` shifts the message and saves `queue:<agentId>` without it. `runTurn` then awaits plugin notes, attachment reads, `buildSystem` and autorecall (up to about 1.8 s for recall alone) before line 1312 appends the user message. The app quits or crashes in that window.
- **Effect.** At boot the queue is empty and `interruptedOf` sees the previous assistant reply as the last message, so nothing resumes and no notice is posted. The bubble is not marked queued or steering, so the "Not sent" sweep (1108) skips it. The owner's message sits in the chat with no reply.
- **Why tests miss it.** Recovery tests seed history that already ends with the user message.
- **Smallest fix.** Keep the taken message in the persisted queue until line 1312 has run, and at boot drop restored entries whose `<msg id="…"/>` is already in history.

### loop-turns-11: "Interrupted by restart" does not warn that the call may have run (low, reliability, confidence medium)

`packages/server/src/loop.ts:1249` (also `:1399`, `:1876`).

- **Scenario.** A call that needed no card (policy allow, standing grant, Skip permissions, the Mac chat grant) is mid-run when the server dies, for example `box_shell` running `git push`. `approvals.recover` marks its card cancelled, and `repair`, `recorded` and `settledCall` give the model "Interrupted by restart".
- **Effect.** The auto-resumed turn has no hint that the command may have completed and is likely to run it again. The Stop path says "It may have partially run; check the current state before retrying" (`INTERRUPTED_RAN`, 183) and approved calls get `OUTCOME_UNKNOWN` (`approvals.ts:178`). This path gets neither.
- **Why tests miss it.** Resume tests assert that finished calls are not repeated, not what a mid-run call is told.
- **Smallest fix.** Change the text at the three sites to say the call was running and may have partly or fully run, and to check state before retrying.
- **Confidence note.** The wording is certain; that the model repeats the call is inferred.

### loop-turns-12: the per-tool cap ignores the configured round limit and mislabels the stop (low, bug, confidence high)

`packages/server/src/stuck.ts:8` (halt message at `packages/server/src/loop.ts:1777`).

- **Scenario.** The owner raises the tool-round limit above 60 (the setting allows 200) for long browser or coding runs. A turn that uses one tool every round (the single `browser` or `computer` action tool, `box_shell`, or `code` waits, since poll tools count too) is halted at its 60th such round by `capHalt`.
- **Effect.** The card reads "Stopped: the Bot repeated the same action" (code `loop_detected`) though every call differed, and there is no "Say continue" notice as a round-limit stop gives. At the default limit the cap cannot halt (59 tool rounds), but `capNote` still tells the model at round 40 to "step back: change your approach" in a healthy long run.
- **Why tests miss it.** `stuck.test.ts` exercises the cap in isolation. No test sets `maxRounds` above `capHalt`.
- **Smallest fix.** Scale `capNote` and `capHalt` from the turn's `maxRounds` (or skip the cap for poll tools), and give `per_tool_cap` its own stop message.

### loop-turns-13: `onSteer` hooks get the Bot's open chat, not the steered thread (low, bug, confidence medium)

`packages/server/src/loop.ts:675` (callers `:613`, `:915`).

- **Scenario.** A turn runs in a plugin-owned thread whose session is not the Bot's `currentSessionId` (a mission lead or step thread). The owner types into it. `place()` and `sendNow()` call `onSteer(agent, …)`, which passes `sessionId: agent.currentSessionId`.
- **Effect.** `steerack` posts its acknowledgement into the Bot's main chat. `core.skipCards` marks active `ask_owner` and plan cards in the main chat created since that turn's start as Skipped. `steerplan` asks for a plan revision on the wrong session.
- **Why tests miss it.** `steer.test.ts:554` checks the hook only for the Bot's open chat.
- **Smallest fix.** Pass the run's session into `onSteer` and use it for `sessionId`.
- **Confidence note.** The hook wiring is certain. Whether the desktop lets the owner type into a mission thread was not checked.

### loop-turns-14: reply-end nudges run before a pending steer is read (low, bug, confidence high for the ordering)

`packages/server/src/loop.ts:1718` (nudges 1698-1730, steer read at `:1732`).

- **Scenario.** The owner types a plain message while the Bot writes a reply that ends without a tool call. If that reply trips the give-up, recover, promise or open-plan nudge, the loop appends the system note and continues before line 1732 looks for the steer. Example: the reply ends "I'll remove the old branch now." and the owner had typed "wait, keep it".
- **Effect.** The promise nudge tells the model to "make the call now". An ungated call runs, and the owner's message is delivered only with that call's results.
- **Why tests miss it.** `steer.test.ts:236` uses a reply that trips no nudge. Nudge tests have no steer.
- **Smallest fix.** Read the late steer before the nudges and continue with the owner's message when there is one.

## Checked and found sound

- `tool_use` / `tool_result` pairing on every exit of a tool round: normal rounds, stuck halt, last round with `toolChoice: none` ignored, Send now skipping undecided calls, `max_tokens` cut-offs, the turn-model hand-off, replay of a call approved after a restart, and Stop mid-tools (each call returns a cancelled result).
- `Messages.repair` runs at the start of every `runTurn` and uses the transcript card's real result for calls that had finished.
- A detached turn cannot append to history (`put()` guard) or clear the newer run's inflight marker.
- Streaming entries are always closed: `BlockStreams.finish` pairs by kind, and `runConversation` sweeps open entries on every exit.
- Stop semantics: nothing queued replays after a Stop, unsent bubbles are marked, one notice per chat, dropped task results are announced, and a Stop that beats its send is honoured within the 60 s TTL.
- Queue persistence and restore: messages restore into the chat they were sent in, steers become normal messages, orphan waiting bubbles are marked Not sent.
- Messages that waited behind a turn merge into one turn with each ask kept distinct.
- Boot order: streaming entries closed, approvals recovered, resumed runs registered before `tasks.recover`, resumed drains gated until plugins start.
- Model-call retries: `withGuards` retries only before the first output; the loop resumes one mid-stream transient failure per turn and never with a `tool_use` in flight (accepted and tested).
- Context overflow and oversized-image retries are bounded to one each.
- Budget and halt checks run before each model call and surface as error cards; `budget.hardStop` defaults to on.
- Tool deadline (10 min, re-armed while an approval card is pending) and the abort race: a turn never waits on a tool that ignores its signal.
- Steer-declined and expired approval cards do not count toward the denial stop.
- An empty assistant message stored for a non-owner turn is dropped by `forAnthropic` before the request, so it cannot poison later requests.
- The repeat and alternation ladders in `stuck.ts` count rounds, not parallel calls, and poll tools are exempt from repeats.
- Plugin hooks called from the loop (`turnRoute`, `notes`, `onSteer`, `onInterrupt`, `turnEnd`, `runEvent`, `outcomeHints`, `stepBoundary`) are isolated so a throwing plugin does not fail a turn.
- `steerack` posts only while the Bot is still busy, aborts its model call at 2.5 s and never blocks the steer.
- `steerplan` releases a paused boundary on Stop and clears a stale pause at turn end.
- Shutdown does not clear the inflight marker, so a quit mid-turn is resumed at the next boot, as designed.
- E30 (an auto-resumed owner turn runs as `task`) is an accepted decision and is tested; only its side effect is reported (loop-turns-07).

## Not covered

- Nothing was executed: no tests, no server, no model calls. Timing-dependent findings (04, 08, 10) are reasoned from code only.
- Test bodies: test names were read for all loop, midturn, steer, concurrency, stuck, stopnudge and resume tests, but only a few bodies (midturn edit/remove, resume boot gate, gatecore E30).
- `plugins/core` beyond `index.ts`, `widgets.ts`, `fold.ts` and `notice.ts` (not `ctxindex.ts`, `react.ts`, `connect.ts`, `guide.ts`, `sections.ts`, skill files).
- `plugins/steerplan/steer.ts` (apply, replan and proposal logic); only `index.ts` was read.
- `plugins/recovery` handling of coding sessions, routines and sleep reconcile; only the turn paths were followed.
- The body of `approvals.gate`, Auto mode vetting and vault resolution.
- Provider clients beyond `withGuards`: the OpenAI and Fireworks wire, and the Claude plan and CLI clients' interrupt behaviour.
- Outside documentation was not consulted (no network use), so Anthropic API behaviour (adjacency of tool results, merging of same-role turns) is from prior knowledge.
- Subagent internals in `tools/task.ts` beyond `steerSignal`, crew and thread-driver turns, and the missions runner beyond its `sendPrompt` calls.
- Context management: compaction, `guardContext`, `foldMessages`, image pruning.
- `usage.ts` price accounting, `runIsolated` routine runs and most of `runHeartbeat`.
- Desktop and iOS rendering of queued, steering, unsent and held entries.
