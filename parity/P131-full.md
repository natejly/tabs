## P131 Interface language 2: chat, coding and Bot surfaces (settings-misc-09, part), every piece built

No first-round PR existed for P131; the whole package was built on `feat/parity-p131` from origin/build (after P130, #1755, merged).

### Built
- Chat, composer, cards, coding session tab, sidebar, palette and Bot surfaces: every renderer file in components (Chat, Composer*, Context*, ThreadSection, Sidebar, Bot*, entries/*, composer/*, overlay/Overlay (the palette), apps/*, Workers, Markdown, FileMenu, model pickers, dialogs), plugins/claude-code (all of tab/, sessions/, Settings blocks), claude-plan, codex-cli, cursor-engine, coding, pulls, issues, code-mcp, routines, watches, botcomputer, computer, handoff, waiting, missions, canvas, genui, mcp, workflows, plus App, ui, context and ui/* now reads its text through `t()`/`tn()`/`rich()`. About 3,200 strings; the ratchet ceiling fell from 5,353 to 2,182 (what is left is the browser strip, Stage, meetings, onboarding, office/docs viewers, Usage/Diagnostics pages: P132 and later).
- Text assembled in the middle of a sentence (links, bold names, counts, plurals) is one message with `rich()` or `tn()`; template-literal toasts (settle, pin, archive, group, snooze, copy, trash, routine run) are messages too.
- Server-originated strings carry message ids: `Msg { id, args }` (protocol `display.ts`; the id is the English template, the catalog key). `emitNotice` takes a `Msg` and publishes both `text` (English, for older clients and the status patterns) and `msg`; the notice entry body can carry `msg`. `approvalTitleMsg()` returns the fixed card title as template plus the Bot; `approvalTitle()` is its English fill, so inbox, voice and notifications read as before. The desktop shows `tMsg(msg)` for notice toasts, notice rows and approval card titles and the Needs you, Always allow and Allow for this chat labels. Seven notice sites (model fallback, retry, restart x2, oversized image, offline computer, Library auto-save, tab limit, chat model gone) now send ids.
- Catalog tooling: `scripts/i18n.mjs extract` also collects every `msgOf('...')` literal in the server and protocol and the fixed approval titles in `display.ts` (with the `?` forms); the scanner accepts the `tl` alias used where a local variable is named `t`. `clients/browser-extension/display.js` regenerated. Docs: `docs/i18n.md` (Messages from the server).
- Tests: protocol `display.test.ts` (approvalTitleMsg), server `notices.test.ts`, desktop `chatToasts.test.ts` (a notice with an id shows in the chosen language, English as fallback). Three tests that pinned source literals were changed on purpose (composerUi x2, popOut): the text is now wrapped in `t()`.

### Left out
- Server presentation titles a tool writes itself and tool-step phrases (`toolLabel`, `stepPhrase`) stay English ids: they are built from the tool input at run time and show in English until the catalog has the sentence. No row is cut for that; it needs per-tool templates, owned by P132's translation pass.
- Non-JSX template-literal strings the ratchet cannot see (it only scans `.tsx` JSX text, attributes, toast and confirm calls): the ones in the chat/coding surfaces were converted by hand (listed above); a stray one may remain. QA with the pseudo-locale.

### Settings added
None (uses `language` from P130).

### QA should check later
Pick Pseudo (Dev mode) in Settings > Appearance > Language and walk chat, composer, an approval card (title, Allow for this chat, Always allow), the coding session tab (transcript, composer, files, details, commit sheet, sessions list), the palette, Bot editor, Pull requests and Issues. Everything should be bracketed and accented except user content. Trigger a model-fallback or restart notice and check the toast is bracketed too. Check layout at +30% length (composer chips, sessions rows, sidebar). Unverified: no Electron run in this pass.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
