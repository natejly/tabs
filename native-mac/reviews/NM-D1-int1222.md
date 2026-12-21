# NM-D1 review int1222 (feat/native-mac-nm-d1, e1f9851b9)
Verdict: changes.

Written by the main session from the pre-merge integration test INT-1222 (P/audit-1219/recovery/INT-1222.md, checked by an independent verifier). Review 3 passed this head on its own. With build, it breaks two test files, so it was held while the other 8 packages of the batch merged. origin/build is now bf76608f6.

## Blocking

1. **Two test files fail on the merged tree, 3 of 3 runs, and pass on base.**
   - The files are packages/desktop/src/test/privateAllow.test.ts and privatePopupAllow.test.ts.
   - The error is: module './window' does not provide an export named 'windowBg'.
   - The cause: NM-D1's main/popups.ts imports `windowBg` from main/window.ts, and so do snapShot.ts and permHelper.ts. The tests' module mocks of ./window do not provide it.
   - **Fix:** find every test that mocks main/window.ts. For example, git grep the test folder for mocks of './window' or 'main/window'. Give each mock a `windowBg` with the same shape as the real export.
   - Change product code only if the import itself is wrong. Do not weaken or skip the tests.

## Required in this round

- **Merge origin/build into the branch first, with a merge commit.** Never rebase. build now has four packages that touch NM-D1's files:
  - QF-F2: protocol/src/index.ts.
  - QF-J: main/ipc.ts.
  - MA-1: server/src/settings.ts.
  - NM-A2: preload/index.ts, renderer context.tsx, openbot.css, pages/Settings.tsx and test/native-mac-guards.baseline.json.

  The main session's read-only merge-tree check found this merge clean. Keep both sides everywhere.
- **The guard baseline changed on both sides.** NM-D1 removed `main/popups.ts#names`, and emptied G-15 (popups.ts, snapShot.ts). NM-A2 rewrote the file. After the merge, NM-D1's tightening must still be there, and native-mac-guards.test.ts must pass every rule that passes on build.
- **Proof, all through heavy.sh with --test-timeout=120000 and the usual isolation** (own PORT, TMPDIR, BOATHOUSE_DATA_ROOT and user-data-dir under P/wt.noindex/qa-tmp; never port 4000 or ~/.boathouse):
  - Run privateAllow.test.ts, privatePopupAllow.test.ts and native-mac-guards.test.ts alone; all must pass.
  - Run the desktop typecheck and the full desktop suite.
  - Compare the failing test names with the INT-1222 base list (P/audit-1219/baseline/build-68a506a21/i21-m-desktop.names). Explain any name that is not on it.
- Make no other changes in this round.
