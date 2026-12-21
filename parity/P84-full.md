# P84 Workflows page, definitions editor and authoring skill (full pass)

Branch feat/parity-p84 (no earlier PR existed). P82 (#1751) and P83 (#1756) are merged, so the engine, signals, store and pools were already in origin/build.

## Rows built in this pass
- automation-10 Workflows page: Settings > Labs > Workflows ("Open" button on the Workflows row, and the palette command "Open workflows"). Tabs: Needs you (open questions, failed runs, paused runs), All runs, Definitions. Filters: search, workflow, question kind, newest/oldest, show skipped. Keys: J/K move, 1-9 pick an answer, Enter sends it, R resume, L opens the run's subject link, O opens the run, / filters. Selection moves to the next item after an answer. A run side pane shows the journal (steps, agent threads, waits, results) with Resume and Cancel. The `workflows.ask` chat card now has a renderer (options, free answer, Withdraw), so Needs-you questions arrive in the Bot chat as cards (no Inbox data model).
- automation-11 Definitions editor: list of files and loaded definitions, editor, Check, Save (validates by loading the file in the real loader; a file that does not load is not written, the error shows by line), New file, Delete, load errors by file and line with an Open button. Server routes `GET/PUT/DELETE /api/workflows/files[/:file]`, `POST .../check` (owner only, need the Labs flag on).
- automation-14 Authoring skill: `docs/skills/tabs-workflows/SKILL.md`, pinned into the skill store on boot (not switched on for any Bot), plus an eval (`packages/server/src/plugins/workflows/authoring/`): cases, grader that loads a model-written file into the real Loader and Engine, a runner for a folder of answers, reference answers and a replay-unsafe wrong answer, and `authoring.test.ts`.

## Left out
- automation-10, "pick a server (All servers)" and "also on mobile": the page shows a one-entry "This server" select; Tabs' renderer holds one server connection at a time (Settings > Serving switches it), and the iOS app is not part of this package's touch list. No allowed reason number fits exactly; stated plainly.
- automation-10, "R reason": the engine's `answer` takes a choice only, so R is Resume.

## Settings added
None. The page sits behind the existing `workflowsEnabled` (default off).

## QA should check later
- Open Settings > Labs > Workflows with the flag on; start a run that asks a question and answer it from the page and from the chat card; confirm the selection moves on.
- Definitions: save a good file, a file with a syntax error (line shown, nothing written), delete a file; confirm a run on an old version still replays.
- Keys on the page, side pane at narrow widths, light and dark, Liquid Glass on/off.
- Skill shows in the Library skills list, off for every Bot.
