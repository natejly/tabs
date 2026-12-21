# BG-E2E: every e2e spec loads

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/bg-e2e`, branch `fix/bg-e2e-load`, cut from origin/build (68a506a21, after PR #1789 i18n languages). Node v22.23.5. No product code changed in this spec step.

## Scope
Make the Node-native load of the locale catalogs (`packages/desktop/src/shared/i18n-<lang>.ts` -> `locales/<lang>.json`) valid under Node 22.23.5, and confirm the genui WIP is not needed.

## Findings

| id | status | evidence | fix plan |
|---|---|---|---|
| 1 (loader fails on every spec importing settingsNav) | **refuted as worded, underlying defect confirmed** | `playwright test -c e2e/playwright.config.ts --list` at origin/build: `Total: 5117 tests in 520 files`, zero load errors. 523 `*.spec.ts` on disk; the 3 not listed (`pr/friction-2026-11-05-u3`, `pr/settings-registry`, `pr/wt-mem-ranking`) hold only `@quarantine` tests, which the default `grepInvert` skips. 118 spec files import `settingsNav` and all list. Reason: `settingsNav` -> `lib/nav.ts` -> `shared/i18n.ts`, which reaches the catalogs only through lazy `import('./i18n-xx')` inside `loaders`, never run at load. **But** a probe spec that calls `loadLocale('es')` under Playwright fails: `TypeError: Module ".../src/shared/locales/es.json" needs an import attribute of "type: json"` (Node ESM, all 10 catalog files `i18n-{es,de,fr,ja,ko,pl,pt-BR,ru,sv,zh-Hans}.ts` have the bare `import x from './locales/x.json'`, line 2). Probe deleted. | Add `with { type: 'json' }` to the 10 imports. tsconfig.base is `module: ESNext`, `moduleResolution: bundler`, so TS 5.3+ accepts it; Vite (electron-vite renderer) and tsx accept it. If the typecheck or the Vite build rejects it, fall back to a Playwright-side fix instead: no loader config change is needed for list. |
| 1b (--list counts before/after) | recorded | Before: 5117 tests in 520 files, 0 errors (log `$TMPDIR/bge2e-list-before.log`). After the fix: must be identical. | Record after count in the PR body. |
| 2 (genui WIP fa42f51cc: still needed?) | **already fixed** at origin/build | The WIP's 3 changes are all in build: `genui.spec.ts` sets `loop.toolSearch: 'off'` (line 20) and scopes the column to `SHOWN_CHAT .transcript-col` (line 49, a newer form than the WIP's `.transcript:visible`); `UI_GUIDE` says "call tool_search for ui_render ui_components". The guide-text unit test (`docs.test.ts:24`) is in build too. | Drop the WIP branch; keep nothing else from it. |

## Tests planned
- New unit test in `packages/desktop/src/test/i18n.test.ts` (or a new `i18nCatalogsLoad.test.ts`): spawn-free check that every `i18n-*.ts` import of a `.json` file carries `with { type: 'json' }` (read the source text), plus `loadLocale` for all 10 ids returns a non-empty catalog. The text check fails before the fix.
- Playwright probe kept as a real spec `e2e/pr/bg-e2e-load.spec.ts`: imports `openSettingsPage` and `loadLocale` for all 10 ids under the Playwright loader. Fails before (error above), passes after.
- `--list` before/after counts (above); i18n unit tests (7 pass at baseline); desktop typecheck.
- Up to 15 settingsNav specs across areas plus `genui.spec.ts`, each through heavy.sh (HEAVY_SLOTS=2) with its own PORT (48000-48989), BOATHOUSE_DATA_ROOT, --user-data-dir, BOATHOUSE_NO_FOCUS=1; record pass or fail per spec. Not the whole suite. Failures beyond loading are inventoried here, not fixed.

## Risks
- Import attributes in the Vite renderer build: verify with `electron-vite build` (through heavy.sh). The i18n lazy chunks must still split.
- Older bundlers or `scripts/i18n.mjs` that read these files as text: run the i18n script tests.

## Owner calls
None.

## Round 1
**Changed.** The 10 catalog files `packages/desktop/src/shared/i18n-{es,de,fr,ja,ko,pl,pt-BR,ru,sv,zh-Hans}.ts` now import their JSON with `with { type: 'json' }`. Nothing else in product code. The genui WIP is dropped (already in build, finding 2).

**Tests added.**
- `packages/desktop/src/test/i18nCatalogsLoad.test.ts` (2 tests): every `i18n-*.ts` has exactly one JSON import carrying the attribute; `loadLocale` fills a non-empty catalog for all 10 languages.
- `packages/desktop/e2e/pr/bg-e2e-load.spec.ts`: under the Playwright loader, imports `openSettingsPage` and calls `loadLocale` for all 10 ids.

**Proof they fail without the fix** (committed, then `git checkout HEAD~1 -- src/shared`, run, `git checkout HEAD -- src/shared`, tree clean): the unit file gives pass 1 fail 1 (the attribute check); the Playwright spec fails with `TypeError: Module ".../locales/es.json" needs an import attribute of "type: json"`. With the fix: unit 2/2 pass (9/9 with `i18n.test.ts`), spec 4/4 pass (4 projects).

**`--list` counts.** Before: 5117 tests in 520 files, 0 load errors. After (with the fix, and after merging origin/build): 5121 tests in 521 files (the +4 tests, +1 file is the new spec), 0 load errors. Finding 1 stays "refuted as worded": `--list` never ran the lazy catalog import, so only real use of a catalog failed.

**Other checks.** `pnpm typecheck` (desktop, node and web tsconfigs) clean, before and after the build merge. `electron-vite build` succeeds; main and renderer each emit 10 separate `i18n-<lang>` chunks, so lazy loading still splits. `pnpm test:scoped --no-e2e` passes.

**Sample e2e run** (small-light project, 1 worker, built app, heavy.sh): 14 settingsNav specs across areas plus `e2e/genui.spec.ts`: 76 tests, 50 passed, 2 skipped, 24 failed. No failure is a load error (no "import attribute" text anywhere in the log). Per spec:
- pass: `audit-memory`; genui 29 of 30.
- fail (inventory, not fixed): `genui.spec.ts` golden faq-accordion; `feat-any-provider` (1); `feat-chat-activity` (3 of 6: working row, reduced motion, avatar pref); `feat-cursor-cli-engine` (2); `feat-midnight-theme` (1 of 4: Midnight pick in Settings); `feat-settings-get-started` (1); `feat-skip-permissions-mode` (2); `feat-worktree-settings` (1, renderer console error); `fix-desktop-nav-pane-specs` (1); `fix-shell-settings-friction-1122` (3 of 7); `friction-2026-11-05-u5` (2 of 3); `qa-1026b-ui-keys` (4 of 13, the app-chord keys); `ux-states` (1, double-click approve); `wt-mem-ctxtree` (1).
- Typical causes in the log: `locator.click` timeouts and "element(s) not found" (the Settings page UI moved), and renderer console errors. These are separate from loading and belong to the settings and chord packages (NM-*, QF-*, KB-1, BG-DL); the full list is in `$TMPDIR/bge2e-e2e.log`.

**Left out.** Fixing those 24 e2e failures (out of scope; inventory only). **Decisions.** Fixed the import attribute (not the loader config); no owner calls.
