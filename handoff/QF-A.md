# QF-A handoff (round 12, fix/qa-qf-a, head = round-12 result, on top of build bbd7b0f67)
Round 12: merged build; changed only `plugins/computer/exec-argv.test.ts` (plain half uses DEFAULT_BOX_IMAGE + `fake(false, true)`; new refusal test). docker.ts untouched (decided: fail-closed stays). Proof: build's docker.ts gives 10 pass 1 fail. computer tests 276/283 (present.test.ts fails on build too), tsc 0, scoped 430/437 (remote.integration fails on build). Pitfall: the fake's `image inspect` returns 0, so the default image resolves to the display image; pass noDisplayImage to test the node image.
Below: round 11.

Round 11: only change was `merge-index` in GIT_ALWAYS_RUNS + corpus group 'merge-index program' (spec "Round 11"). Proof: parent destructive.ts gives qfa10+policy10 3 pass 2 fail. Verified: 10 QF-A test files 38 pass, tsc 0, scoped 419/426 (1 pre-existing). Logs: session scratchpad r11-*.log. Rest of this note is round 10 and still valid.


## What exists (worktree P/wt.noindex/qf-qf-a, files under packages/server/src)
- `destructive.ts`: floors. `gitSub()` (the one git reader), `gitRunsCommand`, `cloneInitRuns`, `gitLongOpt` (prefix match of long options, 3+ chars), `GIT_ALWAYS_RUNS`, `GIT_REMOTE_SUBS`, `gitConfigRuns`, `GIT_CFG_OK` allowlist, `envRuns` + `ENV_SAFE`/`ENV_HARMLESS`, exported `ASSIGN` (NAME, NAME+=, NAME[sub]=), `peel`/`unwrap`, `execRuns`, `inlineCodeDeletes` (sed/awk/interpreters), `shellProgram`.
- `plugins/botcomputer/policy.ts`: Bot policy; reads `gitSub().runs`, `envRuns`, `ASSIGN`, `inlineCodeDeletes`, path checks, report-mode write list.
- `feel.ts` `forceOrReset` calls the same readers.

## Test files per round (all strings are data for classifiers, never executed)
qfa6..qfa10.test.ts (floors) and plugins/botcomputer/policy6..policy10.test.ts (Bot). Round 10 strings are in `qfa10.corpus.ts` (shared by both). Older tests also: wrappers, botcomputer, destructive, feel.

## Failure proof method
Commit; `git checkout <parent> -- packages/server/src/destructive.ts packages/server/src/plugins/botcomputer/policy.ts`; run the new tests (must fail; qfa10 corpus file stays); `git checkout HEAD -- <same files>`; `git status` clean.

## Git class table
In P/audit-1219/qa/fix-QF-A.md, "Round 10 / Git class table". Built from git 2.54.0 `help -a` and `<cmd> -h` (collector script was in the session scratchpad; rerun the same two commands to refresh).

## Commands
Tests: `HEAVY_SLOTS=3 sh P/audit-1219/tools/heavy.sh npx tsx --test --test-timeout=120000 <files>` from packages/server with node 22.23.5 on PATH. Typecheck: `npx tsc --noEmit -p tsconfig.json` in packages/server. Scoped: `node scripts/test-scoped.mjs --no-e2e` from the root. Logs of round 10: see the result.

## Pitfalls
- Exists on build too: remote.integration "a Bot whose computer lives on a linked computer" fails.
- heavy.sh queue stalled 25+ minutes (pressure level 2, 19 waiting) on 2026-12-20 late evening; a queued job eventually ran. Bundling tests, tsc and scoped into one script (scratchpad run-all.sh) under one heavy.sh call saves queue waits.
- esbuild: `longOpt` already exists later in destructive.ts (sed/awk tables); the git one is `gitLongOpt`. Mixing `??` with `||` needs parentheses.
- Bot `classify` can answer deny (path outside home) where the floors say hit; assert "not run".
- Left for QF-A2 (not done): awk -f, rsync -e, make -C, python3 -m, vim -c, sqlite3 .shell, tar -I, scp -S, ssh -o ProxyCommand, variable path operands, abbreviated force-push options (`git push --forc`) not probed, review 9 other minors.
