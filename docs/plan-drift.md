# Plan drift: why the todo list stops matching the work

Owner report (Bot "Schoolwork", 2026-11-18): a plan "0 of 3 done" with step 1 "Not finished" while the Bot kept working, a worker running, and an owner message in the middle. Findings below come from a read-only SQLite backup of the owner's DB (deleted afterwards).

## What happened in the data

One chat, in order:

1. Owner asks for a solutions set. The Bot calls `todo_write` once (a in_progress, b and c pending).
2. It starts a background worker (`task`), moves two files to Trash (step c's work) and ends the turn ("research is still running"). The loop's plan nudge fired once; the Bot answered with text and no `todo_write`. The nudge is capped at one per turn.
3. Owner: "the problem set is in the pdf link". This was not a steer into a run: the run had ended, so it started a new turn. The Bot re-pointed the worker and said so. It did not touch the plan. The worker finished twice and each result woke the Bot in another turn; none touched the plan either.
4. Owner: "why did you not update the todo list". Only then did the Bot call `todo_write` (a completed, b in_progress).

Counts: `todo_write` calls by the main Bot: 1 before the owner asked, 1 after. The subagent had its own plan (own `sub:` session, all three steps completed): never linked to the parent's.

## Root causes

1. **Statuses only move when the model sends the list, and nothing reminds it in later turns (plumbing).** Every new message calls `clearCheckpoint` (loop.ts), so a later turn has no checkpoint and no `turn.planEntryId`; the end-of-turn plan nudge needs both, so it never fires outside the turn that wrote the plan. Owner messages, steers and worker wakes all start such turns. The model sees its old `todo_write` only as history.
2. **A worker's finish never reaches the step it was doing (plumbing).** Tasks have no link to plan steps, and the wake message (source `task`) gets no plugin `notes`.
3. **A steer gives no cue to revise the plan (plumbing).** `steerplan` only reports the owner's own plan edits.
4. **"Not finished" was a UI guess.** The dock and card show any `in_progress` step as "Not finished" whenever the Bot is idle, even while its worker runs. It was not a reset: Stop was never pressed, `onInterrupt` never ran.
5. **Stop could be undone (found while testing).** `onInterrupt` parked the running step on the card only; the step boundary that still follows a Stop repainted the card from the checkpoint and put it back on the spinner.
6. **No duplicate plan card was found.** `todo_write` already updates the open card in place (one plan entry for the chat in the data). The second card-like thing was the "Partly done / Not done" hand-off card built from the same stale statuses (removed by #1017).

Model behaviour that remains: deciding when a step is done, and sending `todo_write` when reminded. The fixes make forgetting rarer and wrong less visible, but cannot force a call.

## Fixes (all through hooks, no change to loop.ts)

- New generic hook `taskEvent` (plugins/types.ts, called from `tasks.ts`): a task started/finished/failed/cancelled/stalled; a returned line rides on the wake message.
- `steerplan` uses it: a subagent started while a step is in_progress is linked to that step (follow-ups to the same worker keep it). When it finishes or fails, the step becomes completed (with a short result) or failed, only if still in_progress, and the wake message says so and asks the Bot to correct it if wrong.
- `steerplan.onSteer` + `stepBoundary`: an owner message that steers a run adds one `<plan-check>` note at the next boundary: the plan as it stands and "revise with todo_write".
- `steerplan.notes`: a new owner turn gets an `<open-plan>` reminder while the chat's newest card (under a day old, not a replan proposal) has pending or in_progress steps. It rides on the new message, so the cached prefix is untouched; about 15 steps at most, 100 characters each. Skipped when the owner's own plan edits already carry the plan.
- `onInterrupt` also parks the step in the checkpoint.
- The dock and plan card no longer call an in_progress step "Not finished" while a worker for the chat is running.

Composition with nudges: no new loop nudge. The reminders ride on messages and boundaries, so they cannot stack with the loop's `recover`, `promise` and `plan` nudges, which each `continue` after one note.

Not done: an LLM reconciler (not needed so far), a `step` parameter on `task`, and an end-of-turn nudge for turns that did not write the plan.

## Follow-up (2026-12-27): keeping the list current through the work

Rule for everything below: a status moves only when the Bot or engine writes it (or, as before, when a worker linked to a step ends). A turn ending, a session stopping, a tool or job succeeding, and rounds passing never complete a step.

Bot chat (`steerplan`; the loop only gained the generic hook `wakeNotes`):

- `stepBoundary` counts tool rounds since the open plan last changed. After 6 unchanged rounds the Bot gets one `<plan-check>` note, the next after 12 more, then after 24: three a turn at most. A `todo_write` or an owner edit starts the count again. It also covers a later turn that works on an earlier turn's plan. Left out when another plan note goes with the same boundary. Not for a plan the owner stopped, until the Bot writes it again or a retry or replan carries it on; a Bot that takes a stopped plan up without writing it is only reminded at the start of the owner's next turn. A side turn ("Send as new request") is neither counted nor asked.
- `wakeNotes` (new hook, plugins/types.ts): like `notes`, for a turn that starts because background work ended or stalled. With the plan open it adds an `<open-plan>` reminder, after a job or worker finished, failed or stalled and after a coding session of the Bot finished, failed or was stopped. The sender says so (`reportsWork` on `sendPrompt`), because other messages start a task turn too and the reminder does not fit them: the owner's Retry of a failed job ("call it again and do nothing else"), an app notice, a coding session that waits on the owner, news about its pull request. Not for a plan the owner stopped. No status changes. The list is made when that turn begins: a result often waits behind the running turn, and a list from when the job ended would show steps the Bot has finished since (sent back, it opened a second card). For the same reason the `<plan-update>` line of a worker with its own step no longer carries the list.
- Cost: each note lists the unfinished steps only, running ones first, five lines of 80 characters at most. That is about 110 tokens for a four-step plan and under 200 for the longest. They ride on the newest message, so the cached prefix is untouched, and they stay in the history like any tool result.

Coding sessions (Claude Code, Codex, ACP):

- One reader, `codeChecklist` in `packages/protocol/src/codeChecklist.ts`, is used by the tab and the hand-off digest (`openTodos` did not see TaskCreate / TaskUpdate lists).
- A call that failed changed nothing: a TaskCreate, TaskUpdate or TodoWrite whose result is an error is skipped.
- `capEventInput` keeps TaskCreate / TaskUpdate inputs as objects. A description over 2 KB used to turn the input into a string, and the task never reached the list.
- A long session's log drops old tool calls (`eventcap.ts`). The calls the list is built from (`codeChecklistCalls`: the latest whole list, or the task calls since) stay, so a reopened session shows the same list and later updates still find their task. A list that was already cut cannot be brought back.
- Task numbers only go up within one conversation. A create whose number is not above one that was already given is the start of a new conversation (after /clear, or a rewind to the start), and the list starts again with it, gaps in the old numbers or not.
- With no turn, ask or agent running, an item left in progress reads "Not finished: ..." in the tab. It stays in progress in the data. The tab asks the status its header shows (`statusOf`), not the stored phase, which is `running` for every live session: one the owner opened stays live between turns, and after a turn that failed or was stopped.

Still not done: an end-of-turn reminder for a short turn (under 6 rounds) that never wrote the plan (the turn starts with `<open-plan>`, nothing asks at its end); the iOS app was not looked at.
