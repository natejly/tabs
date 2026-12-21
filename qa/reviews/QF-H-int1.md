# QF-H: regression found by the integration check (2026-12-20)

Verdict: changes. This is the main session's integration finding, not a numbered review.

## Blocking
1. **claude-code/remotefiles regression.**
   - **Test:** packages/server/src/plugins/claude-code/remotefiles.test.ts, "diff of a session on another computer runs git there: committed, uncommitted-new and untracked files".
   - **Error:** it fails at remotefiles.test.ts:59 with `The "string" argument must be of type string. Received type undefined`. The diff returned no `patch` for a.txt.
   - **Where it happens:** it failed in 3 of 3 isolated runs on the integration tree (origin/build f1961cda9 plus QF-E1, QF-H and QF-D1). It passed on f1961cda9 alone.
   - **Cause:** QF-H is the only one of the three PRs that touches remotefiles.ts and git.ts. The likely cause is the round 5 change "git reads … run with repo program settings emptied". This is inferred, not confirmed: find the real cause.
   - **Fix:** remote diffs must again return the patch for committed, uncommitted-new and untracked files, and QF-H's hardening must stay. Show the test failing before your fix and passing after it.
   - The run logs are in /private/tmp/claude-501/s/466517303421/scratchpad/, named alone-*.log and rerun*-*.log.

## Also required this round
- origin/build moved on 2026-12-20 to 2548415c6, which merged QF-E1 (#1769) and QF-D1 (#1784).
  - Merge origin/build into fix/qa-qf-h. Never rebase it and never force-push it.
  - QF-D1 and QF-H both change packages/server/src/plugins/claude-code/runner.ts. Keep both changes, and say how you resolved the file.
- Run every test file under packages/server/src/plugins/claude-code/ through heavy.sh with --test-timeout=120000, not only the scoped tests. This regression was only caught by a wider run.
- These failures happen on the base tree as well, so they are not QF-H's to fix:
  - delegate.test.ts tests 30 to 32 ("audit: … owed wake …");
  - readopt.test.ts test 4.

  Report them if they still fail, and do not count them against QF-H.
