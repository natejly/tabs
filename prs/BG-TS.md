# BG-TS: test:scoped uses each package's own test flags

## What and why
`pnpm test:scoped` gave desktop tests only `--tsconfig tsconfig.web.json`, missing `--experimental-test-module-mocks` that `pnpm test` passes. A branch touching privateAllow.test.ts or privatePopupAllow.test.ts failed with "mock.module is not a function". Now the tsx and node:test flags are parsed from each package's own `scripts.test`, so they cannot drift (server's `--test-timeout=120000` included). The hard-coded table and server special case are gone. Test selection is unchanged.

Findings: TS-1, TS-2, TS-3 (spec qa/fix-BG-TS.md).

## Changes
- scripts/test-scoped.mjs, new scripts/test-scoped-flags.mjs (parser), new scripts/test-scoped.test.mjs.
- New `--print-flags` option; the plan output shows a `flags:` line per package.

## Tests
- `node --test scripts/test-scoped.test.mjs`: 4 pass. Against the parent's test-scoped.mjs: 2 fail.
- `pnpm test:scoped --no-e2e` with a touched privateAllow.test.ts: exit 0.

## Behaviour changes
None for the product. A package `test` script with quotes, `&&` or no `tsx` now makes test:scoped fail loudly.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
