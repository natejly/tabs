# Failure follow-up

Plugin `packages/server/src/plugins/failures/`. It keeps a failed reply, background job or coding session in view until it is fixed, dismissed or cancelled. Nothing in core knows about it; it listens on manifest hooks.

## What it hears

| Source | Hook | Issue id |
|---|---|---|
| A turn in a Bot's own chat ended on an error card (thrown failure, halt, refusal, cut-off) | `turnFailed` (generic, added for this; fired by `loop.ts` after the card is posted) | `turn:<agentId>:<sessionId>` |
| A background job failed (shell, build, subagent) | `taskEvent` `failed` | `task:<agentId>:<handle or hash of kind, name, folder>` |
| A coding session failed: its process ended, or a turn ended in an error and the process stayed up | `taskEvent` `failed` with a `claude-code:` handle; the second carries `turn` (`ctx.tasks.turnFailed`), and the task's row stays open | same, kind `coding` |

A chat's issue is settled by a later good turn of that chat itself (`turnDone` names the session, `TurnDone.sessionId`):

- **The owner's message failed** (`Issue.asked`): only a turn that read a later message of theirs settles it, the one that started the turn or one typed into it while it ran (`TurnDone.read`). The wake for a finished worker or job, a hidden reaction turn and another Bot's message run in the same chat but are about something else, so they leave it open. Words a plugin sends for the owner (a home widget's button) settle only such words.
- "Later" is after the failed message, because the chat's next turn has its words in front of it. A parallel request ("Send as new request") was seen by no other turn, so there it is after the failure.
- **A background turn failed**: any later good turn settles it.
- **Running the owner's message again** settles it when the Bot answers: words, a question card (`ToolDef.awaitsOwner`), a tool that is the whole reply or leaves nothing to say, such as a reaction (`ToolDef.endsTurn`, `ToolDef.quietAfter`), or a `NO_REPLY` it wrote on purpose. An empty reply is no answer, whoever started the run, so the card stays. When the run ended that way without a word or a tool, the chat may not show it, and the card asks them to send the message again. After a tool the loop does say so ("The Bot finished without a reply. What it did is in the cards above; ask it to summarize."), and the card asks them to check first (`Issue.replied`, below). After an empty reply that follows a tool the loop asks the model once more and keeps `(no reply)` in the history for the first one, so that one is looked past and the first reply of the turn with words in it counts (`replyOf`). A reply that the owner's Send now cut is looked past too, whatever it said by then: the turn goes on with what they sent, and the loop's note about the cut (`STEP_CUT`) is not the Bot's words. The same goes for a reply cut by a dropped connection (`PARTIAL_FAILED`), after which the loop asks the model to go on. A turn picked up after a restart is read the same way.
- **Both failed, the background turn last** (an outage does this): running it again puts both messages in front of the model, and nothing tells whether its reply answers the first one. A reply that says something settles the issue when the owner tapped Try again, because they are there and see it (`rerunSettles`). After Tabs' own retry nobody is there, so the issue stays open and the card asks the owner to check that reply, also when it did answer them: one card too many is better than a message lost without a word. A reply of only `NO_REPLY`, or an empty one, settles nothing. Neither does running a background turn again when the message that failed was a parallel request: the chat's history shows that one as dealt with ("(no reply)"), so the model does not take it up.
- **A turn picked up after a restart** reports no `turnDone`, so each pass also looks in the chat's history for the reply to a later message, by the same rules (`answeredLater`).

A turn in another thread of the same Bot (a mission or workflow step), and a request that ran in parallel with the failed message, settle nothing. Neither does a turn that itself ended on an error card, though the loop reports that end too.

Once something else ran in the chat, the loop would refuse to run the failed message again. A planned retry is then dropped, and the card has no Try again and says to send the message again. When the Bot has written something in the chat since the message came or run a tool, in any step of any turn, also of one that then failed (an empty reply or `NO_REPLY` alone is not that; what a "Send as new request" did is not known here, because its steps are not in the chat's history), it may have dealt with the message, which was in front of it, and doing it again could do it twice. So the card says to check the last reply first and to send the message again only if it was not answered (`Issue.replied`). That is looked at on every pass, so when the first turn after the failure was silent and a later one was not, the open card changes its words (without a push) and the reminders say the same.

One issue per failing thing: a repeat adds to its count. The same event twice changes nothing (`seen`). Issues live in the `failure_issues` collection, so a restart keeps them.

A coding session's task row also ends as `finished` each time the runner starts its dead process again (up to five times in one failed run). That does not settle its issue: how the session itself ended is read from its state on the next pass. A session that is idle with an error kept on it counts as failed, not as done: its last turn ended in that error and only its process stayed up. A session that is being started, or that waits for a usage limit to lift or for its computer to come back, counts as still running.

Not tracked here: a worker the Bot waited for (`task` with `background: false`, `ask_bot`), because the Bot gets the error as its tool result and deals with it in the same turn (`taskEvent` carries `told`); routine runs (the routines plugin has its own failure cards, `routines/failures.ts`), turns in a thread another plugin drives (crews, missions), a Bot invited into another Bot's chat with @Name (`TurnFailed.author`: its error line is in the chat, and it says nothing about the reply of the chat's own Bot), stalled jobs, and a coding session that a workflow step or another session started (whoever started it hears how it ended; its issue is closed quietly).

## Diagnosis (`classify.ts`)

Each failure gets a cause, one sentence of why, one of what next, and a retry rule:

- `auto`: overloaded, dropped connection, timeout, rate limit. Tabs may run it again by itself when the owner allows that.
- `owner`: sign-in rejected, missing model setting, plan limit, provider refusal, internal error, a job that exited with an error, was killed or was cut by a restart. Safe to run again, but only on the owner's tap.
- `never`: a denial or an unanswered approval, a model refusal, a cut-off reply, a Bot stopped for going in circles.

A denial or a used-up plan in a report wins over any provider error text in the same report. Only a coding session and a worker call a model, so only their reports are read for provider, plan, sign-in and approval errors. For a shell or build job Tabs knows that it was cut by a restart, was killed or ended with an error, and the card shows the last line it printed (the job's own report, or the end of its log when it ended with only an exit code): a 401, a 429 or "permission denied" there is the command's own.

## Automatic retries: off by default

Settings > General > Background work > **Try failed work again by itself** (`plugins.failures.autoRetry`, owner only, `false` by default). There is no spending cap behind a retry, so the owner decides. With the switch off nothing below runs: the card, the diagnosis, the phone push and Try again are the same.

With it on, only where the model call is the only thing repeated:

- **A turn**: `ctx.loop.retryUnanswered({ agentId, sessionId, source, history })`. It runs only when that chat is still the Bot's open one, its history ends with the unanswered message and is exactly as long as when it failed, the Bot is idle and Stop all is off. Finished tools are not run again. The turn goes through the normal loop, so gates, approvals and the unattended-model rule all apply. An owner's message runs as a background turn, where "Always allow" and grants for one chat do not apply, but its reply is a normal one, and it stays the owner's message through every retry (`TurnFailed.source`), so Try again after a failed retry is an owner turn. A message a plugin wrote on the owner's behalf (`scripted`, a home widget's button for example) stays that too, on every retry, on Try again and after a restart: "Always allow" and the like do not apply to it, so what would have asked still asks. The run starts with every outside source its chat has read, so its sends are gated at least as strictly as in the turn that failed. Waits: 30 s, 2 min, 10 min, then no more.
- **A coding session** whose provider kept failing after the runner's own five tries: `ctx.plugins.call('claude-code', 'continueSession', id)` (below). Waits: 2 min, 10 min, 30 min, then no more.
- **A background job: never.** It may have sent or changed something before it failed. Its Bot is woken with the failure as before; from the second failure of the same job the wake carries a line telling the Bot not to start it again unchanged. The owner's card offers "Have the Bot look into it".

**Skip permissions.** It is the owner's standing setting on the Bot and holds on every kind of turn (`skipSource` in `feel.ts`), so a retried turn of such a Bot also runs without the approval cards that Skip waives (secrets, sends and payments still ask), with nobody there, just as the turn that failed would have. Coding sessions are stricter: one that runs with full access is never continued unattended (below).

What prevents an automatic retry (checked when it is planned, on every pass and when it is due: `mayAuto` here, `unattendedProblem` in the coding plugin):

- the switch is off, or was turned off after the retry was planned;
- Stop all is on, or was used after the failure; Stop on that Bot; Stop on that coding session, even when it had already failed (`noAuto` stays set, so turning things on again does not bring the retry back; a new message of the owner's that fails starts without it);
- Ask first, for everything, for the Bot, or for the coding session;
- the message came from another Bot (its hop count is gone, so two Bots could keep each other going);
- the Bot's model cannot run unattended, or its plan is out of usage;
- the planned time is more than 30 minutes past (the app was off, the Bot was busy).

### Coding sessions (`claude-code/continue.ts`)

`continueSession(id, by?)` takes a session and who asked. The words sent are the server's own and no folder can be named, so a plugin that calls it cannot put anything into the session. Nobody but the owner may continue a session that runs with full access or bypass, is set to Ask first, waits for the owner (an approval, a plan, queued words), was stopped by the owner, was started by a workflow or another session, or runs on a sign-in only the owner may use. All of that is checked again after the sign-in was read. A Stop on the session or Stop all while it is being made ready still ends the start, also while a password manager is being read for it: the runner looks at both right before the process starts (`endedMeanwhile` in `runner.ts`). A session whose process is still up gets the words as its next turn; one without a process is started again. Both the owner's and the automatic path need a session that failed (or is idle after a turn that ended in an error), ran before and is not archived, deleted or settled, and both go through the runner's own checks (plugin on, Stop all, memory, one worker per worktree, bypass at each start).

The owner's Try again on a coding session works on the home device only, like the session's own Resume button.

## Cancelled work

- A coding session that was continued on another engine or moved to another computer (`continuedOn`) is handed on: its issue is `cancelled` ("Continued in another session"). The session it went on in has its own. When that one could not start (its engine or account is gone), no task reports it, so its issue is opened here (`handedOn`), without Try again: it never ran, and its own tab starts it. While it is still being started, the old issue stays.
- Stop on the chat (`onInterrupt`), Start fresh (`onChatCut`), a cancelled job, a stopped, archived or settled coding session: the issue becomes `cancelled`. No retry, no card, no reminder.
- A turn that failed with `halted` (Stop all) is not recorded at all.

## What the owner sees

- While a retry is planned: only the chat's own error line, and a notice line when the retry starts.
- Once Tabs will not retry (or never would): one notice card in the Bot's chat (`ctx.inbox.publish`, id `failure:<issue id>`) and one phone push. The card says cause, count of failures and automatic retries, and the next step. Buttons: Try again (only where running it again repeats nothing), Have the Bot look into it (jobs, and sessions the Bot takes part in), Open Settings (sign-in and model causes), Remind me in 1 hour, Remind me tomorrow, Dismiss.
- A job's card waits 10 minutes: the Bot is woken first, and its turn about the job closes the issue unless that turn ended partial, blocked or on an error card.
- **Try again closes the card, and the card comes back if that did not work.** A reply or a coding session that fails again adds to the count. A coding session that cannot even start (its folder or account is gone) reports nothing, so its own state is read after a minute and the card says its current error. A job is started by its Bot: the issue follows the new run (a worker has a new handle, so it is known by its name) and closes when that is done, not when the Bot says so. When the Bot is idle and no run is going (its turn failed, was stopped, or did not start the job), the issue goes back to the owner, without a second Try again: a failed job has one Retry (`Tasks.retry`). Under Stop all, Try again and Have the Bot look into it are refused ("Everything is stopped. Resume first.") and the card stays as it was.
- Reminders after 1 h, 4 h, 24 h and 72 h (a fresh card and a push each), then none; the card stays open.
- Snooze holds reminders until its time. Dismiss closes it; the same thing failing again later is a new issue.
- Resolved (Try again that got a reply, a later message of the owner's that was answered, the job finishing, the session's turn ending): the card closes and the push is cleared.

**The phone push** (`pushOf`) is fixed words only: "A reply failed", "A background job failed" or "A coding session failed", then the cause, the count and the next step. No Bot, job or session name, no output, no error text: push topics are readable by anyone who knows them. A coding session's first push comes from the coding plugin, so only its reminders are sent from here, and only when Settings > Coding > Notifications includes failures.

**Have the Bot look into it** sends the Bot Tabs' own words and the job's name (a coding session goes by its id), with the outside sources the job may have read, so that turn is gated like the job's own wake.

`GET /api/failures` lists open issues and those closed in the last day. `POST /api/failures/:id/(retry|investigate|snooze|snooze-day|dismiss)` are the same buttons; `retry` of a coding session is refused to a paired device.

## Restart

The issue is saved before its card and push go out, so a crash in between loses one reminder and never sends two. A coding retry is counted before the session starts, so a crash never gives an extra one. At boot `inbox.reconcile` returns the cards of issues that are still open (same id and reminder number, so they update in place). An issue left `retrying` by a crash is not retried again: it goes back to open with `noAuto` and the owner is told. Crash recovery (`plugins/recovery`) still owns resuming the turn that was in flight.

## Tests

`plugins/failures/failures.test.ts`, `settle.test.ts` beside it (what settles a failed reply), `plugins/claude-code/continue.test.ts`, `routeclass.test.ts` (failure buttons), `packages/desktop/e2e/pr/recover-failed-tasks-and-a445.spec.ts`.
