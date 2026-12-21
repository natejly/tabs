# QF-H review 7 (fix/qa-qf-h, 752bad785)
Verdict: pass.

Scope: the merge of origin/build 64e5c75a4 (merge-round note qa/reviews/QF-H-merge.md) and the fileOps.ts real-path fix added with it.

## Closed items
- Base: `git fetch origin`; origin/build is 64e5c75a4 and is an ancestor of HEAD. `git merge-tree --write-tree --name-only origin/build HEAD` gives a tree hash and no conflicts.
- ipc.ts resolution, checked against both parents (`git diff 64e5c75a4 HEAD -- packages/desktop`). Import hunk keeps build's `setSavedTheme` and QF-H's `confined`. i18n hunk keeps build's `loadLocale` and QF-H's `realOf`. No `<<<<<<<` markers. Nothing from either side was lost.
- File-path IPC handlers, all listed with grep: startFileDrag and openInEditor are confined by real path. downloadFile and readTextFile were lexical only, and now pass `real: realOf`. revealPath only reveals and reads no content. saveDelivered, revealDelivered and stageDrag take names and data, not paths. No other handler takes a file path.
- Probe 1 (fileOps, symlinks, probe file deleted): a link into an outside dir, `..` traversal out, a dangling link, a relative path and a non-string are all refused. A link inside the root to a file inside the root, and a dir link inside the root, work. A link to a sibling folder with the same prefix ("root-evil") is refused. downloadFile refuses an outside link and copies an inside one. Passed apart from the one case in Minor.
- Failure proof: with fileOps.ts at 64e5c75a4, fileOps.confine.test.ts gives 0 pass, 1 fail (/private/tmp/claude-501/r7/fail.log). After `git checkout HEAD -- fileOps.ts` the tree is clean.
- Fixer's tests re-run by me: fileOps.confine, openInEditor and fileLink give 11 pass, 0 fail (r7/a.log).
- Typecheck: desktop (node and web) exit 0 (r7/tc.log). Server `tsc --noEmit` exit 0 (r7/tcs.log).
- `pnpm test:scoped --no-e2e`: exit 0, 381 and 7 tests pass, 0 fail (r7/scoped.log).
- No new coreimports entry in the diff. No UI file changes beyond the merged PrDetail and PullsTab, which came from QF-H's earlier rounds.

## Blocking
None.

## Minor
- `allowed()` and `confined()` check the lexical path first, then the real path. A path reached through a link to a root (for example `<root link>/a.txt` with roots `[<root>]`) is therefore refused. This fails closed and matches the earlier behaviour. The probe expected it to work; that was an error in the probe.
- Home or tmp folders that are links out to another volume (for example `~/Projects` pointing to `/Volumes/x`) now cannot be downloaded or read from. This matches the Open and drag behaviour from round 1. The PR body should mention it as a visible change.
- The round 7 line in prs/QF-H.md was not checked.

## Commands
All through heavy.sh with node v22.23.5. Logs are in /private/tmp/claude-501/r7/. They waited a long time for heavy.sh (memory pressure).
- Fixer tests: `tsx --test --test-timeout=120000` on the three files above.
- Probes: `zprobe7.test.ts`, written, run twice, deleted. `git status` is clean.
- Failure proof: `git checkout 64e5c75a4 -- packages/desktop/src/main/fileOps.ts`, the test, then restore.
- `pnpm -C packages/desktop typecheck`, `pnpm -C packages/server exec tsc --noEmit`, `pnpm test:scoped --no-e2e`.
