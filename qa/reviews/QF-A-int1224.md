# QF-A integration note from INT-1224 (fix/qa-qf-a, 398b27ed1)
Verdict: changes.

Written by the main session on 2026-12-21 at about 02:35. The source is the integration report `P/audit-1219/recovery/INT-1224.md` and its independent verifier; both agree.

## Decided (not open to review)

- **QF-A's fail-closed start stays** (sec-6-06):
  - If a box's image has no `box-provision`, the box may run only on the plain node image, as a non-root user.
  - Any other image is refused with the clear "no isolation step (box-provision)" error (docker.ts:444).
  - The failing test was written before that rule. So the test changes; docker.ts does not.

## Blocking

1. **exec-argv.test.ts: "execArgv: as bot is user box, as screen is user chrome, a non-isolated box has no -u" fails with QF-A merged.**
   - The results:
     - on the merged tree: 9 pass, 1 fail, failing in all 3 runs;
     - on build, and on the prefix tree without QF-A: it passes.
   - The cause: the test's `fake(false)` box is not isolated and not on the node image. QF-A's `start()` now refuses that box.
   - **Merge first.** Run `git fetch origin`, then merge origin/build (bbd7b0f67) with a merge commit, never a rebase.
   - **Change the test:**
     - Change the "plain" half of that test to the case QF-A still allows: a non-isolated box on the plain node image, set up however `onNode` gets set. Assert that the command has no `-u`.
     - Add a test: a non-isolated box on any other image is refused with that error, and nothing runs in the box as the box user.
     - The new test must fail with build's docker.ts and pass with QF-A's. Record both runs.
   - **Check the other server tests.** Search them for other fakes that build a non-isolated box off the node image, and check that each one still passes. The integration run found only this test, but your scoped runs did not cover every file.

## Also

- On the final head, run exec-argv.test.ts, the other `plugins/computer` tests, QF-A's own tests, the server typecheck and `pnpm test:scoped --no-e2e`. Name every failure that also fails on build bbd7b0f67.
- PR #1767 is open on this branch, and its body is refreshed when it lands.
  - In `P/audit-1219/prs/QF-A.md`, keep the "What the owner will notice" list.
  - Add one line to that list: a Bot computer on a custom image without `box-provision` now refuses to start, with a message that says to update the image.
- Update the handoff note `P/audit-1219/handoff/QF-A.md`.
- Write files only with the Write and Edit tools.

## For review 12

- Run the `plugins/computer` tests on the head.
- Check that the new refusal test fails with build's docker.ts.
- The decision above is not open to review. When QF-A passes, it joins the next merge batch.
