# P22 rest: scheduled task fields and destinations (feat/parity-p22-rest)

First PR #1569 built the server side of automation-15/16/17/19/23/24 and threads-projects-60 (routine `code`, destinations, gate script, agent schedule tools, Automations panel). Checked in code: all present. This pass builds what it listed as left out.

## Rows built in this pass
- automation-15 / automation-16 / automation-17: create and edit form for a code routine. New `plugins/routines/CodeTarget.tsx` (Runs in: Bot chat or coding session; project, engine, model, effort, destination, busy-session behaviour, all selects) used by the Add routine dialog and the routine card's edit form. PATCH takes `code: null` and `gate: null`/'' to clear.
- automation-17 / threads-projects-60: "Steer or start" label for send mode steer (steers a running turn, otherwise starts one); queue mode now skips when the previous run's prompt is still queued (no pile-up) and logs a new "Queued" run status when a prompt waits behind a running turn.
- threads-projects-60: archived/moved targets. A continue/fresh task follows the session's "continued on" chain; a discarded session skips the run with a message instead of quietly starting a new one.
- threads-projects-60: quiet runs settle their thread. `code.settle` (new destination only): the run prompt asks for NO_REPLY when there is nothing to report; a turn that ends NO_REPLY with no dirty files, commits or changes discards its own session (existing safe cleanup).
- automation-19: gate field in both forms (shown when the `routineGateScripts` setting is on).
- Webhook payload placeholders, HMAC, dedupe, Deliveries log: owned by P76 (#1592, merged); code routines receive the same payload text.

## Left out
None.

## Settings added
None new (reuses `routineGateScripts`, `agentSchedules`, both off).

## QA later
- Add routine > Runs in "A coding session": pick project/engine/model; save; RoutineDetail shows it. Edit the card: switch back to the Bot's chat clears `code`.
- Continue destination with a busy session: first run shows Queued, a second cron slot while still queued is Skipped.
- Discard the kept session: next run is Skipped with the discard message. Move it ("continue on"): the task follows.
- Settle: a new-session task whose agent answers NO_REPLY with no changes leaves no session; with edits it stays.
- Not exercised live: real CLI runs, Electron UI.
