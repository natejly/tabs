## P130 Interface language 1 (settings-misc-09), every piece built

Rows built in this pass: settings-misc-09 (P130 part: tooling, picker, pseudo-locale, Settings, Library and menu strings). P131 (chat/coding/Bot strings) and P132 (browser/Stage, per-language plural rules, first real translation) are separate packages and are not merged yet.

Built:
- Message catalog: `packages/desktop/src/shared/i18n.ts` (shared by renderer and main). English text is the key; `t()`, `tn()` (plural forms via Intl.PluralRules), `msg()` (extraction marker), `fmtNumber`/`fmtDate`, `resolveLocale` (system -> first computer language with a catalog, else English), `registerCatalog` for real translations. `rich()` in `renderer/src/lib/i18nRich.tsx` for sentences with inline tags.
- Pseudo-locale `en-XA` (accented, +30% length, bracketed, placeholders and tags preserved). Offered in the picker only in Dev mode.
- Setting `language` (`system` | `en` | `en-XA`, default `system`), registry row `appearance.language`, server validation, Language picker (Combobox) on Settings > Appearance. Changing it remounts the renderer below the provider and tells main (`desktop:setLocale`), which rebuilds the menu bar from its English base tree (`appKeys.ts` `installMenu`/`relocalizeMenu`, `menuLogic.localizeMenu`; bookmark titles are left alone). Tray and native context menus translate each time they open.
- Tooling: `scripts/i18n.mjs` (`check` ratchet, `extract` -> `packages/desktop/i18n/en.json`, `baseline`, `codemod`), AST scanner `scripts/i18nScan.mjs`, CI step in `pr.yml`, `pnpm i18n` / `pnpm i18n:check`, docs in `docs/i18n.md`. The ratchet fails on any renderer file gaining hard-coded JSX text, text attributes/properties or toast/confirm strings; the ceiling is `i18n/baseline.json`.
- Extraction: about 1,400 messages. Every Settings page, every plugin Settings block and page, Settings search (including registry row names and page names), Library (pane, list, card, upload tray, backup), the app menu (File/Edit/View/Tab/Bookmarks/Help items), tray menu and the Open File dialog. Module-level option lists became getters so they follow the language.
- Tests: `src/test/i18n.test.ts`, `scripts/i18n.test.mjs`, `main/menuLogic.test.ts` (localizeMenu). Registry count tests bumped by one on purpose (the new row).

Left out (with reason): none for this package. Not done because they belong to later packages: chat/coding/Bot surfaces (P131), browser strip, Stage, onboarding, per-language plural categories and the first shipped translation (P132). Strings in Electron's own role-labelled menu items (Copy, Quit...) are passed through the catalog too, so they translate once a catalog has them; the OS-level app language is not switched.

Settings added: `language` default `system`.

QA should check later: switch Settings > Appearance > Language to Pseudo (Dev mode) and look through Settings, the Library tab and the menu bar for English that stays unbracketed (hard-coded text, template-literal strings are not detected by the ratchet); check layout at +30% length; check the dialog stays open on the Appearance page after switching (the tree below the provider remounts); check the menu bar rebuilds with accelerators and Cmd+W/Dev mode items intact; check `pnpm i18n:check` in CI. Unverified: Electron/packaged runs (no Electron run in this pass).

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
