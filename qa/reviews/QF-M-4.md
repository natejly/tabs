# QF-M review 4 (fix/qa-qf-m, 29d63608a)
Verdict: changes.

## Closed items
- Base: HEAD is 0 behind origin/build 05f2bb194; `git merge-tree --write-tree --name-only origin/build HEAD` prints a tree id only, no conflicts.
- Review-3 blocking item (pin-on-enable hunk untested): closed. The only change since 408c85c33 is +23 lines in projectscripts.test.ts (no source change). The new test PUTs /api/claude-code/config as owner through sessionRoutes and asserts: forged pins dropped while off; enabling pins the file's commands (forged ignored); a PUT while on after the file changed keeps the old pins.
- Failure proof (mine): deleted the three hunk lines in routes.sessions.ts (the if / else-if / else on projectScriptHashes), ran projectscripts.test.ts: 3 pass, 1 fail ("not ok 4 - sec-7-07: PUT config ..."), /private/tmp/qfm5-mut.log. Restored with git checkout HEAD; `git status --short` empty.
- projectscripts.test.ts on the restored head: 4/4 (/private/tmp/qfm5-t.log).
- Server typecheck: clean (/private/tmp/qfm5-tsc.log).
- `pnpm test:scoped --no-e2e`: 108 tests, 108 pass (/private/tmp/qfm5-scoped.log).
- Earlier closed items (sec-7-07 core and approve route, sec-7-08 gate, sec-7-09 workspace, owner-fields module, protocol/desktop typechecks) are unchanged since review 3, where I verified them; the diff 408c85c33..HEAD touches only the test file.

## Blocking
1. **Not verified: UI screenshots of Settings > Projects "Automatic commands" (ReposSettings.tsx, +20 lines).** pkg-review.md makes a UI surface without after-screenshots a blocking item. Missing: the field in the default window, in the smallest window the app allows, with the unapproved state/notice shown, and next to the Layout field. No round has captured any. Fix direction: capture via Playwright or the native-Mac tool (HARNESS.md; temp BOATHOUSE_DATA_ROOT, port 48000-48989) at default and minimum width, with an unpinned and a pinned state, and check for clipping or overflow; list the paths in the PR body.

## Minor
- queueSetupActions (runner.ts ~1776) stage text still says "runs right after the agent starts" for actions that are now skipped when unpinned.
- contract.test.ts (e) import closure is red on build too; this branch adds 13 `schedtools.ts:39` lines.
- Pins are kept when the switch is turned off (harmless; re-enable re-pins).

## Commands
All through heavy.sh, node 22.23.5. Logs: /private/tmp/qfm5-t.log, qfm5-mut.log, qfm5-tsc.log, qfm5-scoped.log. No probe files were created; worktree clean at 29d63608a.
