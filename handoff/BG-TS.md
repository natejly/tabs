# BG-TS handoff (round 1, fix/bg-test-scoped-flags, d38100938)

Base origin/build bf76608f6 (unchanged at fix time, no merge needed). Spec: qa/fix-BG-TS.md (Round 1 section). PR body: prs/BG-TS.md.

## Changed
- scripts/test-scoped.mjs: flags per package via pkgFlags (reads packages/<p>/package.json scripts.test); `--print-flags` runs right after chdir, before git diff; run line is `tsx <pre> --test <post> <files>`; `flags:` line in plan output.
- scripts/test-scoped-flags.mjs: flagsFromTestScript (separate module because test-scoped.mjs runs git at import).
- scripts/test-scoped.test.mjs: 4 tests (spawn --print-flags vs package.json, desktop/server explicit flags, parser, throws).

## Verified
- `node --test scripts/test-scoped.test.mjs`: 4 pass.
- Failure proof: `git checkout d38100938~1 -- scripts/test-scoped.mjs`, same test: 2 pass 2 fail; restored, tree clean.
- E2E: whitespace edit of privateAllow.test.ts, `heavy.sh pnpm test:scoped --no-e2e` exit 0, log $TMPDIR/bgts-scoped-e2e.log; reverted.
- Final `pnpm test:scoped --no-e2e`: scripts test 4 pass, exit 0 (log $TMPDIR/bgts-scoped.log). No typecheck: no TS changed.

## Pitfalls
- node_modules was missing at start; `pnpm install --frozen-lockfile` via heavy.sh took a while queued (first attempt was terminated, second finished in 8s).
- Scripts tests only run in test:scoped when test-scoped changes.
