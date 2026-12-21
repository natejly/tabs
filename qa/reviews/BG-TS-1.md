# BG-TS review 1 (fix/bg-test-scoped-flags, d38100938)
Verdict: pass.

## Closed items
- Base: origin/build is bf76608f6, equal to the merge-base. merge-tree is clean. No stale base.
- TS-1 desktop gets --experimental-test-module-mocks: whitespace edit to privateAllow.test.ts, then `heavy.sh pnpm test:scoped --no-e2e` exit 0. It ran `tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test src/test/privateAllow.test.ts` with 2 pass, 0 fail (log $TMPDIR/r1b.log). The edit was reverted and git status is clean.
- TS-2 the server timeout special case is removed, and `post` flags come from the package script. The test asserts `--test-timeout=120000`.
- TS-3 daemon and protocol derive empty flags. All four package test scripts were read and match the parser's assumptions (no quotes, a single tsx and --test).
- Selection logic is untouched: the diff only moves the `pkgs` declaration and swaps the run line.
- New test fails without the fix: with test-scoped.mjs checked out from HEAD~1, 2 pass and 2 fail. Restored, 4 pass (heavy.sh run, log $TMPDIR/r1a.log).
- Scope: 3 scripts files only, no core file. No TS changed, so no typecheck applies.

## Blocking items
None.

## Minor items
- Test 1 recomputes the expected flags with its own split logic, so it partly mirrors the parser. It is still adequate because it compares against the real package.json files.
- A change to test-scoped-flags.mjs alone triggers no test: the stem match only covers test-scoped.test.mjs. Edits to the parser are covered only when test-scoped.mjs changes too.
- The new behaviour is a `flags:` line in test:scoped output and a `--print-flags` option. Check that the PR body mentions both.

## Commands
- `heavy.sh node --test scripts/test-scoped.test.mjs`: 4 pass.
- Failure proof with the parent's test-scoped.mjs: 2 fail. Restored, clean.
- `node scripts/test-scoped.mjs --dry-run --no-e2e`: exit 0, plan unchanged.
- `heavy.sh pnpm test:scoped --no-e2e` with a touched privateAllow.test.ts: exit 0.
