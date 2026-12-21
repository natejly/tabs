BG-TS: test:scoped uses each package's own test flags

## Summary
- TS-1: `pnpm test:scoped` gave desktop tests only `--tsconfig tsconfig.web.json`, without the `--experimental-test-module-mocks` that desktop's own `pnpm test` passes. A branch that touched `privateAllow.test.ts` or `privatePopupAllow.test.ts` failed with "mock.module is not a function". Desktop's flags now include it.
- TS-2: the tsx and node:test flags are parsed from each package's own `scripts.test` in `package.json`, so the two cannot drift. Server's `--test-timeout=120000` comes from there too; the hard-coded table and the server special case are gone.
- TS-3: daemon and protocol derive empty flags the same way.
- New `--print-flags` option on `scripts/test-scoped.mjs`: it prints each package's parsed flags as JSON and exits before any git diff.
- The plan output gains a `flags:` line under each package that has tests to run.
- Test selection is unchanged.

## Tests
- New `scripts/test-scoped.test.mjs` (4 tests): it spawns `--print-flags` and compares with each `package.json`, checks desktop's and server's explicit flags, the parser, and that it throws on an unsupported script.
- `node --test scripts/test-scoped.test.mjs` (through heavy.sh): 4 pass. With the parent's `test-scoped.mjs` restored: 2 pass, 2 fail.
- End to end: a whitespace edit to `privateAllow.test.ts`, then `pnpm test:scoped --no-e2e`: exit 0. It ran `tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test src/test/privateAllow.test.ts` with 2 pass, 0 fail. The edit was reverted.
- `node scripts/test-scoped.mjs --dry-run --no-e2e`: exit 0, plan unchanged. No TypeScript changed, so no typecheck applies.

## Review
- `audit-1219/qa/reviews/BG-TS-1.md`: round 1, verdict pass, no blocking items, covering d381009388a9ce9545b0ccf0f1146358e67f3aab. The branch head is d38100938, so it equals the reviewed head. At review the base was `origin/build` bf76608f6, equal to the merge-base, and the merge was clean.

- **Integration (INT-1225):** this head was merged on build bbd7b0f67 together with QF-I, TAB-2, MA-2, TAB-2b and QF-F1. The merges had no conflicts, both trees typecheck with 0 errors, and no test fails only on the merged tree. An independent check of the raw logs agrees (`audit-1219/recovery/INT-1225.md`). It lands as a merge commit pinned to this head.

## Notes
- On the branch head, `scripts/test-scoped.mjs` reads each package's `scripts.test`, and desktop's script carries `--experimental-test-module-mocks`, so desktop's per-package flags now carry it. This closes the `test:scoped` gap that NM-D1's PR noted.
- A package `test` script with quotes, `&&` or no `tsx` now makes `test:scoped` fail loudly rather than guess.
- Minor, left open: a change to `test-scoped-flags.mjs` alone triggers no test, because the stem match covers only `test-scoped.test.mjs`. `build` has moved since review 1 (49 commits), so merge it before merging.
- No product behaviour change and no screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
