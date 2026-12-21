# BG-E2E: locale catalogs load under Node 22 ESM

## What changed and why
The 10 translated catalogs (`packages/desktop/src/shared/i18n-<lang>.ts`) imported their JSON without an import attribute. Node 22's ESM loader, which Playwright uses for specs, refuses that: `Module ".../es.json" needs an import attribute of "type: json"`. Each import now reads `with { type: 'json' }`. TypeScript (bundler resolution), Vite and tsx all accept it. No other product code changed.

`playwright --list` did not show the defect, because the catalogs load lazily and `--list` never runs them. The defect appears as soon as a spec calls `loadLocale`. The genui WIP (fa42f51cc) is dropped: its three changes are already in build.

## Finding ids
1 (loader, confirmed as a runtime defect, not a `--list` error), 1b (`--list` counts), 2 (genui WIP, already fixed). See `audit-1219/qa/fix-BG-E2E.md`.

## Tests and proof
- `src/test/i18nCatalogsLoad.test.ts` (2 tests) and `e2e/pr/bg-e2e-load.spec.ts` (4 projects). Both fail at the parent commit (unit 1 of 2 fails; the spec shows the `import attribute` TypeError) and pass with the fix.
- `--list`: 5117 tests in 520 files before; 5121 in 521 after (the new spec); no load errors either way.
- Desktop typecheck clean; `electron-vite build` succeeds and the renderer still emits 10 `i18n-<lang>` chunks; `pnpm test:scoped --no-e2e` and `i18n.test.ts` pass.
- Sample e2e: 14 settingsNav specs plus genui, 76 tests: 50 pass, 24 fail, 2 skipped. None of the failures is a load error; the per-spec inventory is in the spec file.

## Behaviour changes the owner will notice
None.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
