# NM-D1 review 3 (feat/native-mac-nm-d1, e1f9851b9)
Verdict: pass.

## Base
- git fetch done. origin/build (2548415c6) is an ancestor: 0 behind, 4 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean.
- Since review 2 (e45a0593c) the branch has one new commit, e1f9851b9 (2 files: main/ipc.ts, test/popOut.test.ts). Everything else was read and passed in review 2 and is unchanged.

## Blocking item from review 2: closed
- The popOut channel test no longer reads directories as files: it uses `readdirSync(..., { recursive: true })`, keeps only `.ts/.tsx`. The test now passes in the scoped run (desktop batch 64 of 64).
- The recursive scan found a real gap: `desktop:downloadFile` (Markdown.tsx:221, inside the viewer tree) was missing from POPOUT_CHANNELS. It is added. The handler (ipc.ts:332) is `copyToDownloads` limited to roots homedir and tmpdir, a sibling of the already-allowed saveDelivered and revealPath. Not a privilege widening beyond the existing set; the test's "no privileged ones" half still passes.
- The new test line fails without the fix: with ipc.ts restored to e45a0593c, test 12 fails with "downloadFile missing from POPOUT_CHANNELS". Restored, `git status` empty.

## Closed items from review 2 (unchanged, re-confirmed by the green scoped run)
- NM-017, NM-019, NM-020, NM-021 tests all pass in the desktop batch; typechecks clean.

## Blocking
None.

## Minor
- en.json drops "Default (Inter)" and adds "Ink" (catalogue sync, not NM-D1); es.json drops the old warn-before-quit string and has no translation for the new one. PR body should say so.
- Existing users with a stored `warnBeforeQuit: true` keep hold-to-quit; everyone without a stored value now quits at once. PR body should name this.
- Allowing `downloadFile` in pop-outs is a small behaviour change (Download in a pop-out file card now works); PR body should mention it.
- Real title-bar double click, full-screen close, Dock reopen and traffic-light placement remain device-untested (carried from reviews 1 and 2).

## Commands run
- `git fetch origin`; `git merge-tree --write-tree --name-only origin/build HEAD` (clean); `git show e1f9851b9`; `git diff origin/build...HEAD`.
- Typecheck through heavy.sh: desktop (node and web tsconfigs), protocol, server. All exit 0.
- `pnpm test:scoped --no-e2e` through heavy.sh: exit 0, desktop batch 64 pass, 0 fail.
- Revert proof: ipc.ts restored to e45a0593c, popOut.test.ts channel test fails as expected (the other failure in that ad hoc run, "doc card actions row", came from my hand-built tsx command lacking the package's flags and is not in the scoped run); tree restored.
- No probe files were created. `git status` clean at the end.
