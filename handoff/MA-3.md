# MA-3 handoff (round 7, feat/ma-3-caps, head set at push; merge 343c5440d)

## Round 7
- Merged origin/build; only conflict was caps.ts (kept `isLocalRun(provider)` plus MA-3 resolve()). ui:ref produced no diff.
- Verified (logs /private/tmp/ma3r7-*.log): typecheck clean; caps.ma3+wires.ma3+computer-tool 47 pass; test:scoped --no-e2e 155+3 pass; e2e feat-ma-3-caps 2 pass; proof: caps.ts from 928a337d0 fails caps.ma3 test 18 (10 pass, 1 fail).
- Pitfalls: zsh does not word-split a variable holding "env X=1 sh heavy.sh", use `export HEAVY_SLOTS` then `sh $HV cmd`. heavy.sh queued ~10-20 min per job this round. Run tsx from packages/server with ./node_modules/.bin/tsx. Playwright needs `node scripts/build-canvas-kit.mjs && ./node_modules/.bin/electron-vite build` first (run from packages/desktop).

## Where things are
- Spec: audit-1219/qa/fix-MA-3.md (Rounds 1-7). PR body: audit-1219/prs/MA-3.md.
- Caps: packages/server/src/providers/caps.ts (resolve()), providers/models.ts (priceOf), plugins/local/runtime.ts, plugins/local/index.ts (listedLocal), plugins/computer/index.ts.
- UI: desktop components/ModelDetails.tsx, ComposerModel.tsx, lib/capChips.ts; styles.css selects.
- e2e: packages/desktop/e2e/pr/feat-ma-3-caps.spec.ts.

## Earlier rounds (short)
- R6: imageResults default `(b.imageResults ?? true) && !!vision`; list lookup `listedModel(full) ?? listedModel(model)`; test caps.ma3 18.
- R5: merged build 05f2bb194; gemma3 1b/270m false row before `^gemma-?3`; model registry (noteModels) outlives a test, reset ids you assert on; desktop unit tests need `--tsconfig tsconfig.web.json --experimental-test-module-mocks`.

## Left (minor)
- useEffortSupport starts null; offersScreen keeps its provider arg; Test this model button not built; locale catalogs not refreshed; full package suites run in the integration batch.
