## P53 rest: rows built in this pass
- chrome-behavior-116 New tab most-visited tiles: "Most visited" tile section (favicon + title, up to 6, one per site) at the top of the New tab, from `chromeOwner.top(botId)`.
- browser-preview-05 / threads-projects-49 per-project history: owner tabs tell main which Bot's tab set they belong to (`chromeOwner:tabBot`); recorded visits carry `botIds`; `history(q, botId)` and `top(botId)` filter by it. History page has a "This Bot / Everything" segmented control.
- threads-projects-49 Back / forward: window-level history of focused Stage tabs (`lib/stageHistory.ts`), Mod+[ / Mod+] and the menu/swipe/mouse buttons step it when a non-Browser tab is in front (a Browser tab keeps stepping its own pages); Back/Forward buttons in the top rail. Reopen closed tab (Mod+Shift+T) already existed.
- Favicons in the History rows (the leftover from the first pass).

## Left out
None.

## Settings added
None.

## QA should check
Visit pages in two Bots' Browser tabs, open History (Cmd+Y) and flip This Bot / Everything; imported (Chrome) rows only show under Everything; New tab tiles per Bot (empty until that Bot has visits); switch among a code tab, a doc and the chat then Cmd+[ / Cmd+] and the top-rail buttons (disabled with nothing to go to); Browser tab keeps its own Back/Forward. Nothing was run in Electron.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
