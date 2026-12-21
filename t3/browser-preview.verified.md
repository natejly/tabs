# T3 browser-preview vs Tabs: verified table

Tabs source: wt-graph (origin/build checkout). Counts: have 19, partial 19, missing 17, cut 0, not_applicable 0. Rows corrected: 7 (07, 05, 08, 14, 22, 33, 53).
"Checked" = I read the cited code myself (Y) or only accepted the mapper's claim after a spot grep (n).

| id | name | final status | changed | checked | note |
|---|---|---|---|---|---|
| 01 | Browser tabs beside the chat | partial | no | Y | Desktop webviews only; view.ts screencast not on iOS. |
| 02 | Navigation chrome | have | no | Y | WebTab.tsx act back/forward/reload/stop, find, loading bar. |
| 03 | Address bar URL or search | partial | no | Y | webUrl.ts LOCAL regex covers localhost/IP/[::1], not *.localhost; SEARCH_ENGINES 4 engines. |
| 04 | New-tab start page | have | no | n | |
| 05 | Per-project browsing history | partial | text | Y | Also has "Clear browsing history" in chromeimport/BrowserSettings.tsx; still global, no incognito. |
| 06 | Favicons | have | no | n | |
| 07 | Dev server discovery | partial | YES (was missing) | Y | server/plugins/claude-code/ports.ts (lsof LISTEN, ps -E env marker BOATHOUSE_CC_SESSION, process-tree check), route GET /api/claude-code/sessions/:id/ports (routes.details.ts:75), Servers section in claude-code/tab/Details.tsx:191 with click-to-open preview. Gap: only servers started by a coding session's agent; no terminal attribution, not on NewTabPage, 2.5 s poll on demand. |
| 08 | Stop a dev server | missing | text | Y | The list exists now (row 07) but Details.tsx rows have no Stop; no kill route. |
| 09 | Script previewUrl/autoOpen | missing | no | Y | |
| 10 | Find on page | have | no | Y | WebTab.tsx find bar. |
| 11 | Page zoom | partial | no | Y | main/web.ts:111 only; no indicator/menu/default/persist. |
| 12 | Appearance override | partial | no | Y | Agent action only. |
| 13 | Device toolbar | partial | no | Y | Agent resize only. |
| 14 | Tab utilities menu | partial | text | Y | webMoreItems (lib/webBar.ts) has no hard reload/clear cache/clear cookies; Settings has "Sign out everywhere" (app-wide, not per tab). |
| 15 | Open in system browser | have | no | Y | webBar.ts "Open in Chrome". |
| 16 | Browser profiles | missing | no | Y | |
| 17 | Import from other browsers | partial | no | n | Chrome only. |
| 18 | Default browser | missing | no | Y | index.ts:221 only boathouse schemes. |
| 19 | Open links in setting | missing | no | Y | |
| 20 | Terminal-opened pages | missing | no | n | niche; macOS host skipped by T3 too. |
| 21 | Workspace HTML/PDF in browser | have | no | n | |
| 22 | Tab management | partial | text | Y | Reopen exists: Stage.tsx:224 Mod+Shift+T, lib/stage.ts closed stack (CLOSED_MAX 10; web kind reopens, newtab/botweb/browser do not). Still no Duplicate, Close others/to the right (tab menu at Stage.tsx:252-266 has Move/Send/Pin/Close/Split), no confirm before closing an agent-used tab. |
| 23 | Tab audio | missing | no | Y | |
| 24 | Popups and new tabs | have | no | n | |
| 25 | Permission and safety prompts | partial | no | Y | web.ts:98 comment: no certificate-error listener on purpose (Electron UAF); no beforeunload owner prompt (only Bot dismiss in botRelayShim.ts). Fullscreen covered by fix-browser-compat. |
| 26 | Sign-in compatibility | partial | no | Y | No app.on('login'). |
| 27 | Downloads | have | no | n | |
| 28 | Context menu / spellcheck | have | no | n | Tabs adds Inspect, which T3 omits. |
| 29 | Load-failure page | have | no | n | |
| 30 | Crash recovery | partial | no | Y | Only main-window render-process-gone reporting (crashes.ts:74); no guest reload. |
| 31 | App shortcuts from page | have | no | n | |
| 32 | Floating preview | missing | no | Y | |
| 33 | Separate preview window | missing | YES (was partial) | Y | lib/popout.ts POP_TYPES = canvas, doc, file, attachment, ui: web tabs cannot pop out. Page window.open popups are OS windows (popups.ts) but that is not the same feature. |
| 34 | Screenshot capture | partial | no | Y | capturePage only to Bot/Preview; no save-to-disk toast. |
| 35 | Screen recording | missing | no | Y | |
| 36 | Element picker | partial | no | Y | Single element. |
| 37 | Picked-element context | partial | no | Y | shared/pickElement.ts fields; no getComputedStyle or React source anywhere in main/shared. |
| 38 | Live style tweaks | missing | no | Y | |
| 39 | Voice in annotations | missing | no | n | |
| 40 | Agent tab tools | have | no | Y | tool.ts ACTIONS, MAX_TABS. |
| 41 | Agent page snapshot | have | no | Y | read_page, get_text, find, screenshot, console, status. T3 also returns network entries and a timeline; Tabs console gives messages plus failed loads only (minor). |
| 42 | Agent page actions | have | no | Y | hover/select/drag/upload/wait_for/key/type/click/scroll all in ACTIONS. |
| 43 | Agent JS evaluation | have | no | Y | preview tabs only by design. |
| 44 | Agent dialogs/pickers/downloads | partial | no | Y | |
| 45 | Agent viewport/appearance | have | no | Y | resize, appearance in ACTIONS. |
| 46 | Agent recordings | missing | no | Y | |
| 47 | Shared control | have | no | Y | control.ts. |
| 48 | Agent access switch | have | no | Y | index.ts defaultEnabled true. |
| 49 | Off-screen tabs | have | no | n | |
| 50 | Headless streamed tabs | partial | no | n | |
| 51 | Preview tunnel | missing | no | n | |
| 52 | Port forwarding | missing | no | n | |
| 53 | Visual replies | partial | text | Y | genui ui_render (spec-based in-chat widget card, parse check only) and canvas pages exist; no raw-HTML inline render and no headless PNG/console preview before showing. |
| 54 | MCP Apps | missing | no | n | |
| 55 | Capture retention | missing | no | n | |
