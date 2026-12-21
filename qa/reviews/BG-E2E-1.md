# BG-E2E review 1 (fix/bg-e2e-load, 2ba53f33a)
Verdict: pass.

## Base
- origin/build is bf76608f6; branch is 0 behind, 2 ahead (fix commit 168ad6189 plus a merge of build). `git merge-tree --write-tree` shows no conflict.
- Diff vs build: 10 `i18n-<lang>.ts` (one line each, `with { type: 'json' }`), new unit test, new e2e spec. Nothing outside scope.

## Closed items
- Import attribute on all 10 catalogs: confirmed in the diff; the unit test counts exactly one JSON import per file.
- Unit test fails without the fix: restored the 10 files from 68a506a21; `i18nCatalogsLoad.test.ts` gives pass 1 fail 1. Restored, tree clean.
- Playwright spec fails without the fix: `TypeError: Module ".../locales/es.json" needs an import attribute of "type: json"`. With the fix, 4/4 pass.
- `--list`: 5121 tests in 521 files, no load errors (+4 tests, +1 file, the new spec).
- Typecheck (desktop node and web): clean.
- i18n unit tests with the new file: 9/9 pass.
- `electron-vite build` succeeds; 10 `i18n-*` chunks in renderer assets and 10 in main output, so lazy splitting is intact.
- `pnpm test:scoped --no-e2e`: exit 0.
- Genui WIP: dropped as already in build; not re-litigated (spec evidence in qa/fix-BG-E2E.md).

## Blocking items
None.

## Minor
- No handoff note at audit-1219/handoff/BG-E2E.md (pkg-common.md asks for one; the spec's Round 1 holds the content).
- The sample e2e run in the spec shows 24 failures that are not load errors; they are inventoried, not fixed, by design. I did not re-run them.

## Commands (all through heavy.sh)
- tsx --test i18nCatalogsLoad.test.ts i18n.test.ts: 9 pass.
- `pnpm typecheck` (desktop): exit 0.
- playwright e2e/pr/bg-e2e-load.spec.ts: 4 pass; `--list`: 5121/521.
- Failure proofs as above.
- `pnpm test:scoped --no-e2e`: exit 0.
- `electron-vite build --outDir $TMPDIR/r1out`: exit 0.
