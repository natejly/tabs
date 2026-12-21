# QF-A review 12 (fix/qa-qf-a, b810ad037)
Verdict: pass.

## Base
0 behind origin/build, 17 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean.

## Round 12 scope
The round changes only `packages/server/src/plugins/computer/exec-argv.test.ts` (14 insertions, 4 deletions). `docker.ts` is untouched in this round. It differs from build through earlier rounds' fail-closed start (docker.ts line ~444), which is part of the package.

## Closed
- Test follows the fail-closed start: the plain half uses `DEFAULT_BOX_IMAGE` with `fake(false, true)`, where `image inspect` fails so the default name stays the plain node image. The new test refuses a non-isolated box on image 'img' on both execArgv forms and checks that no `exec ... id` reached docker. Read the diff and the start() code; consistent.
- exec-argv.test.ts alone: 11 tests, 11 pass (log $TMPDIR/r12-a.log).
- Failure proof: with docker.ts from origin/build, exec-argv.test.ts gives 11 tests, 10 pass, 1 fail ("a non-isolated box on any other image is refused at start, and nothing runs in it"). Log $TMPDIR/r12-proof.log. Restored with `git checkout HEAD -- docker.ts`; `git status` clean.
- Typecheck (server): exit 0.
- `node scripts/test-scoped.mjs --no-e2e`: 437 tests, 430 pass, 1 fail ("a Bot whose computer lives on a linked computer", remote.integration, already known to fail on build). No core plumbing file changed this round, so no full suite.
- Earlier rounds' floors (destructive.ts, policy.ts) were not touched this round; their tests were included in the scoped run and pass.

## Blocking
None.

## Minor
All minors from reviews 10 and 11 still stand (the dashed `git-merge-index` form, env values from substitution, awk -f, rsync -e, make -C, python3 -m, vim -c, sqlite3 .shell, tar -I, scp -S, ssh ProxyCommand, variable program names). QF-A2 candidates.

## Commands
- `git fetch origin`; rev-list 0/17; merge-tree clean.
- exec-argv test via heavy.sh tsx --test --test-timeout=120000: 11/11.
- Failure proof as above (heavy.sh queued about 20 minutes at pressure level 2).
- tsc + scoped in one heavy.sh call: log $TMPDIR/r12-all.log.
- Final `git status`: clean. No probe files were needed or left.
