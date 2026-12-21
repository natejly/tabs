# P82 Durable workflow runtime (Labs, off by default) - full report

## Rows built in this pass
- automation-01: durable TypeScript workflows. Files (.ts/.js) in `<data root>/workflows` (or `BOATHOUSE_WORKFLOWS`) are loaded and watched; types are stripped with Node's `stripTypeScriptTypes`; each step result is journaled in SQLite (`workflow_journal`) so a run replays to where it stopped after a restart; `(name, version)` pairs deploy a new version beside unfinished runs (older versions are copied to `.versions/` so they still replay after a restart); a bad edit keeps the last good version and shows the error by file and line; runs pause while the Labs flag is off.
- automation-02: body primitives on the `w` argument: `step`/`step.try` (retry), `agent`/`agent.try` (typed returns from P71, read-only mode, untrusted-data fencing, taint), `ask` (card in the main Bot chat), `wait` (signal addressed by run, early signals kept, optional timeout), `sleep` (durable), `invoke` (child run), `title`, `tags`, `subject`, `stop`, `skip`, `onEnd` (3 retries after a normal end; up to 5 tries at 5 m/20 m/80 m/5 h after a cancel; recovered after a restart by a journal-only replay), plus `Duration`, `Schedule`, `Schema` (zod), `Option` helpers. Names are journal keys and must be unique per run.

## Left out
- None as rows. Sub-detail: T3's `Effect` global is not provided; bodies are plain async functions (no Effect dependency exists in the repo).
- Triggers (schedule/webhook/issue) are not part of this package; runs start from the owner API. P83 extends signals (channels, signalAll, store, pools); P84 owns the page, editor and skill.

## Settings
- `workflowsEnabled` (Settings > Labs > Workflows), default false, server-validated; owner-only (devices cannot flip it).

## Routes (owner app only)
GET /api/workflows, POST /api/workflows/reload, GET/POST /api/workflows/runs, GET /api/workflows/runs/:id, POST .../cancel, .../resume, .../signal, .../answer. SSE channel `workflows`.

## QA later
- Turn the flag on, drop a .ts file in the folder, start a run, restart the server mid-sleep and mid-agent step, edit the file badly and well, answer an ask card, cancel a run with onEnd.
- Real Bot agent step with `workflow_step_done` (tests use a fake host only). Electron/packaged Node `stripTypeScriptTypes` (experimental warning on stderr).
- Security: workflow files run with server-process reach; the folder is only written by the owner (a Bot with file write into the data root would be an escalation path: check).
- Unit tests of baseline-failing suites (contract, routeclass, settingsFreeze, v3 plugins list) fail on origin/build too.
