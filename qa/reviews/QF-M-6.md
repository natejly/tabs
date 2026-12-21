# QF-M review 6 (fix/qa-qf-m, 33184ede5)
Verdict: pass.

## Closed items
- Review-5 item 1 (stale base): `git rev-list --count HEAD..origin/build` = 0 after fetch; `git merge-tree --write-tree --name-only origin/build HEAD` clean (tree id only). Branch includes merge fd26d387a.
- Review-5 item 2 (smallest window): approved-min / unapproved-min / approved-after-min (760x480 at 2x) opened. The long command wraps, hint and Approve button are visible, nothing clips or overlaps, no control is pushed out.
- Review-5 item 3 (e2e not run by me): not re-run (about 15 min of build waits). The fixer ran it on the merged head (pw.log 4/4). I viewed all 9 after screenshots (small 900x600, large 1600x1000, min 760x480; unapproved, approved, approved-after) and the layout is sound at every size. No source change since round 5 other than the merge, so I accept this; the unit-level claims below are my own runs.
- sec-7-07: read the diff. runAutomatic skips any command whose sha256 is not pinned and notes it; the PUT /config route ignores client pins (drops forged pins, pins the file on the off-to-on switch, keeps the old pins while on); the approve route is owner-only (denyNonOwner). Probed by reading every writer of projectScripts/projectScriptHashes: no other path sets the switch or pins.
- sec-7-08: scheduleCall create and update go through ctx.gate.ask with strict and force; denial throws; the signal is passed from delegate. List, delete and run-now are unchanged.
- sec-7-09: workspaceProblem resolves realpath (a symlink out of a project is refused) and requires a project root (non-remote) or the Bot home; runner.ts validates before addWorktree; the plan card lists workspaces.
- Failure proofs: committed HEAD, `git checkout origin/build -- <7 source files>` (projectactions, routes.sessions, wtlayout, schedtools, delegate, missions/runner, missions/card), then tsx --test per file: projectscripts.test.ts fail 4 (pass 0), schedtools.test.ts fail 3 (pass 0), missions.test.ts fail 1 (33 pass). workspace.test.ts passes either way because it unit-tests the new workspace.ts, which does not exist on build; the wiring is covered by the missions.test.ts failure. Restored with `git checkout HEAD -- <same files>`; git status clean (/private/tmp/qfm9/proof.txt).
- Typecheck: protocol, server, desktop (tsconfig.web.json) all exit 0, empty logs (/private/tmp/qfm9/status.txt, tscs.log, tscd.log).
- `pnpm test:scoped --no-e2e`: 108 tests, 108 pass, 0 fail (/private/tmp/qfm9/scoped.log).
- Scope: the diff touches only the three findings plus the e2e spec and a one-line routeclass test. No coreimports entry added. No styles.css/ui.tsx change, so no `pnpm ui:ref` needed.

## Blocking
None.

## Minor
- queueSetupActions stage text (runner.ts ~1776) still implies unpinned setup actions run; the queue is built from all runOnWorktreeCreate names, not only pinned ones.
- Repos that already had project scripts on need one approval (the PR body says so). Pins stay when the switch is turned off (harmless; re-enabling re-pins the file).
- The PR body lists screenshot paths but I did not re-run the e2e spec myself.
- contract.test.ts (e) is red on build too (not run in scoped).
- Unrelated, seen in shots: "qfm-large-darkthe project folder" has no gap in the Repositories row.

## Commands
node 22.23.5, all through heavy.sh, scripts /private/tmp/qfm9/{run.sh,proof.sh}, logs in /private/tmp/qfm9/. No probe files were created; git status was clean before and after.
