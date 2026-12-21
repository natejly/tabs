BG-E2E: locale catalogs load under Node 22 ESM

## Summary
- The 10 translated catalogs (`packages/desktop/src/shared/i18n-<lang>.ts`: es, de, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans) imported their JSON without an import attribute. Node 22's ESM loader, which Playwright uses for specs, refuses that with `needs an import attribute of "type: json"`. Each import now reads `with { type: 'json' }`.
- Finding 1 (loader): the defect is real but only shows when a spec calls `loadLocale`. `playwright --list` never runs the lazy catalog import, so it did not show it.
- Finding 1b (`--list` counts): 5117 tests in 520 files before; 5121 in 521 after (the new spec). No load errors either way.
- Finding 2 (genui WIP fa42f51cc): dropped. Its three changes are already in build.
- No other product code changed. TypeScript (bundler resolution), Vite and tsx all accept the attribute.

## Tests
- Added `packages/desktop/src/test/i18nCatalogsLoad.test.ts` (2 tests): every `i18n-*.ts` has exactly one JSON import carrying the attribute; `loadLocale` fills a non-empty catalog for all 10 languages.
- Added `packages/desktop/e2e/pr/bg-e2e-load.spec.ts` (4 projects): under the Playwright loader, imports `openSettingsPage` and calls `loadLocale` for all 10 ids.
- Both fail without the fix (unit: 1 of 2 fails; spec: the `import attribute` TypeError) and pass with it.
- `tsx --test i18nCatalogsLoad.test.ts i18n.test.ts`: 9 pass.
- `playwright e2e/pr/bg-e2e-load.spec.ts`: 4 pass. `--list`: 5121 tests in 521 files.
- `pnpm typecheck` (desktop, node and web): exit 0.
- `electron-vite build`: succeeds; 10 `i18n-<lang>` chunks in the renderer and 10 in main, so lazy splitting is intact.
- `pnpm test:scoped --no-e2e`: exit 0.

## Review
- `audit-1219/qa/reviews/BG-E2E-1.md`: round 1, verdict pass, covering head 2ba53f33a. The branch head is 2ba53f33a, so it equals the reviewed head. Base was current with origin/build; merge-tree clean.
- No blocking items.

## Notes
- A sample e2e run (14 settingsNav specs plus genui, 76 tests) gave 50 pass, 24 fail, 2 skipped. None of the failures is a load error. They are timeouts and moved Settings UI, inventoried in the spec and left to the settings and chord packages (NM-*, QF-*, KB-1, BG-DL). The reviewer did not re-run them.
- The fix commit message is "wip"; squash on merge if a cleaner history is wanted.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
