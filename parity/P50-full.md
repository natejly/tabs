## P50 Omnibox behaviour: every row built

Rows built in this pass (9 of 9):
- browser-preview-03: Kagi and Ecosia engines, a Custom engine with a `%s` template (validated: http/https + `%s`), `*.localhost` opens as http.
- chrome-behavior-062 / chrome-behavior-070: Cmd/Opt+Enter new foreground tab, +Shift background tab, Shift+Enter new window, Ctrl+Enter `www.<word>.com`; clicks on rows take the same modifiers.
- chrome-behavior-065: idle address shows the site name only; Settings "Always show full URLs" (and the right-click check) keeps scheme, host and path. "Not secure" for http was already in SiteInfo (P51).
- chrome-behavior-067: remote search suggestions (engine suggest endpoints fetched in main, no cookies), up to 4 rows after the search row. Rows were already 40 px.
- chrome-behavior-068: a leading `?` forces a search for what follows.
- chrome-behavior-069: keyword search mode: type an engine/site name (wikipedia.org, youtube.com, amazon.com, github.com, each engine's host) then Space or Tab, get a "Search <site>" chip; Backspace on empty or the chip x leaves it.
- chrome-behavior-072: right-click menu on the address field: Cut, Copy, Paste, Paste and go / Paste and search (newlines stripped), Select all, Always show full URLs. Also on the New tab page field.
- chrome-behavior-077: the site icon drags the page address out as a link.

Rows left out: none.

Settings added (server defaults + validation, registry rows, Settings > Browser): `searchTemplate` (default empty; shown when engine is Custom), `searchSuggestions` (default off: typing is sent to the engine only when the owner turns it on), `showFullUrls` (default off). Default engine stays Google (unchanged).

Tests: `packages/desktop/src/test/omniEnter.test.ts` (? search, *.localhost, template, modifier map, keywords, suggestion parsing); `browserTab.test.ts` updated on purpose for the two new `addrParts` fields.

Typecheck: protocol clean; server only the 17 baseline cli-chat errors; desktop has no errors in touched files (other errors are in files this change does not touch). Desktop unit failures listed are in untouched areas (settingsFreeze, design-tokens, settingsNames etc.). `settings-registry.test.ts` row-count pin already failed on build (201 vs 187) before this change.

QA later: modified Enter in a real web tab (new tab / background / new window), keyword chip flow, Paste and go menu (clipboard IPC, menu position), drag the icon to Finder and another app, turn Search suggestions on per engine, Custom template round trip, idle URL elision in dark/light/glass, reason-5 style: suggestions never fire while off.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
