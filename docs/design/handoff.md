# Finished-task handoff

Every turn that ran at least one tool call ends with an outcome (`packages/server/src/outcome.ts`) and, when there is something to say, one closing card (`plugins/handoff`). Plain chat replies get neither. The card never edits or hides the Bot's reply.

## Outcome rules (first match wins)

1. **blocked**: the turn ended on `denials_stop`; or a call was denied, or its approval card expired, and no later call of the same tool succeeded; or a plugin hint says blocked; or the reply ends with a question while work is still open (partial reasons below).
2. **partial**: the turn ended on `round_limit`, `loop_detected`, `max_tokens`, `error`, `aborted` or `refusal`; or a call failed and no later call of the same tool succeeded; or a plugin hint says so (open todo items, a failed ambition check).
3. **unverified** (recorded only; never a card by itself): something was written or sent (a successful call on a write surface, or a file writer) and nothing verified it (`looksVerified`, or an ambition `pass` verdict).
4. **done**: otherwise.

The outcome and its short reason codes go on the trace `turn_end` event and on the `turnEnd` and `turnDone` hook payloads (`outcome`, `outcomeReasons`). Plugins feed facts only they know through `outcomeHints`.

## The card

- Posted when the outcome is `partial` or `blocked`, or the turn delivered files. `done` and `unverified` turns without files get no card (everyday writes would make it noise); `unverified` is still recorded on the trace and hook payloads. One card per turn.
- A chip: Done, Partly done, Needs you. A turn that is `done` or `unverified` with files shows only the file rows, each with Open and Reveal; a `partial` or `blocked` one also shows its chip.
- One line each, only when non-empty: `Done:` (completed todos, 3 then `+N`), `Not done:` (open todos, failed steps in step-phrase words, why the turn stopped), `Needs you:` (what is blocked and why).
- A new card closes the previous live one ("Continued below"). A continuation started with Approve and resume updates its card instead.
- Inbox: only for blocked or partial turns that nobody was watching (not an owner message). There is no server-side focus signal, so an owner turn never publishes.
- Approve and resume appears only when an approval card expired unanswered. It sends "Continue the task; the step that needed approval was: <title>" to the Bot, so the normal gate asks again with the real card (action hash, taint and floors unchanged). Nothing runs before the owner approves.

## Screenshots

`handoff/partial-light-900.png` (Partly done), `handoff/needs-resume-dark-1600.png` (Needs you with Approve and resume), `handoff/done-file-light-900.png` (done, file only).
