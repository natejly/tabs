# Failure follow-up

Plugin `packages/server/src/plugins/failures/`. It keeps a failed reply, background job or coding session in view until it is fixed, dismissed or cancelled. Nothing in core knows about it; it listens on manifest hooks.

## What it hears

| Source | Hook | Issue id |
|---|---|---|
| A turn in a Bot's own chat ended on an error card (thrown failure, halt, refusal, cut-off) | `turnFailed` (generic, added for this; fired by `loop.ts` after the card is posted) | `turn:<agentId>:<sessionId>` |
| A background job failed (shell, build, subagent) | `taskEvent` `failed` | `task:<agentId>:<handle or hash of kind, name, folder>` |
| A coding session failed | `taskEvent` `failed` with a `claude-code:` handle | same, kind `coding` |

One issue per failing thing: a repeat adds to its count. The same event twice changes nothing (`seen`). Issues live in the `failure_issues` collection, so a restart keeps them.

Not tracked here: routine runs (the routines plugin has its own failure cards, `routines/failures.ts`), turns in a thread another plugin drives (crews, missions), and stalled jobs.

## Diagnosis (`classify.ts`)

Each failure gets a cause, one sentence of why, one of what next, and a retry rule:

- `auto`: overloaded, dropped connection, timeout, rate limit. Tabs may run it again by itself.
- `owner`: sign-in rejected, missing model setting, spending cap, plan limit, provider refusal, internal error, a job that exited with an error, was killed or was cut by a restart. Safe to run again, but only on the owner's tap.
- `never`: a denial or an unanswered approval, a model refusal, a cut-off reply, a Bot stopped for going in circles.

A denial or a cap in a job's report wins over any provider error text in the same report.

## What Tabs retries by itself

Only where the model call is the only thing repeated:

- **A turn**: `ctx.loop.retryUnanswered(agentId, source, history)`. It runs only when the chat's history ends with the unanswered message and is exactly as long as when it failed, the Bot is idle and Stop all is off. Finished tools are not run again. The turn goes through the normal loop, so gates, approvals, budgets and the unattended-model rule all apply. Waits: 30 s, 2 min, 10 min, then no more.
- **A coding session** whose provider kept failing after the runner's own five tries: a "continue" message through `ctx.plugins.call('claude-code', 'continueSession', ...)` (the coding plugin's `serve` hook), so the runner runs with its own ctx and its own checks (plugin on, Stop all, memory, one worker per worktree). This plugin declares no capabilities. Waits: 2 min, 10 min, 30 min, then no more.
- **A background job: never.** It may have sent or changed something before it failed. Its Bot is woken with the failure as before; from the second failure of the same job the wake carries a line telling the Bot not to start it again unchanged. The owner's card offers "Have the Bot look into it".

No automatic retry under "Ask first" (`autonomy: careful`), under Stop all, after Stop all or Stop on that Bot (`noAuto` stays set), when the Bot's model cannot run unattended, or when the planned time is more than 30 minutes past (the app was off, the Bot was busy).

## Cancelled work

- Stop on the chat (`onInterrupt`), Start fresh (`onChatCut`), a cancelled job, a stopped or archived coding session: the issue becomes `cancelled`. No retry, no card, no reminder.
- A turn that failed with `halted` (Stop all) is not recorded at all.

## What the owner sees

- While a retry is planned: only the chat's own error line, and a notice line when the retry starts.
- Once Tabs will not retry (or never would): one notice card in the Bot's chat (`ctx.inbox.publish`, id `failure:<issue id>`) and one phone push. The text is cause, count of failures and automatic retries, and the next step. Buttons: Try again (only where running it again repeats nothing), Have the Bot look into it (jobs and sessions), Open Settings (sign-in and model causes), Remind me in 1 hour, Remind me tomorrow, Dismiss.
- A job's card waits 10 minutes: the Bot is woken first, and its turn about the job closes the issue unless that turn ended partial or blocked.
- Reminders after 1 h, 4 h, 24 h and 72 h (a fresh card and a push each), then none; the card stays open.
- Snooze holds reminders until its time. Dismiss closes it; the same thing failing again later is a new issue.
- Resolved (a later good turn, the job finishing, the session's turn ending): the card closes and the push is cleared.

`GET /api/failures` lists open issues and those closed in the last day. `POST /api/failures/:id/(retry|investigate|snooze|snooze-day|dismiss)` are the same buttons.

## Restart

The issue is saved before its card and push go out, so a crash in between loses one reminder and never sends two. At boot `inbox.reconcile` returns the cards of issues that are still open (same id and reminder number, so they update in place). An issue left `retrying` by a crash is not retried again: it goes back to open with `noAuto` and the owner is told. Crash recovery (`plugins/recovery`) still owns resuming the turn that was in flight.

## Tests

`plugins/failures/failures.test.ts`.
