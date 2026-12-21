# P94 Bookmarks: star, bar, menu and manager (full pass)

Branch feat/parity-p94. No earlier PR existed for this package; every row was built here.

## Rows built
- chrome-behavior-031 Bookmarks menu: new top-level "Bookmarks" menu (Bookmark Manager Cmd+Opt+B, Bookmark This Tab Cmd+D, Bookmark All Tabs Cmd+Shift+D, Always Show Bookmarks Bar, the bar's bookmarks with folders as submenus, Other Bookmarks submenu). Rebuilt from the renderer's list (main/bookmarksMenuLogic.ts, appKeys.patchMenu). The same check item sits in View.
- chrome-behavior-076 Star bookmark dialog: star at the right end of the omnibox pill (outline, blue fill when saved); click or Cmd+D saves and opens the bubble (Name, Folder, Remove, Done); Esc or an outside click keeps the bookmark as saved.
- chrome-behavior-113 Bookmark bar: under the toolbar, Cmd+Shift+B in a web tab toggles it (elsewhere the chord still cycles the layout), always on the New tab page, right-click Open in new tab / background / Open all / Edit / Delete, Other bookmarks at the right, overflow chevron, drag to reorder, drop into folders, drop a page icon from the address bar.
- chrome-visual-091..095: 34 px bar, 28 px buttons (16 px favicon, 6 px gap, max 150), 4 px between, 6 lead / 8 trail, 2x16 separator with 8 px padding, 12 px label, pill hover radius 14, drop indicator 2 px.
- Own store: new plugin packages/server/src/plugins/bookmarks (SQLite collections bookmarks + bookmarkmeta; owner-only routes; no tools, so no Bot reads them). Chrome's imported bookmarks are copied once (with folder paths) the first time the store is read while empty; the sealed copy stays in main.
- Bookmarks in omnibox suggestions (ahead of imported rows) and in the New tab page's Bookmarks group. Favorites (Bots, canvases, sessions) stay separate.
- Manager: Cmd+Opt+B or Bookmarks > Bookmark Manager; search, folder picker, open, edit (name, URL, folder), delete, move up/down, new folder.

## Left out
None.

## Settings added
- showBookmarksBar (boolean, default false): "Always show bookmarks bar", Settings > General > Browser (registry id general.show-bookmarks-bar).

## Decisions
- The manager is a dialog (like History), not a Stage tab kind.
- Cmd+Opt+B is a coding session tab's Switch branch; there the Bookmarks menu opens the manager. Cmd+Shift+B stays Cycle layout outside a web tab (webMeaning 'bookbar').
- The Chrome copy runs when the store is read and Chrome bookmarks exist; a Chrome import done later is picked up at the next app start.

## QA later
Real Electron: menu bar contents and the check marks, Cmd+D from the page and from the address field, Cmd+Shift+B from a page vs the chat, star bubble focus and Esc, bar overflow at narrow widths, drag reorder and drop on a folder, NTP bar, the Chrome copy against a real profile, glass/dark looks of the bar and bubble. Tests changed on purpose: shortcuts.test.ts no longer forbids "Mod Opt B" on the sheet (Bookmark manager owns it); settings-registry.test.ts counts 252 / 197.
Known failures not from this PR: contract.test.ts (a), gate list, (d), (e); history chord row in shortcuts.test.ts; codeNoteKeys and termKeys tests; desktop typecheck ModelSelect.tsx(45).
