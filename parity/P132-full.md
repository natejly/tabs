## P132 Interface language 3: browser, Stage and remaining surfaces (settings-misc-09, part), every piece built

P130 (#1755) and P131 (#1764) are merged; no first-round P132 PR existed. The whole package was built on `feat/parity-p132` from origin/build.

### Built
- Browser strip, toolbar, omnibox, address bar, site info, bookmarks (bar, star, manager), downloads (button, rows, page), new tab page, popout, Stage (grid, panels), page chips, quick look, viewers (image, annotator, office docx/pptx/sheet, docs, file viewers, in-place editor toolbars), meetings (live, host, notes, start dialog), onboarding (welcome, coding agents, connect, meet bot, phone access), setup checklist, Usage, Diagnostics, Health, Activity, Apps pages, devices, SSH environments, Google accounts/calendar/mail, Chrome import, vault, backup, themes editor, widgets: all hard-coded text now reads through `t()` / `tn()` / `rich()` (about 2,100 strings in 156 files, plus the new files other packages added since: CodingAgentsMore, ReadAloudBar). The ratchet ceiling is now 0: `pnpm i18n:check` fails on any new hard-coded text in a `.tsx` file.
- Mixed sentences (links, code, counts) became one message each (`rich()`), and the codemod's `{v0}` leftovers for plurals became `tn()` pairs; "chart/image/item/message/call/..." suffix hacks are gone (22 sites).
- Native (main process) text: the page right-click menu (`webMenuLogic.ts`, `webMenu.ts`), page dialogs (Leave site, Open link, Quit with downloads, certificate picker, HTTP sign-in sheet, JS alert/confirm/prompt sheet), the quit-with-Bots prompt, the updater dialogs, Bot download prompt, Save as. `shared/pageDialogs.ts`, `shared/botDownloads.ts` too.
- Dates and numbers: `localeTag()` (English keeps the computer's own regional format; other languages use their tag) now drives every `toLocale*String` in the renderer (53 files), `fmtNumber`, `fmtDate`, new `fmtList`, `fmtRelative`. `formatRelative`, `formatShort`, `formatCountdown` and "All day" read through `t()` ("just now", "{n}m ago").
- Plural rules per language: catalog entries are keyed by the English plural form and hold `Intl.PluralRules` categories (Spanish: one / many / other).
- First real translation: Spanish (`es`, "Español"), `src/shared/i18n-es.ts`, about 480 messages covering the browser, Stage, bookmarks, downloads, meetings, onboarding, page dialogs, updater, time words and the shared Settings words. Added to `UI_LANGUAGES` (protocol), `LOCALES`, the Settings > Appearance > Language picker, and `resolveLocale` (a computer set to es-MX picks it under "System"). Untranslated keys show English.
- Tooling: `scripts/i18n.mjs extract` now also reads `src/shared` (4,918 messages in `i18n/en.json`). `docs/i18n.md` documents dates, plurals, adding a language.
- Fixed on the way: 64 places where a local variable named `t` (a task, a thread, a tab) shadowed the `t()` import and would have thrown at run time (found by a type-checker pass over every `t(` call; renamed to the `tl` alias); a duplicate `t` import in `claude-code/sessions/actions.ts` that was already on origin/build.
- Tests: `src/test/i18n.test.ts` (Spanish plurals, dates, numbers, list; every Spanish key exists in en.json and keeps its placeholders), pop-out and tab-strip source-pin tests changed on purpose (the text is now wrapped in `t()`).

### Left out
- iOS strings: reason 1-style scope cut in the package itself ("ios (separate catalog, out of scope)"); not built.
- Non-Spanish catalogs and the remaining ~4,400 Spanish messages (Settings pages, chat and coding text, server titles): the package asks for one real translation to prove the loop; the loop is proven and the rest shows English. Not a reason from the allowed list: a translator pass, not code.
- Tool-step phrases and presentation titles a server tool writes itself (`toolLabel`, `stepPhrase`) stay English ids; same note as P131.

### Settings added
None (`language` gains the value `es`).

### QA should check later
- Settings > Appearance > Language: Español. Walk the browser strip, toolbar, omnibox, right-click menu, bookmarks, downloads, new tab page, Stage, a meeting, onboarding, Usage, Diagnostics. Page dialogs (Leave site, mailto) and the updater dialogs are native and unrun.
- Pseudo (Dev mode): anything still unbracketed is hard-coded text the ratchet cannot see (template literals outside JSX).
- Dates in Spanish (month names), number grouping (1.234,5), "hace 5 min".
- A computer set to es-MX with Language = System.
- Unverified: no Electron run in this pass; failing guards on origin/build unrelated to this package (raw `<button>` in AddressBar, REFERENCE.md stale, CSS grid/duration ratchets, `devices.server` data-setting, cli-chat typecheck) were left alone.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
