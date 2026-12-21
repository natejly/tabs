# QF-H review 6 (fix/qa-qf-h, d3580838376f6644e5aacfbbfe0900a41d21bcdb)

Verdict: pass.

## Closed items
- Integration finding QF-H-int1 (remote diffs returned no patch): `remoteGit` in remotefiles.ts now sends argv through `argvOf`, so every diff carries `--no-ext-diff --no-textconv` and the pinned empty `diff.external` no longer runs a program named "". Evidence: with remotefiles.ts at d35808383^ the file gives 5 pass / 2 fail (the existing diff test and the new external-diff marker test); at HEAD all 7 pass. Tree restored (git status clean).
- Hardening kept: git.ts untouched in round 6; HARDEN, repoExecPairs, readEnv, GIT_ATTR_SOURCE paths unchanged. The remote path additionally gains no-ext-diff/no-textconv.
- Build merge a2efaf4e8: origin/build 2548415c6 is an ancestor of HEAD (up to date); `git merge-tree` against origin/build is clean. runner.ts holds both sides: QF-D1's `forSession(ctx, { id, repoId, trusted: ... })` calls (spawn and spawnInteractive) and QF-H's `readEnv(repoExecPairs...)` status reads plus the GH/GITHUB token deletion. No `sessionGhToken` import remains.
- Other remote git callers (pull.ts fetch/merge --ff-only/switch, checkpoints, details) work with the remote -c list: probe ran fetch, merge --ff-only, diff HEAD, diff --cached, log -p, show, switch -c, diff --no-index (exit 1 keeps stdout) through `noExec(true)` + `argvOf` against real repos, all fine (probe removed).

## Blocking items
None.

## Minor
- Remote path still has no GIT_ATTR_SOURCE hardening (documented ponytail in code comment; the daemon's policy gates it).
- Four tests in remoteengine.test.ts (pickEngine / attended-only, tests 27-30) fail here because Cursor is not installed on this machine ("Cursor is not installed"); not touched by this PR (no engine files in the diff).

## Commands and results
- Base: `git fetch origin`; `git merge-base --is-ancestor origin/build HEAD` = up to date; `git merge-tree --write-tree --name-only origin/build HEAD` = clean.
- Server typecheck (`pnpm exec tsc --noEmit` through heavy.sh): 0 errors.
- Every `src/plugins/claude-code/*.test.ts`, `tsx --test --test-timeout=120000`: 1827 tests, 1809 pass, 16 fail, 2 cancelled. Failures: wiring x2 (112, 113), strict optional budget (480), old records (554), removed tools (591), one running session (837), daemon attach (1193), remote terminal and server-disk session routes (1227, 1234), delegate owed wakes (333, 335), Cursor-not-installed (1216-1219): all known baseline or environment. Under load, checkpoint.test.ts (169, file 17) and routes.git.test.ts (file 115) timed out at 120 s; re-run alone: checkpoint, routes.git, remotefiles = 66 tests, 66 pass.
- attended.test.ts + remoteengine.test.ts alone: 26 pass, 4 fail (the Cursor cases above).
- `pnpm test:scoped --no-e2e`: 381 pass / 0 fail (server) and 6 pass / 0 fail (desktop).
- Probe file zz-r6probe.test.ts (one of its tests had a bug in my own assertion for `diff --no-index` exit 1; the real behaviour was verified by its second test) deleted; worktree clean.
