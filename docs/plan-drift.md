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
