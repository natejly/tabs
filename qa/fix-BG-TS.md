# BG-TS: test:scoped uses each package's own test flags

Base origin/build bf76608f6. Worktree P/wt.noindex/bg-ts, branch fix/bg-test-scoped-flags. Source: PACKAGES-R1.md "BG-TS" (from NM-D1-4 review, minor 1).

## Scope
`scripts/test-scoped.mjs` and one new test, `scripts/test-scoped.test.mjs`. No core file. No change to which tests are picked.

## Findings

| id | status | where | fix plan |
|---|---|---|---|
| TS-1 desktop tests lose `--experimental-test-module-mocks` | confirmed | test-scoped.mjs:27 hard-codes `tsxArgs = { 'packages/desktop': ['--tsconfig', 'tsconfig.web.json'] }`; packages/desktop/package.json:12 `test` also passes `--experimental-test-module-mocks`. `mock.module` is used in src/test/privateAllow.test.ts:14 and privatePopupAllow.test.ts:12, so a branch touching either fails under test:scoped ("mock.module is not a function") and passes under `pnpm test` | derive the flags from the package's own `test` script (below) |
| TS-2 server `--test-timeout=120000` hard-coded | confirmed (drift risk, not a bug today) | test-scoped.mjs:98 `p === 'packages/server' ? ['--test-timeout=120000']`; same flag is in packages/server/package.json:12 | covered by the same derivation; the special case goes away |
| TS-3 daemon, protocol | no flags today | daemon `tsx --test src/*.test.ts`, protocol `tsx --test src/*.test.ts src/*/*.test.ts` | derivation returns `[]`, so nothing changes |

## Decision: read the script, not a shared constant
A shared constant would need package.json to import it (JSON cannot), so the two would still be two copies. Reading `scripts.test` from each package's package.json leaves one source of truth.

`flagsFromTestScript(script)` in test-scoped.mjs, splitting on spaces (the four scripts have no quotes):
- find the `tsx` token; take every token after it up to the first `--test` token, verbatim (this keeps `--tsconfig tsconfig.web.json` and `--experimental-test-module-mocks`, and a flag's value stays next to its flag);
- after `--test`, keep only tokens starting with `-` (the server's `--test-timeout=120000`); drop the globs;
- no `tsx` token (a script that is not a tsx run): throw with the package name, so a changed script fails loudly instead of running with no flags.

The run line becomes `tsx <pre flags> --test <post flags> <files>`, the same order the package scripts use. The `tsxArgs` table and the server special case are deleted.

For testability add a `--print-flags` option: after `chdir(root)`, print `JSON.stringify({pkg: {pre, post}})` for the four packages and exit 0, before any git diff. `--dry-run` also prints one `flags:` line per package that has tests. Selection logic is untouched.

## Tests (scripts/test-scoped.test.mjs, run with the scripts tests: `pnpm exec tsx --test ../../scripts/test-scoped.test.mjs` from packages/server, which is how test-scoped runs script tests)
1. Spawns `node scripts/test-scoped.mjs --print-flags` (fixed argv, no shell) and, for each of the four packages, reads package.json `scripts.test` and asserts every `-`-prefixed token before `--test` and every `-` flag after it is in the printed flags, and the printed flags contain nothing else. Direct form: desktop flags include `--experimental-test-module-mocks` and `--tsconfig tsconfig.web.json`; server includes `--test-timeout=120000`.
2. Unit cases of the parser against inline script strings (value flag kept with its value, globs dropped, no-tsx throws).
3. Drift guard: a fake script with a new flag added gives that flag, proving the result follows the script.

Fails on build: build prints no flags at all (`--print-flags` is unknown there and the script runs the real selection), so the spawn assertions fail. Proof per pkg-common: commit, `git checkout <parent> -- scripts/test-scoped.mjs`, run the test, restore.

End-to-end check (not a unit test): run `pnpm test:scoped --no-e2e` with a touched `privateAllow.test.ts`; it must pass instead of "mock.module is not a function". Do this with a throwaway whitespace edit to the test, then revert it before committing.

## Risks
- Someone later writes a `test` script with a quoted argument or `&&`: the parser would mis-split. The throw covers "no tsx"; also throw on any token containing a quote or `&`/`;`, so it fails loudly.
- A package script cd's or uses env prefixes (`QUARANTINE=1 tsx ...` is the separate quarantine script, not `test`): tokens before `tsx` are ignored on purpose.
- Scripts tests are only picked up when test-scoped itself changes (stem match scripts/test-scoped.test.mjs), as with the other script tests; they also run in the full suite via the scripts test step, if any. No new CI wiring.

## Round 1 (head d38100938, fix/bg-test-scoped-flags)
- Changed: scripts/test-scoped.mjs (tsxArgs table and server special case deleted; flags read per package; `--print-flags`; `flags:` line in the plan output), new scripts/test-scoped-flags.mjs (the parser `flagsFromTestScript`, split out because test-scoped.mjs runs git and tests at import, so a test cannot import it), new scripts/test-scoped.test.mjs (4 tests).
- Decision: parser in its own module instead of an export from test-scoped.mjs; throws on no tsx, no --test, or quote/`&`/`;`/`|` characters.
- Proof: parent d38100938~1 version of test-scoped.mjs gives 2 pass, 2 fail (the two --print-flags tests); restored, 4 pass.
- End-to-end: whitespace edit to privateAllow.test.ts, `pnpm test:scoped --no-e2e` exit 0 with `flags: --tsconfig tsconfig.web.json --experimental-test-module-mocks --test` (log $TMPDIR/bgts-scoped-e2e.log); edit reverted.
- Left out: nothing. No TS touched, so no typecheck needed.

## Owner calls
None.
