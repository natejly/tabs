# BG-SV1 review 1 (fix/bg-server-engines-cli, af6abe90e)
Verdict: pass.

## Base
- Branch is 34 commits behind origin/build, 4 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` gives a clean tree (3103a66dc), no conflicts.

## Closed items
- 4 Cursor names (remoteengine.test.ts): hermetic via `BOATHOUSE_CURSOR_BIN`/`BOATHOUSE_CURSOR_HOME` pointing at in-repo fakecursor.mjs, scoped per test and restored in `finally`. With the pre-fix test file (9137b51b8) the 4 tests fail; with the fix they pass.
- thumb xlsx: stale test. a35b0d12a is an ancestor of HEAD, and the xlsx grid test covers the xlsx case. With the pre-fix file the Quick Look test fails; with the fix it passes. The skip stays a platform check.
- handoff 15 to 16: the `sessions` property exists in tools.ts:312, so the new count is right.
- phrases "Ended": endtool.ts:78 emits "Ended ...".
- remotespawn `/diff` to `/git`: routes.machines.ts SERVER_DISK lists `git`, not `diff`, so the test now matches the current guard. The test still asserts the 409 and the "another computer" text.
- migrate restart note: runner.ts:2166 uses `sayLog` (an audit line). The new assertion is stricter, with equal event counts plus an audit-line check.
- remoteshell store stub: test-only.
- Load flakes: `waitFor` ceiling 5 s to 20 s (a ceiling, not a delay), plus status.test.ts polling. No test relies on the `waitFor timed out` message (searched).

## Blocking items
None.

## Minor
- `bg-sv1.names` still has the old "15 optional parameters" title, as the spec notes.
- The flake fixes cannot be proved by a failing test. They are ceiling changes only.
- The base is 34 commits behind build. The main session merges build before the PR.
- The shared `waitFor` default raise makes any genuinely failing wait 4x slower. Accepted.

## Commands and results
- 10 owned test files, `tsx --test --test-concurrency=1` through heavy.sh: 103 of 103 pass.
- `pnpm -C packages/server exec tsc --noEmit` through heavy.sh: no errors.
- `pnpm test:scoped --no-e2e` through heavy.sh: 91 of 91 pass.
- Fail-without-fix: with remoteengine.test.ts and thumb.test.ts from 9137b51b8, 5 fail (4 Cursor, 1 Quick Look). After `git checkout HEAD --` of both files, `git status` is clean.
- No probe files were created. No full server suite was run: no core file changed (testutil.ts is a test helper).
