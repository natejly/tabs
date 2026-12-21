# P81 Multi-machine delegation and load balancing (full pass)

## Built
- threads-projects-31 (Continue on another machine): plugins/claude-code/movecode.ts. Sender packs the digest (same as Continue on another engine), unpushed commits (git bundle), uncommitted edits (binary patch), new files; a folder with no git moves whole. Limit 10,000 files and 44 MiB (base64 must fit the 64 MiB JSON cap). Receiver finds the project by name (URL checked), optionally clones it (sender's "Clone the project there" box), makes a new worktree from the commit, lays the edits on, starts the session. Local copy ends, becomes read-only with a link (continuedOn.machine). Routes: POST /api/claude-code/sessions/:id/continue-on-machine, POST /api/claude-code/accept-continue (owner only). UI: "Continue on..." dialog gets "Another computer, with its code". Agent request: new continue_on_machine tool raises an owner card, then moves once the session is idle.
- automation-36 (delegate_task machine target): `machine` argument (id, name or 'auto'); list_engines lists computers; daemon computers run an ordinary session there in that computer's copy of the project; computers with their own linked Tabs server own the helper, and a 20 s poller wakes the parent when it ends (delegatemachine.ts); task_status lists remote helpers.
- remote-devices-21 (load balancing): balance.ts, settings loadBalancing (default false) and loadWeights (Prefer/Normal/Less often/Manual only), Settings > Devices > Load balancing (unverified). Skips CPU >= 95%, memory <= 5%, stale (>90 s) samples. Applied in runner.createAdmitted to starts naming no computer, among computers that have a project of the same name.

## Left out
None. Not verified against two real computers (labelled unverified).

## Settings
loadBalancing=false, loadWeights={} (registry row devices.load-balancing).

## QA later
Two linked servers: move an idle session with uncommitted + unpushed work, check worktree, branch, edits, link and read-only copy; clone path; plain folder; delegate_task machine to daemon and peer computers, wake text; load balancing with two copies of a project; continue_on_machine card flow; delegate.test.ts has 3 failures that are already in the baseline.
