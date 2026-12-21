# loop-turns verified (wt-graph fcaede318), read-only, nothing executed

Confirmed (traced in code): 01, 02, 05, 06, 07, 08, 10, 11, 12, 14, V1
Uncertain: 03 (low, needs crash during overlapping turns), 04 (microtask race vs plugins.start), 13 (can owner type into a mission thread?)
Refuted: 09 (Stop's interrupt() aborts the running routine/task turn before the send lands, so the preempt branch at loop.ts:550 sees an aborted run and skips; only a turn that starts between Stop and the send reaches it)

- 01 confirmed: Loop.queued edit/remove/cancel (loop.ts:876-894) never call steerRead; abortSteer (658) set steerPending/cutPending. Fix as the finder says. Test: midturn.test.ts, send a steer, remove it, run a steer-aware tool, assert steerSignal not aborted.
- 02 confirmed: loop.ts:1798-1807, steers placed in history then endsTurn returns '(done)'. Fix `!steers.length &&` on the endsTurn check. Test: pending steer + endsTurn tool, assert one more model round.
- 03 uncertain: marker is per agent (loop.ts:1260/1328). Settle with a test running two threads of one Bot, ending one, and reading interruptedOf.
- 04 uncertain: tasks.recover (tasks.ts:172) wakes via sendPrompt -> place() -> immediate drain (621), ungated; whether the model call precedes plugins.start() depends on awaits. Test: running subagent task row + plugin whose migrate takes 50 ms, assert no model call before start.
- 05 confirmed: carry (loop.ts:553) is routine/task only; agent priority 2 turn is aborted, afterTurn skipped (1186). Resume branch (1156) no afterTurn: not traced further.
- 06 confirmed: dismissEntry only sets journal; inflight marker kept; holdResume (recovery/index.ts:69) treats dismissed as resumes=0 and auto=true. Test: dismiss a turn entry, call loop.resume() again, assert no run.
- 07 confirmed (code): resume at loop.ts:1156 passes no plain, so pro is set at 1494.
- 08 confirmed (code): finally at 1188-1199 runs steerRead and flushMerges unguarded by detached(); flushMerges (740) uses msgs.append directly.
- 10 confirmed: queue saved at 805, marker set 1260, user row appended 1312 after awaited recall/notes; interruptedOf then sees last=assistant.
- 11 confirmed (text gap, low). 12 confirmed: perTool counts poll tools (stuck.ts:36), halt text hardcoded loop.ts:1777; default 60 rounds cannot trigger. 14 confirmed: nudges at 1698-1730 precede late steer at 1732.
- 13 uncertain: onSteer uses agent.currentSessionId (loop.ts:675).
- V1 (new, medium): cancelling a steer bubble (queued(..., 'cancel'), loop.ts:892-894) marks it Not sent but never calls approvals.withdrawSteer; approvals.steers (approvals.ts:661) keeps it, so the turn's next approval card is auto-skipped with a note carrying the cancelled text (approvals.ts:572, 687-689) and the model reads words the owner cancelled. Fix: call withdrawSteer (and the steerRead from 01) in the cancel branch. Test: steer, cancel, trigger a gated call, assert card is not skipped.

Spot checks of "sound": Messages.repair at runTurn start with recorded() reuse holds (transcript.ts:340, loop.ts:1249). "Detached turn cannot append" holds for put() but flushMerges and the seed/merge appends (loop.ts:717,738,741) bypass it (see 08).
