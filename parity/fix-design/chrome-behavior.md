# Fix design: chrome-behavior (Chrome on macOS parity: tabs, omnibox, menus, shortcuts, downloads, find, history, site info, errors)

Build commit read: bf76608f6 (git objects only). Paths are under `packages/desktop/src` (written D/) unless they start with `packages/`. R/ = `D/renderer/src`, C/ = `R/components`.

Inputs: merged-rows-3.json (batch chrome-behavior: 120 rows; 43 PARTIAL, 1 DONE_RED, 40 DONE_UNTESTED, 0 MISSING, 0 NEEDS_REAL_ACCOUNT in scope), t3-drift-final.json items for this area: none, DECISIONS.md, inflight-files.json, PACKAGES-R1.md, PARITY-BACKLOG-2.md, NATIVE-MAC.md 4.1.

Drift between the check build 68a506a21 and bf76608f6 touches no file these rows cite (webGuard.test.ts, BookmarksHost.tsx, stage.css, toprail.css, downloads.ts, windowState.ts only), so every PARTIAL claim was confirmed against bf76608f6 with the greps named below.

Rules every package follows (from DECISIONS.md and the repo CLAUDE.md):
- Chrome's layout, metrics and behaviour win, in Tabs's own colours and the native Mac look (menus are native NSMenu, dialogs are sheets, tooltips use Tip).
- Window-level chords live only in `D/shared/appChords.ts`. Where Chrome's chord collides with an app chord, it is a web-focus meaning (the existing `webMeaning` table, `WEB_CHORDS`, `OWNER_TAB_CHORDS`): Chrome's meaning wins while an owner's Browser tab has focus; the app meaning stays everywhere else (DECISIONS.md, "Chrome window chords that collide"). KB-1 stands: Cmd+B stays the sidebar key, and the menu keeps no duplicate accelerators.
- Plugins first. No feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts. Selects for known option sets. The words "Dev mode". Every new string goes through `t()` and `pnpm i18n:check`.
- Each fix test must fail at bf76608f6. Test packages write tests for behaviour that exists; where a test shows the behaviour is incomplete, the package builds the missing part and says so in its spec.
- Menu rebuild state (recently closed, history, profiles) is pushed over the existing menu-state channel (`d.state()` in appMenu.ts), the way bookmarksSubmenu is fed, never by new IPC per item.

Sub-item calls are marked BUILD or NA. Every NA is also in the not-applicable list at the end.

---

### PCB-1: Chrome chords for a web tab (appChords.ts web-focus meanings: window, tab, find, reload, address bar)

PLAN.md note: after the precursors PRC-2 and PRC-3, put changes in `components/webtab/keys.ts` and `main/webparts/keys.ts`, not in WebTab.tsx or main/web.ts. Shortcuts only in appChords.ts.

Revision 1 (review cb-cv item 3): split because it had 13 sub-items, 11 of them BUILD. This package (PCB-1a) keeps sub-items 1, 3, 4, 5, 6 and 9 (chord table and web meanings: window, private window, jump, stop, home, search box, save, system print). The second half (sub-items 7, 11, 12, 13: open file types, profile switcher, email page, Help accelerator) is the new PCB-10 (PCB-1b), which waits for this package and for PCB-3. Added files: appMenu.ts (View > Stop accelerator, sub-item 4) and main/webGuard.test.ts (the red -018 test lives there; BG-DL is in flight and its inflight files do not list webGuard files, so the wait on BG-DL is an explicit waitsFor, not a file gate).

kind: fix. size: M.
Rows: chrome-behavior-001, -005, -012, -013, -014, -016 (chord half; -015 and -022 are PCB-10's; also the chord half of -002, -007, -061 via tests in PCB-T1).
Drift keys: none.

Confirmed at bf76608f6:
- appChords.ts:12 has newwindow `Mod+Alt+N` and privatewindow `Mod+Alt+Shift+N`; `new` is `Mod+N`; `newnote` is `Mod+Shift+N`.
- `webMeaning` knows step, jump 1-9, search, history, bookbar only. Cmd+Opt+1..3 are layout chords (appChords.ts `chatonly`, `splitlayout`, `fulllayout`).
- `stop: 'Mod+.'` is stop-run; the View > Stop item (appMenu.ts, id ID.stop) has no accelerator; WebTab.tsx:442 handles only Esc, :267 handles menu `stop`.
- WebTab.tsx:269 `else if (d === 'home') emit('new-tab')` ignores settings.homepage; only WebToolbar.tsx:131 honours it.
- No Cmd+Opt+F, Cmd+S, Cmd+Opt+P, Cmd+Shift+M web meaning; `fullkey` is Mod+O; `isWebUrl` refuses file:.

Sub-items:
1. BUILD: web meanings `window` (Cmd+N opens a new window) and `privatewindow` (Cmd+Shift+N opens a private window). The existing Cmd+Opt+N and Cmd+Opt+Shift+N chords and File items stay (they are the app meaning outside a web tab). Replay into the existing `openBrowserWindow` (lib/webTab.ts:138). (001)
2. NA: File > New Isolated Window (see NA list). (001)
3. BUILD: Cmd+Opt+1..9 jump to tab N (9 = last) as a web meaning, extending the Cmd+1..9 jump; Cmd+Opt+1..3 stay the layout chords outside a web tab. (005)
4. BUILD: Cmd+. stops a page load when a web tab has focus and a load is running (web meaning `stop`); elsewhere it stays Stop run. Give View > Stop the accelerator as a label-only `registerAccelerator: false` item. (012)
5. BUILD: Home (menu item, Cmd+Shift+H and toolbar) opens settings.homepage when set, else the New tab page. One function shared with WebToolbar.tsx:131. WebToolbar.tsx is NOT in this package's files (revision 2 non-blocking item): the function is a pure `homeTarget(settings)` exported from `R/lib/webTab.ts` (already in the files, next to `openBrowserWindow`); the webtab keys module calls it for the chord and menu item, and WebToolbar.tsx:131 already honours `settings.homepage`, so it is not changed here (if the spec agent finds it must edit WebToolbar.tsx, rule F8 applies: stop and re-run waves.mjs). (013)
6. BUILD: Cmd+Opt+F focuses the omnibox in search mode (selects all, prefixes `? `, as omniEnter's leading `?` already forces search). The handler lives in AddressBar.tsx; the chord is a web meaning `searchbox`. (014)
7. (Moved to PCB-10, with the correction that the htmlPages path today takes only HTML and PDF.)
8. NA: navigating to an arbitrary `file://` URL (see NA list). (015)
9. BUILD: Cmd+S in a web tab runs Save Page As (web `save-page`, already the menu item at appMenu.ts:126); Cmd+Opt+P runs Print Using System Dialog (`wc.print()`); Cmd+P stays. (016)
10. NA: an in-app print preview (see NA list). (016)
11. (Moved to PCB-10: Cmd+Shift+M profile switcher popup.)
12. (Moved to PCB-10: Cmd+Shift+I email the page link.)
13. (Moved to PCB-10: Cmd+Shift+? Help accelerator.)

Files: `D/shared/appChords.ts`, `D/test/appChords.test.ts`, `D/test/webChords.test.ts`, (revision 2: `C/WebTab.tsx` struck, `C/webtab/keys.ts` per plan.json), `C/Stage.tsx`, `C/AddressBar.tsx`, `R/lib/webTab.ts`, `R/lib/shortcuts.ts`, `D/main/web.ts`, `D/main/webGuard.ts` (forward the new chords from a page), `D/main/webGuard.test.ts`, `D/main/appMenu.ts` (View > Stop accelerator), `D/main/appKeys.ts`.

Tests (all fail at bf76608f6 because the meanings do not exist):
- `test/webChords.test.ts`: webMeaning returns window, privatewindow, jump (Cmd+Opt+1..9), stop, searchbox, save, printsys for those keys with `web` true and null with `web` false; Cmd+Opt+1 with web false is still `chatonly`.
- `test/appChords.test.ts`: no new web meaning collides with a RESERVED_COCOA or RESERVED_SYSTEM chord; every id in the web table is forwarded by `isAppChord(..., ownerTab=true)` and not by a Bot's page.
- `main/webGuard.test.ts`: a page forwards each new chord only for the owner's tab.
- `test/homeAction.test.ts`: the home action returns settings.homepage when set and the New tab page otherwise (fails: the menu path always returns new-tab).
- `test/omniEnter.test.ts`: the searchbox action yields `? ` prefix state.

Blocking review items:
- a chord defined outside appChords.ts;
- a web meaning that fires when no owner web tab has focus, or from a Bot's page or a frame;
- Cmd+B changed (KB-1);
- a duplicate menu accelerator;
- Cmd+. stops a run while a page loads in a focused web tab, or stops loading from elsewhere;
- file: navigation allowed.

waitsFor: QF-C1 (WebTab.tsx, web.ts, htmlPages.ts, index.ts), NM-D1 (Stage.tsx, context.tsx, index.ts), NM-S1 (Stage.tsx, context.tsx), KB-1 (shortcuts.ts, appChords.test.ts), BG-DD (AddressBar.tsx), BG-DL (owns the red webGuard shortcut test, which PCB-1 extends), NM-J2 (not started: WebTab.tsx, AddressSuggest.tsx), NM-I2 (not started: Stage.tsx).

---

### PCB-2: Menu bar A: File, Edit, View, Window and Help items

kind: fix. size: M.
Rows: chrome-behavior-027, -028, -029, -034, -035 (-026 is tested in PCB-T1).
Drift keys: none.

Confirmed at bf76608f6 (appMenu.ts): File has no Close All Windows, Share or Print Using System Dialog, and New Tab/Reopen sit in the Tab menu; Edit's Find submenu has no Search with Google or Jump to Selection and Spelling has one checkbox; View has no Always Show Toolbar in Full Screen and no Developer Tools item; Window has no Name Window and Downloads has no accelerator; Help has no Report an Issue accelerator and no Help accelerator.

Sub-items:
1. BUILD: File gains New Tab and Reopen Closed Tab (same accelerators, label rows that call the existing web `tab:new` / `tab:reopen`), Close All Windows (closes every Tabs window through the existing quit-safe close path), Print Using System Dialog, and a Share submenu from `ShareMenu` (macOS native share sheet for the page URL and title). Revision 1 (review cb-cv item 6): this package CREATES `D/main/shareMenu.ts` (no ShareMenu or shareMenu.ts exists at bf76608f6) and is its single owner; PCV-5's toolbar Share icon consumes it. Also gives View > Always Show Toolbar in Full Screen the Cmd+Shift+F accelerator, registered as a menu chord id in appChords.ts only (no web meaning). (027)
2. NA: New Isolated Window (PCB-1 sub-item 2). (027)
3. BUILD: Edit > Find gains Search with Google (searches the selection, using the default search engine setting) and Jump to Selection; Spelling and Grammar becomes the native set (Show Spelling and Grammar, Check Document Now, Check Spelling While Typing, Correct Spelling Automatically) by `Menu.sendActionToFirstResponder`; Transformations (Make Upper Case, Make Lower Case, Capitalize) by the same call. (028)
4. BUILD: View gains Always Show Toolbar in Full Screen (a checkbox, a setting read by PCB-7's fullscreen reveal) and Developer > Developer Tools (opens the page's DevTools through the existing inspect action). (029)
5. NA: View > Cast… and Developer > Allow JavaScript from Apple Events. (029)
6. BUILD: Window gains Name Window… (sets the window title through a native sheet, kept per window) and Show as Tab / Show All Tabs (`BrowserWindow` tabbing mode where Electron exposes it); Downloads gets Cmd+Shift+J and the History menu's Downloads item loses the accelerator (no duplicate accelerators). (034)
7. NA: Window > Extensions. (034)
8. BUILD: Help gains Report an Issue… with Cmd+Opt+Shift+I and Tabs Help with Cmd+Shift+? (PCB-1 sub-item 13 owns the chord table entry; this package owns the accelerator on the item). (035)
9. NA: Help > Report Unsafe Site. (035)

Files: `D/main/appMenu.ts`, `D/main/menuLogic.ts`, `D/shared/appChords.ts` (menu chord ids only), `D/test/appMenu.test.ts`, `D/main/menuLogic.test.ts`, `D/main/index.ts` (menu state push), `D/main/window.ts` (window name), (revision 2: `D/main/web.ts` struck, the share and search-selection actions are webparts modules per plan.json), `D/main/shareMenu.ts` (new, owned here), `packages/protocol/src/settingsKeys/pcb-2.ts` and `packages/server/src/settingsKeys/pcb-2.ts` (new; the `alwaysShowToolbarInFullScreen` key, plus the registry row through PRC-4's extension point; PCB-2 waits for PRC-4).

Tests (fail at bf76608f6):
- `test/appMenu.test.ts`: the built template has File > Close All Windows, Print Using System Dialog, Share; Edit > Find > Search with Google and Jump to Selection; Spelling items and Transformations; View > Always Show Toolbar in Full Screen and Developer > Developer Tools; Window > Name Window… and Downloads with Cmd+Shift+J; Help > Report an Issue… with its accelerator.
- `test/appMenu.test.ts`: no two items share an accelerator (the NM-C rule), including the moved Downloads one.
- `main/menuLogic.test.ts`: Close All Windows closes every window and not the quit path.
- the pure label/disable logic of each new item (Share disabled with no URL).

Blocking review items:
- duplicate accelerator;
- an accelerator not from appChords.ts for a chord id that has one;
- Cmd+B or Mod+Ctrl+S changed (KB-1);
- hard-coded English not through `msg()`;
- a menu item that does nothing in a non-web tab instead of being disabled by `d.state()`.

waitsFor: PCB-1 (chord ids), KB-1 (appMenu.ts, appMenu.test.ts), GP-1 (appMenu.ts, appMenu.test.ts), GP-5 (appMenu.ts, appMenu.test.ts), QF-C1 (index.ts, web.ts, window.ts), NM-D1 (index.ts, window.ts), NM-S1 (index.ts, window.ts), NM-D2 (not started: window.ts, index.ts), NM-E (not started: native menus and ipc.ts).

---

### PCB-3: Menu bar B: History (Home, Recently Closed, visited list), Tab (group, move) and Profiles menus

PLAN.md note: the old wait on PCB-2 was file-only (appMenu.ts, menuLogic.ts) and is dropped; waves.mjs serialises them. PCV-5 (profile chip) now waits for this package.

kind: fix. size: M.
Rows: chrome-behavior-007 (menu half), -030, -032, -033.
Drift keys: none.

Confirmed at bf76608f6: History menu (appMenu.ts, built near `history`) has Back, Forward, Show Full History, Downloads only; the Tab menu has no Group Tab, Move Tab to New Window, Add Tab to New Split or Search Tabs; no Profiles menu (TopRail.tsx:58-60 only has the in-app "New tab in <profile>").

Sub-items:
1. BUILD: History gains Home (the PCB-1 home action), a Recently Closed submenu (up to 10, from the closed stack in lib/stage.ts, each reopens that tab), and a Visited list of recent pages (`historyList` in chromeOwnerLogic.ts, 8 rows, each opens in the current tab). Feed it from the same menu-state push as bookmarksSubmenu. (030)
2. BUILD: Tab gains Group Tab (adds the tab to a new user group, the P95 group code), Move Tab to New Window, Add Tab to New Split (the split-with-copy path at BrowserStrip.tsx:274) and Search Tabs (Cmd+Shift+A shown, opens TabSearch). (033, 007)
3. BUILD: a Profiles menu between Window and Help: the named web profiles from `main/webProfiles.ts` (check mark on the current tab's), Add Profile…, Edit Profiles… (opens Settings > Browser), and "New Private Window". Also feeds the toolbar profile chip owned by chrome-visual-070. (032)
4. NA: Chrome's Guest entry (private window is the Tabs equivalent). (032)

Files: `D/main/appMenu.ts`, `D/test/appMenu.test.ts`, `D/main/menuLogic.ts`, `D/main/webProfiles.ts`, `D/main/index.ts`, `R/lib/stage.ts` (closed stack read), `C/Stage.tsx` and (revision 2: `C/WebTab.tsx` struck, `C/webtab/menu.ts` per plan.json) (tab:group, tab:move-window, tab:split, tab:search handlers), `D/main/chromeOwner.ts` (history read for the menu).

Tests (fail at bf76608f6):
- `test/appMenu.test.ts`: the History submenu has Home, Recently Closed and a Visited list for a given state; Recently Closed is empty-disabled with an empty stack and capped at 10; Tab has the four new items; the Profiles menu lists the state's profiles with a check on the current one.
- `test/menuState.test.ts`: the pure builder from (closed stack, history rows, profiles) to submenu items.
- `test/stage.test.ts`: the move-to-window and group tab:* actions change stage state as expected.

Blocking review items:
- menu items built from a stale snapshot (must follow the state push);
- a Recently Closed entry that reopens into another Bot's stage;
- a second accelerator for Search Tabs or Downloads;
- profile names rendered unescaped.

waitsFor: PCB-2 (same appMenu.ts), PCB-1, KB-1, GP-1, GP-5 (appMenu.ts), QF-C1 (index.ts, window.ts, WebTab.tsx), NM-D1 (index.ts, window.ts, Stage.tsx), NM-S1 (index.ts, window.ts, Stage.tsx), NM-I2 (not started: Stage.tsx), NM-D2 (not started).

---

### PCB-4: Omnibox entity suggestions, intranet did-you-mean prompt, file icon

PLAN.md change (item A): the certificate-error Dangerous chip state (chrome-behavior-074, dangerous part) moved to PCV-8, which owns the site-info chip, so there is one owner. This package keeps the entity suggestions (067), the intranet did-you-mean prompt (068), the file icon and other non-Dangerous states of 074, and 075. The wait on PCB-6 is dropped.

kind: fix. size: M.
Rows: chrome-behavior-067, -068, -074, -075.
Drift keys: none.

Confirmed at bf76608f6: main/omnibox.ts and R/lib/omniSuggest.ts have no entity rows (grep for suggestdetail, suggestsubtypes and entity finds nothing); no prompt for a single word that resolves as a host; WebTab.tsx:725 gives file: pages the generic info icon and has no red state for a certificate error; WebToolbar.tsx:108-121 has zoom, popup and star chips.

Sub-items:
1. BUILD: entity suggestion rows (name, description line, thumbnail) parsed from the search engine's rich suggest reply where the engine returns one. Engines that do not return them show no entity rows. (067)
2. BUILD: a single word with no dot and no `?` is searched, and in main a short `dns.lookup` probe (1.5 s, never blocking the search) finds out whether it resolves as a host; if it does, a "Did you mean http://word/?" bar offers it (Chrome's intranet prompt). (068)
3. BUILD: the file icon for file: and html-page tabs (`iconKind` `file`). Revision 1 (review cb-cv item 5): the "Not secure", "Dangerous" and tune-glyph chip states and the label slide are PCV-8's only; this package does not build them and PCV-8 waits for it. (074)
4. NA: translate, install-app and Cast address bar icons. (075)
5. BUILD (test only): the zoom chip and the star are covered by PCB-T2. (075)

Files: `D/main/omnibox.ts`, `R/lib/omniSuggest.ts`, `C/AddressSuggest.tsx`, `C/AddressBar.tsx`, `D/shared/webUrl.ts`, `D/shared/siteInfo.ts`, `C/SiteInfo.tsx`, (revision 2: `C/WebTab.tsx` struck, `C/webtab/siteinfo.ts` per plan.json), `C/addressbar.css`, `D/test/omniSuggest.test.ts`, `D/test/omniEnter.test.ts`, `D/test/siteInfo.test.ts`.

Tests (fail at bf76608f6):
- `test/omniSuggest.test.ts`: a rich suggest fixture yields entity rows with name and description; a plain fixture yields none.
- `test/omniEnter.test.ts`: the single-word decision returns `probe` with the word; with the probe resolving it returns the did-you-mean offer; with a failing probe a search.
- `test/siteInfo.test.ts`: iconKind is `file` for file: and html pages; `secure`, `notSecure` unchanged (the `danger` kind is PCV-8's test).
- the dns probe takes an injected resolver; no real DNS in a test.

Blocking review items:
- a real network or DNS call in a test;
- the probe blocking Enter beyond the timeout;
- a hard-coded search engine host in a core file;
- colours: use tokens, not Chrome's red.

waitsFor: QF-C1 (web.ts, WebTab.tsx, WebToolbar.tsx, addressbar.css), NM-S1 (addressbar.css), BG-DD (AddressBar.tsx, addressbar.css), NM-J2 (not started: AddressSuggest.tsx, WebTab.tsx, addressbar.css). Revision 1: the plan.json waitsFor list is authoritative (NM-J2, PRC-2); the text waits above are file-gate reasons, and the old PCB-6 wait stays dropped.

---

### PCB-5: Permissions, popup list, site info rows, per-site storage view

kind: fix. size: M.
Rows: chrome-behavior-096, -097, -098. (Row -100 moved to PCB-11 by the main session, revision 1 item 4; its conditions are in this section.)
Drift keys: none.

Confirmed at bf76608f6: main/popups.ts:46 keeps one blocked URL per tab; SiteInfo.tsx has no "Certificate is valid" line, no Site settings link and no cookies entry; BrowserSettings.tsx lists permissions only; pageDialogs.ts:121-135 shows the Sign in sheet only.

Sub-items:
1. BUILD: the popup chip lists every blocked URL (a list per tab in popups.ts, capped at 20), each with an Open link, plus Always allow and Keep blocking. (096)
2. BUILD: SiteInfo gets the "Certificate is valid" line (certificate details sheet already exists as CertDetails), a Site settings link (opens Settings > Browser on this site) and a "Cookies and site data" row (count and size, opens the per-site view). (097)
3. BUILD: a per-site storage view in BrowserSettings (cookies count, local storage size by origin from `session.getStorageUsage`/`cookies.get`, Clear per site, Clear all). (098)
4. BUILD, but now in package PCB-11 (revision 1; main-session call item 4, replaces the NA call): chrome-behavior-100, saving HTTP-auth passwords, under the conditions in the section "chrome-behavior-100: conditions" below. This package does not build it: with the store, the dialog, the Bot check, the Settings list and the tests it is too big for one agent in one round next to sub-items 1 to 3, so it was split. PCB-5 keeps rows 096, 097 and 098. (100)
5. The tests for row 100 are in PCB-11 too (new test files; see the conditions section). PCB-T4a keeps its own row 101 and 102 tests of `pageDialogs.ts` and waits for PCB-11. (100)

Files of this package (rows 096 to 098): `D/main/popups.ts`, `D/shared/popupPolicy.ts`, `D/shared/siteInfo.ts`, `C/SiteInfo.tsx`, `C/WebToolbar.tsx`, `R/plugins/chromeimport/BrowserSettings.tsx`, `D/main/sitePerms.ts`, `D/main/sitePermsMain.ts`, `D/test/siteInfo.test.ts`, `D/test/popupPolicy.test.ts`, `D/main/sitePerms.test.ts`. (`D/shared/pageDialogs.ts`, `D/main/authStore.ts` and `D/main/authStore.test.ts` that revision 1 first listed here moved to PCB-11. `BrowserSettings.tsx` is edited by both: PCB-11 waits for PCB-5.)

#### chrome-behavior-100: conditions (main-session call, DECISIONS "Parity fix plan after revision 1" item 4; built by PCB-11)

Build items (each one is a requirement; the test names pin them):

B1. Asks before saving, never silently. After the owner signs in on the HTTP Sign in sheet, a "Save password" choice is on the sheet, unticked by default; nothing is stored unless the owner ticks it and signs in. The sheet also offers "Never for this site": it records the origin and realm as refused, and the sheet no longer offers saving there (the refusal list is listed and removable in Settings too). It is keyed by origin plus realm.
B2. safeStorage only. A saved password is stored only through Electron `safeStorage` (the existing `main/seal.ts` sealer, async only, over `sealLogic.ts` `openSealedJson`, same pattern as `chromeOwner.ts`), in its own sealed file under userData. It never goes in plain text anywhere: not in settings, logs, crash reports, snapshots, exports or sync. The user name may be shown in Settings; the password is never returned to the renderer, not even to Settings (list returns site, realm, user name and date only).
B3. No plain-text fallback. If `sealer.available()` is false, or an existing file could not be opened (`openSealedJson` returns `writable: false`), saving is off: the sheet shows no Save choice, Settings says "Saving passwords is off because this Mac cannot encrypt them" and nothing is written. Never write over data that could not be read.
B4. Owner's own browsing only. In a tab a Bot or agent is driving, the dialog is not filled and nothing is saved from it. The check is the one that already exists: `isBotSession(wc.session)` (main/web.ts:46, a Bot's own tab, which already answers with `botAuth`, pageDialogs.ts:124) and `isGuestHanded(wc.id)` (main/handedGuests.ts, an owner tab a Bot or agent is driving right now; its message `HANDED_NO_FILL`). Fill and save are both refused when either is true, and the check runs again at fill time, not only when the dialog opened.
B5. Nothing outside the owner's window can read it. No Bot tool, MCP tool, plugin, server route or `tabs` command can read, list or submit a saved password. The store module is imported only by `main/pageDialogs.ts` and `main/ipc.ts`; its IPC channels (list without passwords, remove, remove all, set "never") are owner-window only (the same sender check the other `chromeOwner:*` handlers use), and there is no channel that returns a password. `botLoginCopy.ts` and `ownerSavedLogins` do not include this store, so "Copy logins from my Chrome" never sends it to a Bot. It is never sent to the server.
B6. Settings > Browser (BrowserSettings.tsx) lists the saved sites (site, realm, user name, date saved) and the "never" sites, deletes one at once, and has "Remove all". Deleting removes it from the sealed file immediately (the file is rewritten before the control answers) and a later prompt on that site asks as if new.
B7. It fills the next prompt on that origin and realm only after the owner's own sign-in prompt appears in an owner tab, and fills nothing on a Proxy prompt or a different realm.

Tests (each fails at bf76608f6, where no store exists; all in new files, with a fake sealer and a fake safeStorage, no real Keychain):
- `D/main/authStore.test.ts`: "nothing is written until the owner ticks Save" (B1); "the sealed file bytes contain neither the password nor the user name in plain text, and the fake sealer is the only writer" (B2); "list returns site, realm, user name and date and never a password" (B2, B5); "never for this site is stored and survives a restart, and removing it asks again" (B1, B6); "when the sealer is unavailable nothing is written and no plain file exists" (B3); "when an existing file cannot be opened, a save is refused and the file is not overwritten" (B3); "remove and remove all rewrite the file before returning" (B6); "no console, log or crash-report call receives the password" (spy on every logger the module can reach, B2).
- `D/main/authPrompt.test.ts`: "a Bot session gets no fill and no save choice" and "a handed owner tab gets no fill and no save choice, checked again at fill time" (B4); "a proxy prompt and a different realm are not filled" (B7); "the ipc handlers refuse a call whose sender is not the app window, and no channel returns a password" (B5); "settings export, snapshot and sync payload builders never include the store file" (B2, run against the real builders with the store present).
- A guard-list test in `authStore.test.ts`: "only pageDialogs.ts and ipc.ts import authStore" (scans `packages/*/src` file names and imports as data; B5). This one reads source on purpose; the behaviour tests above are the main pins.
- `R` pure test for the Settings rows (what is listed and that Delete calls remove): in `authStore.test.ts` only if extracted to a pure function; otherwise covered by the e2e spec of PCB-T4a, not a source check.
- Review item: no test, log line, screenshot or fixture contains a real password; the fake password is a throwaway string.

Tests (fail at bf76608f6):
- `test/popupPolicy.test.ts`: two blocked popups on a tab give two entries, de-duplicated, capped at 20, cleared on navigation.
- `test/siteInfo.test.ts`: the rows builder includes the certificate line for https, the Site settings link and the data row with counts.
- `main/sitePerms.test.ts`: the per-site storage summary groups by site and clears only that site's data (fake session, no Electron).

Blocking review items:
- reading cookie or storage values into the renderer (counts and sizes only);
- clearing data for another profile's partition;
- private-window data shown in the list.

waitsFor: QF-C1 (pageDialogs.ts, popups.ts, web.ts, WebToolbar.tsx, addressbar.css), NM-D1 (pageDialogs.ts, popups.ts), NM-S1 (pageDialogs.ts, popups.ts, addressbar.css), BG-DD (addressbar.css), NM-J2 (not started: addressbar.css, web.ts).

---

### PCB-6: Error pages, certificate interstitial and Aw Snap crash page

kind: fix. size: M.
Rows: chrome-behavior-104, -105, -107.
Drift keys: none.

Confirmed at bf76608f6: WebTab.tsx:725 shows "<host> didn't load" with the error code and Try again, no dino, no details toggle except for certificate errors; the certificate page has Advanced, Proceed (unsafe), thisisunsafe and CertDetails (certProceed.ts) but no "Your connection is not private" heading and no Back to safety; crash handling is `crashPlan` in lib/tabLive.ts with an auto reload and a sad icon, no Aw, Snap page.

Sub-items:
1. BUILD: network error page: an offline illustration for ERR_INTERNET_DISCONNECTED (drawn in SVG with Tabs tokens, not the Chrome dino asset), the title "This site can't be reached", the host, the ERR_ code, a Reload button and a Details toggle for every error. (104)
2. BUILD: certificate interstitial: "Your connection is not private" heading, a danger-tinted full-page state, Back to safety (goes back, or opens the New tab page), Advanced, Proceed to <host> (unsafe) and the thisisunsafe bypass. DECISIONS.md:32 required the electron#55799 check first; P98 recorded a safe path (certificate error handled in the existing certProceed/certErrorGuard flow with no certificate-error bypass added), so build on that path and keep certErrorGuard tests green. (105)
3. BUILD: "Aw, Snap!" page for a crashed tab: heading, the error code (STATUS_ACCESS_VIOLATION style label from the exit reason), Reload, a Send feedback link (opens the Report an Issue sheet with the crash reason pre-filled; local only), and a second-crash hint ("Try closing other tabs or apps") on a second crash within 60 seconds. The auto reload on the first crash stays. (107)

Files: (revision 2: `C/WebTab.tsx` struck, `C/webtab/errors.ts` per plan.json), `D/main/certProceed.ts`, `D/main/crashes.ts`, `D/shared/pageDialogs.ts`, `R/lib/tabLive.ts`, `C/addressbar.css` or a new `C/webErrors.css`, `D/test/pageDialogs.test.ts`, `D/test/tabLive.test.ts`, `D/main/certProceed.test.ts`.

Tests (fail at bf76608f6):
- `test/pageDialogs.test.ts`: `errorPage(code)` returns title, details and an offline kind for an offline code; the certificate variant has the "not private" heading and a safe-exit action.
- `test/tabLive.test.ts`: crashPlan gives auto reload for the first crash, the Aw Snap page with the hint for a second within 60 s (injected clock).
- `main/certProceed.test.ts`: Back to safety never records a proceed; proceed still needs the explicit action.

Blocking review items:
- any path that proceeds past a certificate error without the user's click or thisisunsafe;
- changing certErrorGuard behaviour;
- a copied Chrome image asset;
- crash reasons sent off the device.

waitsFor: QF-C1 (web.ts, WebTab.tsx, addressbar.css), NM-S1 (addressbar.css, stage.css), BG-DD (addressbar.css, stage.css), NM-J2 (not started: WebTab.tsx, stage.css), NM-I2 (not started: stage.css).

---

### PCB-7: Page behaviour: fullscreen hint timing and toolbar reveal, picture in picture, print, view source, link download, page menu

kind: fix. size: M.
Rows: chrome-behavior-057, -061, -108, -109, -111, -112.
Drift keys: none.

Confirmed at bf76608f6: the Esc hint (lockHint.ts, WebTab.tsx:673) stays until fullscreen ends; no toolbar reveal in app fullscreen (index.ts:158 only a menu-state flag); webMenuLogic.ts:48 has PiP in the menu only; webMenu.ts:129,144 prints with the system dialog; view source writes a temp .txt (webMenu.ts:27-32); popupDecision in webGuard.ts has no save-to-disk disposition; the page menu has no page-level Lens item.

Sub-items:
1. BUILD: the page fullscreen hint fades after 3.5 s (injected clock in lockHint.ts); hold Esc for 2 s to leave when a page asked for keyboard lock. (108)
2. BUILD: in app fullscreen the toolbar hides and reveals when the pointer reaches the top edge, unless View > Always Show Toolbar in Full Screen (PCB-2) is on. (108)
3. BUILD: a picture-in-picture hover button on playing videos and automatic PiP when switching away from a tab that is playing video with MediaSession, off by default behind a settings switch (key `webAutoPip` through PRC-4's settingsKeys files). Revision 1 (review cb-cv item 9): NOT a guest preload (webGuard.ts:16-17 strips preloads from a page's webPreferences). The button is injected by the owner-tab guard with `webContents.executeJavaScript` (an isolated-world script that adds one shadow-DOM button) and `insertCSS` for its style, from a new `D/main/webparts/pip.ts` called by the guard's did-finish-load hook; it runs only for the owner's tab, never a Bot's page, and the script text is a constant (no page data in it). Auto PiP uses the `enterpictureinpicture` MediaSession action when the page registers it. (109)
4. NA: an in-app print preview (see NA list); the system print dialog (Cmd+P, Cmd+Opt+P from PCB-1) is the preview. (111)
5. BUILD: Cmd+Opt+U opens `view-source:<url>` in a new read-only tab (text, line numbers) instead of a temp .txt; DevTools remember their dock side (right, bottom or undocked) per window in local settings. (112)
6. BUILD: Opt+click on a link downloads the target (the `save-to-disk` disposition in `popupDecision` goes to `downloadURL`, through the existing downloads path). (061)
7. BUILD: the blank-page menu gains "Search Images with Google Lens" for the page (opens the lens URL for the page address). (057)
8. NA: page menu Cast…. (057)

Files: `D/main/webMenu.ts`, `D/main/webMenuLogic.ts`, `D/main/webGuard.ts`, `D/main/downloads.ts`, (revision 2: `D/main/web.ts` struck, webparts modules per plan.json), `D/main/index.ts` and `D/main/window.ts` (fullscreen events), (`C/WebTab.tsx` struck, webtab modules per plan.json), `R/lib/lockHint.ts`, `C/TopRail.tsx` and `C/toprail.css` (reveal), `D/main/webMenuLogic.test.ts`, `D/test/lockHint.test.ts`, `D/main/webGuard.test.ts`, `D/main/webparts/pip.ts` (new), `D/main/webparts/pip.test.ts` (new), `D/main/viewSource.ts` (new; the read-only view-source viewer page, no script). View-source note (revision 2 non-blocking item): the viewer attaches through the EXISTING file-mode path (WebTab.tsx:125, `htmlPages`, so after PRC-2 the webtab module), because `guardWebAttach` refuses any src that is not `isWebNav` (webGuard.ts:15). So `viewSource.ts` writes the page and opens it through `htmlPage.open`; the tab's address bar shows `view-source:<url>` as its title only. No new scheme, no `view-source:` entry in `shared/webUrl.ts` and no scheme registration in `index.ts` (none of them is in the file list, on purpose), `packages/protocol/src/settingsKeys/pcb-7.ts` and `packages/server/src/settingsKeys/pcb-7.ts` (new; waits for PRC-4).

Tests (fail at bf76608f6):
- `test/lockHint.test.ts`: hint visible at 3.4 s and gone at 3.6 s with an injected clock; hold-Esc state machine.
- `main/webGuard.test.ts`: a `save-to-disk` disposition returns `{ action: 'download', url }`, never a tab.
- `main/webMenuLogic.test.ts`: the page group has the Lens item; the view-source action targets a `view-source:` tab.
- `test/fullscreenBar.test.ts`: the reveal state machine (hidden, edge hover, shown, setting on).

Blocking review items:
- a download that starts without the user's Opt-click;
- PiP auto-switch on by default;
- a feature hook added to a core file;
- view-source tab running page script.

waitsFor: PCB-1 (Cmd+Opt+P), PCB-2 (the Always Show Toolbar setting), QF-C1 (index.ts, web.ts, window.ts, WebTab.tsx), NM-D1 (index.ts, window.ts), NM-S1 (index.ts, window.ts, toprail.css), NM-J2 (not started: WebTab.tsx, web.ts), NM-D2 (not started: window.ts, index.ts), NM-G2 (not started: TopRail.tsx, toprail.css, window.ts), NM-E (not started: webMenu popup work).

---

### PCB-8: Tab strip: overlap overflow, cross-window drag and re-attach, strip menu, restore, file drops

PLAN.md change (item A): the native tab menu in Chrome order with Reading List and Copy Links (chrome-behavior-049) is built once in PBS-1; remove it from this package and wait for PBS-1.

kind: fix. size: M.
Rows: chrome-behavior-041, -044, -049, -051, -052, -118.
Drift keys: none.

Confirmed at bf76608f6: toprail.css:36-59 scrolls the strip and e2e feat-chrome-tabs.spec.ts:38 asserts a 127.5 px floor against the CSS minimum of 32 px; detach exists only for web and code tabs and there is no re-attach by dropping on another strip; TabMenu (BrowserStrip.tsx:412-462) has no Add to Reading List and no Copy Links and its order differs from Chrome; the "+" right-click menu (TopRail.tsx:58-64) has no paste-and-go entries; stage.test.ts:127 does not assert the closed stack round-trips; dropFile (BrowserStrip.tsx:289) opens only HTML and PDF.

Sub-items:
1. (Moved to PCV-2, revision 1, review cb-cv item 4: the one owner of tab width and overflow. PCV-2 builds `tabWidths` in lib/tabWidths.ts including the 6 px overlap stack, no horizontal scroll, and the corrected e2e floor. This package builds nothing for chrome-behavior-041 and must not add a second `tabWidths` to browserTabs.ts; it waits for PCV-2.) (041)
2. BUILD: drag a tab out to make a window and drop a tab on another window's strip to re-attach it (main-side window registry in window.ts). Pinned tabs still reorder only among pinned. (044)
3. (Moved: the TabMenu in Chrome's order and Copy Links are built once in PBS-1 (chrome-behavior-049); not built here.)
4. (Moved with 3: Add to Reading List is PBS-1's.)
5. BUILD: right-click on "+" gains "Paste and Go" (opens the clipboard text as a URL or a search) and "Paste and Search" when the clipboard has text; this package owns the `pasteGoItems(clipboard)` build, PCV-T2a only tests the menu. (051)
6. BUILD: closed-stack persistence round-trip test and an "Reopen N closed tabs" entry after closing several tabs at once. (052)
7. (File drops moved to PCB-10, revision 1, review cb-cv item 1: the htmlPages path takes only HTML and PDF today, so extending it to images and text is one owner's job; this package waits for PCB-10 only through BrowserStrip.tsx ordering.)

Files: `C/BrowserStrip.tsx`, `C/TopRail.tsx`, `C/toprail.css`, `C/browserstrip.css`, `R/lib/browserTabs.ts`, `R/lib/stripMotion.ts`, `R/lib/stage.ts`, `C/Stage.tsx`, `D/main/window.ts`, (revision 2: `D/main/web.ts` page drop moved to PCB-10, `webparts/nav.ts`), `R/lib/webTab.ts`, `D/test/browserTabs.test.ts`, `D/test/stage.test.ts`, `D/test/stripMotion.test.ts`, `e2e/pr/feat-chrome-tabs.spec.ts`.

Tests (fail at bf76608f6):
- `test/browserTabs.test.ts`: `pasteGoItems(clipboard)` (the width and menu tests are PCV-2's and PBS-1's).
- `test/stage.test.ts`: close three tabs, reload state, the closed stack comes back; "Reopen 3 closed tabs" count.
- `test/windowTabs.test.ts`: the registry moves a tab from window A to B and refuses a pinned tab drop outside the pinned area.
- (`test/dropFiles.test.ts` moved to PCB-10.)

Blocking review items:
- changing Chrome metrics numbers in toprail.css without citing the row;
- a tab lost during a cross-window move;
- dropped files read by the renderer (paths go to main);
- a look change with Liquid Glass off beyond the rows (LG-TABS owns the glass look).

waitsFor (revision 1: PCV-2, PCB-10 and PBS-1 added; the plan.json list is authoritative): PCV-2, PCB-10, PBS-1, LG-TABS (liquid-tabs.css), QF-C1 (window.ts), NM-D1 (window.ts, Stage.tsx), NM-S1 (window.ts, Stage.tsx, browserstrip.css, toprail.css), NM-S2 (not started: browserstrip.css), NM-B2 (not started: browserstrip.css), NM-G2 (not started: TopRail.tsx, toprail.css, window.ts), NM-J2 (not started: browserstrip.css, toprail.css), NM-K (not started: BrowserStrip.tsx), NM-I2 (not started: Stage.tsx).

---

### PCB-9: History page grouped by day with multi-delete, startup restore setting, New tab page tiles

kind: fix. size: M.
Rows: chrome-behavior-114, -115, -116.
Drift keys: none.

Confirmed at bf76608f6: HistoryDialog.tsx (a modal opened by Cmd+Y) has a flat list and one remove button per row; no "continue where you left off" setting and no crash restore bubble (stage.ts persists, settings-registry.ts has no startup setting); NewTabPage.tsx has no most-visited tiles (the `chromeOwner:top` call at chromeOwner.ts:203 exists and AddressSuggest.tsx:94 uses it) and no Customize.

Sub-items:
1. BUILD: history list grouped by day (Today, Yesterday, dates), checkboxes with a "Delete selected" bar, "Clear browsing data" link, and a "From other devices" row left out. (114)
2. NA: syncing history across devices (Google account service). (114)
3. BUILD: a Settings > Browser "On startup" select (Open the New tab page, Continue where you left off, Open a specific page) with a registry entry; restore of the last stage and, after a crash exit, a "Restore pages?" bubble. (115)
4. BUILD: up to 10 most-visited tiles on the New tab page from `chromeOwner:top` (favicon, title, remove on hover), and a Customize button that opens the New tab settings (tiles on/off, bookmarks bar on). (116)

Files: `C/HistoryDialog.tsx`, `C/NewTabPage.tsx`, `R/lib/stage.ts`, `D/main/chromeOwner.ts`, `D/main/chromeOwnerLogic.ts`, `D/main/index.ts` (clean-exit flag), `packages/protocol/src/settingsKeys/pcb-9.ts` and `packages/server/src/settingsKeys/pcb-9.ts` (new, rule 10; waits for PRC-4), `R/context.tsx`, `D/main/chromeOwner.test.ts`, `D/test/stage.test.ts`, `D/test/openBox.test.ts`, `packages/protocol/src/settings-registry.test.ts`.

Tests (fail at bf76608f6):
- `main/chromeOwner.test.ts`: `groupByDay(rows, now)` groups and orders; `forgetVisits(ids)` removes many.
- `test/stage.test.ts`: the startup mode decides the restored stage; an unclean exit flag offers restore.
- `test/openBox.test.ts`: the New tab page renders up to 10 tiles from a fake `top` reply and none when the setting is off.
- registry test: the new setting exists with the allowed values, and the select option set is a known set (select, not free text).

Blocking review items:
- history rows shown from a private window;
- a free-text field for the startup mode (use a select);
- a clean-exit flag written by loop or db core files;
- restore opening Bot pages under the wrong Bot.

waitsFor: QF-C1 (index.ts, WebTab.tsx), NM-D1 (index.ts, Stage.tsx, context.tsx, settings-registry.ts), NM-S1 (index.ts, Stage.tsx, context.tsx, settings-registry.ts), BG-DL (settings-registry.ts), TAB-6 (not started: settings registry rows), NM-J2 (not started: NewTabPage.tsx), NM-I2 (not started: Stage.tsx).

---

### PCB-10: Open any file type, file drops, profile switcher chord, email page, Help chord (second half of PCB-1)

Revision 1 (review cb-cv items 1 and 3): split from PCB-1 (sub-items 7, 11, 12, 13) and takes the file-drop build from PCB-8 (sub-item 7), so the "open a file" path has one owner. kind: fix. size: M.
Rows: chrome-behavior-015 (Cmd+O and open types; the file: URL part is NA), -022 (profile switcher, email, Help chords), -118 (file drops, from PCB-8).
Confirmed at bf76608f6 (corrects the old "existing path takes HTML, PDF, images and text"): the path takes only HTML and PDF. shared/htmlPage.ts:18 `isDropPageName = isHtmlFileName || /\.pdf$/i`; main/index.ts:195 the picker filter is `['html','htm']`; main/links.ts:43 `osHtmlFile` accepts only `.html?`; BrowserStrip.tsx:289-293 `dropFile` filters with `isDropPageName`. QF-C1 is in flight on shared/htmlPage.ts, main/htmlPages.ts and main/index.ts (the tool gates this package on it by file).
Sub-items:
Revision 2 (review cb-cv N1, N3): the work is the ENTRY GATES of a scheme that already serves the kinds, not a new scheme. `shared/htmlPage.ts:27-30` `typeOf` already maps txt, md, png, jpg and the rest, and the scoped server in htmlPages.ts already serves them; the gates that refuse are `isDropPageName` (htmlPage.ts:18), the htmlPages.ts:42 error text, the picker filter (index.ts:195) and `osHtmlFile` (links.ts:43). Do not rewrite the scoped server.
1. BUILD: widen the entry gates, with a NEW predicate, not by widening `osHtmlFile`: `isPageFileName(name)` and `pageKindOf(name)` (html, pdf, image, text) in shared/htmlPage.ts, used by `isDropPageName`, the picker filter in main/index.ts, the BrowserStrip drop and the htmlPages.ts error text. `osHtmlFile` (main/links.ts:43) STAYS html only, because `app.on('open-file')` (index.ts:250) uses it, and widening it would make Tabs claim every text or image file the OS hands it; `test/links.test.ts:74-76` (`osHtmlFile('/a/b.txt')` is null) stays green and unchanged. Text is rendered as plain text with no script, images as an img tag; raw `file:` pages stay refused and the sandbox is not loosened. Any other type is ignored (nothing is opened, and never `shell.openPath` on a dropped .app, .command or script); `dropFiles.test.ts` pins that no executable type maps to an open. (015)
2. BUILD: Cmd+O in a web tab opens the chooser and opens the pick through the extended path; outside a web tab Cmd+O stays the Full layout; File > Open File… (main/appMenu.ts:123, PCB-2 also edits it) calls the same path. The renderer meaning is consumed in R/components/Stage.tsx:280 and in the web-tab key module (webtab/keys.ts after PRC-2); both are listed. (015)
3. BUILD: dropping any page-kind file on the strip opens it through the extended path (BrowserStrip.tsx `dropFile`). Dropping one on PAGE CONTENT: Electron navigates a guest to the dropped `file:` URL only when the page did not handle the drop, and at bf76608f6 the `nav` handler in main/web.ts:110-117 refuses it (`!isWebNav` -> `preventDefault`), so nothing happens (the row's evidence). After PRC-3 that handler lives in `main/webparts/nav.ts`, which is now in this package's files: for an owner tab (never a Bot session, `isBotSession`) and a `file:` target whose name passes `isPageFileName`, it keeps the `preventDefault` and calls the htmlPages open path in main (paths stay in main, the renderer never reads the file), sending the resulting page to the host through the existing `web:open` channel (web.ts:115); a page that handles the drop never navigates, so it is unchanged. (118)
4. BUILD: Cmd+Shift+M in a web tab runs the action "open the toolbar profile chip's menu". PCB-10 builds only the chord (appChords.ts) and the meaning dispatch; the menu and its list are PCV-5's chip (sub-item 070), reached through one tiny exported `lib/profileMenu.ts` (`openProfileMenu()`, new, owned by PCV-5). `ProfileSwitcher.tsx` is NOT created here (it would be a second renderer of the same list). PCB-10 therefore waits for PCV-5. Outside a web tab Cmd+Shift+M stays the composer mode key. (022)
5. BUILD: Cmd+Shift+I in a web tab emails the page link through the EXISTING `window.desktop.openExternal('mailto:?subject=<title>&body=<url>')` in the renderer meaning handler (webtab/keys.ts); `desktop:openExternal` (ipc.ts:368) already goes through `openExternalSafe`, whose allowlist has `mailto:` (main/external.ts:1), so no main, ipc or preload change is needed. Outside a web tab it stays Details. (022)
6. BUILD: Cmd+Shift+? opens Help (the chord table entry here; the accelerator on the Help item is PCB-2's). (022)
Files: `D/shared/htmlPage.ts`, `D/main/htmlPages.ts`, `D/main/links.ts`, `D/main/index.ts` (picker filter only, not the open-file handler), `D/main/appMenu.ts`, `D/main/webparts/nav.ts`, `C/BrowserStrip.tsx`, `C/Stage.tsx`, `C/webtab/keys.ts`, `D/shared/appChords.ts`, tests `D/test/appChords.test.ts`, `D/test/webChords.test.ts`, `D/test/dropFiles.test.ts` (new), `D/test/htmlPage.test.ts`, `D/test/htmlScope.test.ts` (the real path; the old `D/main/htmlScope.test.ts` named here was wrong, htmlScope.test.ts:8 is under test/), `D/test/links.test.ts` (one added case for the new predicate; the existing osHtmlFile cases untouched), `D/main/webGuard.test.ts`. webGuard.ts is read only; ipc.ts and preload are NOT edited (no new channel). `C/ProfileSwitcher.tsx` is removed from the list.
Tests (fail at bf76608f6): `htmlPage.test.ts`: png, jpg, txt and md names pass `isPageFileName`, exe does not, and `osHtmlFile('/a/b.txt')` is still null; `htmlScope.test.ts`: a text file is served as plain text inside the folder scope and never outside; `dropFiles.test.ts`: file type to action table (open for page kinds, ignore for everything else, never a shell open); `webChords.test.ts`: profiles and email meanings fire with `web` true only; `webGuard.test.ts`: a page forwards the new chords only for the owner's tab; a `webparts/nav.ts` test with a fake webContents: a dropped `.png` file URL in an owner tab opens a page, in a Bot session it does not.
Blocking review items: a loosened HTML scope; a file: URL reaching a tab; dropped files read by the renderer (paths go to main); a chord defined outside appChords.ts; `osHtmlFile` widened; a second profile popup.
waitsFor: PCB-1 (appChords.ts), PCB-3 (profile list), PCV-5 (the profile chip menu), PBS-12 (builds the PDF half of the same htmlPage.ts and htmlPages.ts; this package builds on it), QF-C1 (shared/htmlPage.ts, main/htmlPages.ts, main/index.ts), BG-DL, NM-J2, PRC-2, PRC-3.

### PCB-11: Save HTTP sign-in passwords (row chrome-behavior-100; split out of PCB-5)

kind: fix. size: M. Rows: chrome-behavior-100. Drift keys: none. Created by the main session on revision 1 (DECISIONS item 4). The requirements (B1 to B7) and the tests are written in the PCB-5 section under "chrome-behavior-100: conditions"; read them there, they are not repeated.

Confirmed at bf76608f6 (read from git objects): the sign-in sheet is `installAuthPrompt` in `D/main/pageDialogs.ts:119-134` (`app.on('login')`), with the sheet text and `authTitle` in `D/shared/pageDialogs.ts`; a Bot session already returns early with `botAuth.set` (line 124); `main/seal.ts` exports `sealer` (safeStorage, async) and `sealLogic.ts` has `openSealedJson` with the `writable` guard; `main/handedGuests.ts` has `isGuestHanded` and `HANDED_NO_FILL`; `main/web.ts:46` has `isBotSession`; the IPC style and the owner-only handler registration are in `main/chromeOwner.ts` (`handle(...)`, preload `chromeOwner: {...}` at preload/index.ts:162); the Settings page is `R/plugins/chromeimport/BrowserSettings.tsx`. No store of HTTP-auth passwords exists (`D/main/authStore.ts` is absent).

Sub-items (all build): the store (`D/main/authStore.ts` new, pure logic with an injected sealer, file reader and writer in `D/main/authStoreLogic.ts` new); the sheet change (Save password box, Never for this site) and the fill in `installAuthPrompt`; the IPC handlers registered from `D/main/ipc.ts` (one registration line, which is also why this package waits for the in-flight holders of ipc.ts and preload) and `D/preload/index.ts` (`webAuth: { list, remove, removeAll, forget }`, no read of a password); the Settings list in `BrowserSettings.tsx`; strings in 10 locales.

Files: `D/main/authStore.ts`, `D/main/authStoreLogic.ts`, `D/main/authStore.test.ts`, `D/main/authPrompt.test.ts` (all new), `D/main/pageDialogs.ts`, `D/shared/pageDialogs.ts`, `D/main/ipc.ts`, `D/preload/index.ts`, `R/plugins/chromeimport/BrowserSettings.tsx`. Read only (never edited): `D/main/seal.ts`, `D/main/sealLogic.ts`, `D/main/handedGuests.ts`, `D/main/web.ts`, `D/main/botLoginCopy.ts`, `D/main/chromeOwner.ts`.

Tests: see PCB-5 conditions (all new files, fake sealer, no Keychain).

Test seams (revision 2 non-blocking item, taken by the main-session merger). No main test at bf76608f6 imports electron and `pageDialogs.ts` does, so the tests in `authPrompt.test.ts` run against pure functions with these names, and the electron handler only calls them:
- `authStoreLogic.ts`: `decideAuthFill({ isBot, handed, isProxy, origin, realm, store })` returns `fill` or a reason (`bot`, `handed`, `proxy`, `realm`, `none`); it is called when the sheet opens and again at fill time (B4, B7). `shouldOfferSave({ isBot, handed, isProxy, encryptionAvailable, neverForSite })` for the "Save password" box (B1, B3). `savedRows(store)` returns the rows the Settings list shows (site, realm, user, no password) for B6; the Settings test checks it, with no new e2e spec (PCB-T4a stays rows 101 and 102 only).
- `isAppSender(frameInfo)` (pure, takes the sender's URL and webContents id): the one check the IPC line in `ipc.ts` calls for `webAuth:*`; tests assert a non-app sender is refused for list, remove, removeAll and forget.
- The B2 test of "settings export, snapshot and sync payload builders" must name each builder it runs: the spec agent lists them at its start commit by searching for the settings export, the server snapshot and the sync payload (no function by that name was found at bf76608f6 by a name search, so none is invented here). The test only reads them. `server/src/snapshot.ts` is a core file (rule F5): the test runs its builder and never edits it.

Blocking review items: a password in a log, a snapshot, an export, a crash report or the renderer after the sheet closes; any code path that writes a plain-text file; a fill into a Bot or handed tab; any IPC channel, route or tool that returns a password; a change to `ownerSavedLogins`.

waitsFor: PCB-5 (BrowserSettings.tsx), QF-C1 (pageDialogs.ts, ipc.ts, preload/index.ts), NM-D1 (pageDialogs.ts, ipc.ts, preload/index.ts), NM-S1 (pageDialogs.ts). The tool adds any other in-flight gate from the file list.

---

### PCB-T1: Tests: chords, windows and menus (includes the red shortcut test)

kind: test. size: M.
Rows: chrome-behavior-002, -006, -008, -009, -018, -020, -023, -026.
Drift keys: none.

Notes:
- -018 is DONE_RED: its only covering test, `main/webGuard.test.ts` "every app shortcut leaves a page" (KNOWN RED), is in bg-dl.names. BG-DL owns the fix. This package does not touch the red test; it waits for BG-DL, then confirms it is green and adds the chord-handler tests below. If BG-DL has already merged and the test is still red, this package builds the fix.
- -009 behaviour exists (alreadyFixed list); this package adds the test.

Tests to write:
- -002: last tab closes the window in web focus (Stage.tsx close path as a pure planner), Cmd+Shift+W still closes the window elsewhere, Close All Windows (PCB-2).
- -006: the Ctrl+Shift+PageUp/Down chord handler and the strip wiring (tabmoveprev / tabmovenext through `strip-act`), not only `nudgeTab`.
- -008: Tab menu items and BrowserStrip move/pin actions call the same stage actions (planner test; fails the build if an id has no action).
- -009: "Split with a copy" opens a copy of the page in a split (stage planner).
- -018: after BG-DL, `webGuard` forwards every `APP_CHORDS` chord from an owner tab and none from a Bot page; the owner-tab extras (reload, hardreload, home) forward only for the owner.
- -020: handlers for the Cmd+D, Cmd+Shift+D, Cmd+Alt+B bookmark chords (Stage.tsx) with a fake bookmark store, and page forwarding of those chords.
- -023: Edit menu items are the standard roles, in order, with the accelerators the roles give (appMenu template).
- -026: App menu holds Settings…, Clear Browsing Data… (Cmd+Shift+Backspace and its nav target), Import Bookmarks and Settings… and the Warn Before Quitting checkbox wired to `pref:warn-quit`.
Where one of these tests shows missing behaviour, the package builds it and the spec says so.

Files: `D/test/appChords.test.ts`, `D/test/appMenu.test.ts`, `D/main/menuLogic.test.ts`, `D/main/webGuard.test.ts`, `D/test/browserTabs.test.ts`, `D/test/stage.test.ts`, `D/test/webChords.test.ts`, `C/Stage.tsx` (only if a test needs a pure planner extracted).
Revision 1 (review cb-cv item 8): `BG-DL` is now in the plan.json waitsFor (it was only in this text) and `D/main/webGuard.test.ts` is in the plan.json files, so the tool gates this package on BG-DL by file. The find chords in the -018 note are at appChords.ts:8 (the earlier text said :9). Plan.json also carries `PCB-10` in waitsFor (profile and email chords tested here).

Blocking review items:
- weakening or deleting the BG-DL test;
- a test that spawns Electron;
- a test that pins a menu accelerator that PCB-2 moves.

waitsFor: BG-DL, KB-1 (appChords.test.ts, appMenu.test.ts), GP-1 (appMenu.test.ts), GP-5 (appMenu.test.ts), NM-D1 (Stage.tsx), NM-S1 (Stage.tsx), PCB-1, PCB-2, PCB-3.

---

### PCB-T2: Tests: omnibox, toolbar, bookmarks bubble, back/forward menu and swipe mapping

kind: test. size: M.
Rows: chrome-behavior-036, -064, -069, -071, -072, -076, -077, -079, -080, -081.
Drift keys: none.

Tests to write (unit, with injected clocks and fakes):
- -036: `lib/webBar.ts` more-menu rows (Back, Forward, Reload, Zoom, Print, Find, Save) per state, in order.
- -064: first click selects all, second click places the caret, the URL is not elided on focus (extract the focus state machine from AddressBar.tsx:85-87 into a pure function).
- -069: keyword chip (`webUrl.ts:20-28`, AddressSuggest.tsx:117,133-134): Tab enters search mode, Backspace on an empty query leaves it.
- -071: arrow preview rewrites the field and Esc restores it; Esc is a single press; Shift+Delete forgets a history row.
- -072: `main/omnibox.ts` ranking and the clipboard-URL row.
- -076: star bubble paths: Done keeps, Remove deletes, Esc keeps (BookmarkStar logic into a pure reducer).
- -077: AddressBar.tsx:74-78 (the behaviour the row names: security chip and URL display; elision on blur).
- -079: WebToolbar.tsx:129-130 Reload/Stop morph and shift-click hard reload.
- -080: back/forward long-press history menu (main/web.ts:334-335,382 provides the entries).
- -081: swipe: `main/window.ts:131-133` maps the `swipe` event to back/forward; test the mapping with a fake window (the real two-finger gesture stays in ownerQA).
Where a test shows missing behaviour, the package builds it and says so in its spec.

Files: `D/test/omniSuggest.test.ts`, `D/test/omniEnter.test.ts`, `D/test/omnibox.test.ts`, `D/test/bookmarks.test.ts`, `D/test/webBar.test.ts`, `D/test/swipe.test.ts`, `C/AddressBar.tsx`, `C/AddressSuggest.tsx`, `C/BookmarkStar.tsx`, `C/WebToolbar.tsx`, `D/main/window.ts`, `D/main/web.ts` (only to extract pure functions).

Blocking review items:
- source-regex tests that only grep markup (not behaviour);
- a test that needs a display;
- extraction that changes behaviour.

waitsFor: QF-C1 (web.ts, window.ts, WebToolbar.tsx), NM-D1 (window.ts), NM-S1 (window.ts), BG-DD (AddressBar.tsx), NM-J2 (not started: AddressSuggest.tsx, swipe.ts, web.ts), NM-D2 (not started: window.ts), PCB-4.

---

### PCB-T3b: Tests B: tab strip behaviour (held widths, pinned tabs, mute and capture dot, spinner, hover card, middle-click close)

Split from PCB-T3 (PLAN.md item B). Kind test, size M. Rows chrome-behavior-042, 043, 046, 047, 048, 053: the bullets for those rows in the PCB-T3a section below (that text is the specification). Pure-model tests over files PCB-8 already changed; no product file is listed. waitsFor PCB-8.

### PCB-T3a: Tests A: Chrome metrics (232 px tab, radius 10, 35 px strip, 34 px field) and the load bar

PLAN.md split (item B): this section keeps the metrics bullets (rows chrome-behavior-037, 039, 040, 073, 078, 082; files toprail.css, browserstrip.css, addressbar.css, Tooltip.tsx, BrowserStrip.tsx). The strip-behaviour bullets (042, 043, 046, 047, 048, 053) are PCB-T3b.

kind: test. size: M.
Rows: chrome-behavior-037, -039, -040, -042, -043, -046, -047, -048, -053, -073, -078, -082.
Drift keys: none.

Tests to write:
- Metrics (-037, -039, -040, -073, -078): a test that reads the post-NM-S1/LG-TABS CSS and pins the Chrome numbers (232 px tab, radius 10, 35 px strip, min 32 px, active 56 px, 34 px toolbar field). DECISIONS says Chrome's 34 px wins; the current showHomeButton toolbar is 46 px (addressbar.css:43-45), so the test records the decided number. Revision 1 (review cb-cv item 7): this package pins ONLY the 34 px location bar field and button (rows -073, -078) and builds NO CSS change; the 46 px toolbar height question is PCV-T4a's (chrome-visual-059) and is not pinned here, so two test packages cannot pin different heights. A pin that fails is reported to the main session, which re-runs waves.mjs (rule F8). The tab, radius and strip numbers are pinned from PCV-2's final CSS.
- -042: `holdWidths` keeps widths while the pointer is in the strip after a close (stripMotion.ts:35).
- -043: BrowserStrip.tsx:144-145 pin/unpin and favicon-only pinned tabs via a pure row model.
- -046: mute click toggles `audioMuted`; the capture dot shows for camera and mic (tabLive.ts).
- -047: spinner and sad icon states from tab state (tabLive.ts, faviconStore).
- -048: hover card content: title, host, memory line when present, grace period and slide (Tooltip.tsx:16-76, hoverCard.ts).
- -053: BrowserStrip.tsx:341 middle-click closes and the row's keyboard actions.
- -082: the load bar state (`.web-load`, browserstrip.css:83) from `loading` and progress.

Files: `D/test/stripMotion.test.ts`, `D/test/tabLive.test.ts`, `D/test/hoverCard.test.ts`, `D/test/tabMetrics.test.ts` (new), `D/test/browserTabs.test.ts`, `R/ui/Tooltip.tsx`, `C/BrowserStrip.tsx`, `C/toprail.css`, `C/browserstrip.css`, `C/addressbar.css`.

Blocking review items:
- pinning a number that LG-TABS or NM-S1 later changes without reading their final CSS;
- a pixel test that depends on rendering;
- changing the Liquid Glass off look.

waitsFor: LG-TABS, NM-S1 (addressbar.css, browserstrip.css, toprail.css), QF-C1 (addressbar.css), BG-DD (addressbar.css), NM-J2 (not started: browserstrip.css, toprail.css, addressbar.css), NM-G2 (not started: toprail.css), NM-S2, NM-B2 (not started: browserstrip.css), PCB-8.

---

### PCB-T4b: Tests B: link bubble, find bar, zoom persistence and chip, zoom steps, downloads bubble

Split from PCB-T4 (PLAN.md item B). Kind test, size M. Rows chrome-behavior-083, 084, 085, 087, 088, 089, 090: the bullets for those rows in the PCB-T4a section below (that text is the specification). Files: D/main/webZoom.ts, webtab/find.ts, webtab/linkbubble.ts, webtab/zoom.ts (pure functions extracted by PRC-2 modules), R/components/DownloadsButton.tsx, WebToolbar.tsx. waitsFor PCB-7, PCV-6, PCV-7, PRC-2.

### PCB-T4a: Tests A: page context menu, dialogs, permission and download prompts, PDF viewer enablement

PLAN.md split (item B): this section keeps the bullets for rows chrome-behavior-060, 101, 102 and 110 (files webMenuLogic.ts, pageDialogs.ts, webGuard.ts, downloads.ts). The other bullets are PCB-T4b.

kind: test. size: M.
Rows: chrome-behavior-060, -083, -084, -085, -087, -088, -089, -090, -101, -102, -110.
Drift keys: none.

Tests to write:
- -060: the page context menu opens at the pointer, Esc closes, disabled items stay (build the menu from a fake event; `webMenu.ts:92,99`).
- -083: link bubble: show delay, left/right dodge when the pointer nears it, url text (linkBubble.ts; WebTab.tsx:355,721).
- -084: find bar (WebTab.tsx:686-687): Enter next, Shift+Enter previous, count, Esc closes and clears.
- -085: find bar dodge (WebTab.tsx:417-423) with Cmd+F re-focus and select-all.
- -087: zoom persists per host across restart (`webZoom.ts:8-12`; real store with a temp dir, not a source check).
- -088: zoom chip shows the percent and resets on click (webZoom.ts:31; WebToolbar.tsx:108-111).
- -089: Cmd+scroll or pinch zoom steps (webZoom.ts:64,73) with the table of steps.
- -090: downloads bubble auto-open, 5 s close and progress ring (`DownloadsButton.tsx:34-49,64`), injected clock.
- -101: `pageDialogs.ts:22-29` alert, confirm, prompt and beforeunload sheet decisions.
- -102: `pageDialogs.ts:76`, `index.ts:345`, `downloads.ts:49` the permission/external-protocol/download-prompt decisions.
- -110: the PDF viewer is enabled for the owner's tab and off for a Bot's page (`webGuard.ts:18 plugins:true` as a webPreferences function test); the viewer toolbar itself stays an owner check.
Where a test shows missing behaviour, the package builds it and says so.

Files: `D/main/webMenuLogic.test.ts`, `D/test/linkBubble.test.ts`, `D/test/findBar.test.ts` (new), `D/test/webZoom.test.ts` (new), `D/test/downloads.test.ts`, `D/test/pageDialogs.test.ts`, `D/main/webGuard.test.ts`, `D/main/webZoom.ts`, `D/main/pageDialogs.ts`, (revision 2: `C/WebTab.tsx` struck, webtab modules per plan.json) and `C/DownloadsButton.tsx` (only to extract pure functions).

Blocking review items:
- a test that reads source text instead of running the function;
- touching the owner's real data folders or port 4000.

waitsFor: QF-C1 (pageDialogs.ts, WebTab.tsx), NM-D1 (pageDialogs.ts), NM-S1 (pageDialogs.ts), NM-J2 (not started: WebTab.tsx), PCB-5, PCB-6, PCB-7, PCB-11 (revision 1: same file main/pageDialogs.ts).

---

## Not applicable

Each is a sub-item. The main session judges them. Reasons use the DECISIONS.md list: no extension host, Cast, Translate, install icons and Google services (21:00 re-check section, "Some PARTIAL sub-items are not worth building"), or no such subsystem.

- chrome-behavior-001: File > New Isolated Window. Chrome shows it only for Isolated Web Apps (conditional item, spec line 50); Tabs has no web-app install or isolated-app subsystem. Private window covers the privacy case.
- chrome-behavior-015: navigating to an arbitrary `file://` URL. Tabs deliberately refuses file: (shared/webUrl.ts isWebUrl) and opens local HTML only through the sandboxed htmlPages path with its CSP (QF-C1, Library and HTML content trust); a raw file: page would bypass that trust model (DECISIONS.md "Build every row" reason 5, security hole). The Open File chooser is built on the safe path.
- chrome-behavior-016: in-app print preview. Electron has no print preview API (reason 2); `webContents.print()` shows the macOS system print panel, which has its own preview, and the native Mac look decision prefers the system panel.
- chrome-behavior-029: View > Cast… (no Cast subsystem; DECISIONS.md lists Cast).
- chrome-behavior-029: Developer > Allow JavaScript from Apple Events (Tabs has no AppleScript dictionary and no scripting host; DECISIONS.md lists it).
- chrome-behavior-032: Guest profile entry. Chrome's Guest is a temporary profile; Tabs's private window is that feature and is in the same menu.
- chrome-behavior-034: Window > Extensions (no extension host; DECISIONS.md lists it).
- chrome-behavior-035: Help > Report Unsafe Site (needs the Google Safe Browsing reporting service; Google services, DECISIONS.md).
- chrome-behavior-057: page menu Cast… (no Cast subsystem).
- chrome-behavior-075: translate, install-app and Cast address bar icons (no Translate service, no install flow, no Cast; DECISIONS.md lists "Translate", "install icons").
- STRUCK (revision 1, main session: row 100 is built, see PCB-5 conditions and PCB-11; not an NA call any more) chrome-behavior-100: saving HTTP-auth credentials in a password manager. Tabs has no password manager or saved-credential store, and building one is a separate, security-sensitive feature, not browsing parity (reason 5 for a blind build). The Sign in sheet itself exists and is covered by PCB-T4.
- chrome-behavior-114: history sync from other devices (Google account service).

## Already fixed

Behaviours the rows list that bf76608f6 already has (the row stays in a package only for the missing part or the tests):
- chrome-behavior-001: New Window and New Private Window exist on Cmd+Alt+N and Cmd+Alt+Shift+N (D/shared/appChords.ts:12, R/lib/webTab.ts:138, appMenu.ts File section).
- chrome-behavior-009: "Split with a copy" opens a copy of the page in a split (C/BrowserStrip.tsx:274 and :451); the PARTIAL claim in the old audit was stale. Only the test is missing (PCB-T1).
- chrome-behavior-012: Cmd+Shift+R hard reload and Esc stops a load (C/WebTab.tsx:267, :442-444).
- chrome-behavior-013: the toolbar Home button honours settings.homepage (C/WebToolbar.tsx:131).
- chrome-behavior-014: Cmd+L focus and select-all (C/WebTab.tsx:454, C/AddressBar.tsx:87).
- chrome-behavior-016: Cmd+P prints (D/main/webMenuLogic.ts:88) and File > Save Page As exists (appMenu.ts File section).
- chrome-behavior-057: Back, Forward, Reload, Save, Print, Translate, View source and Inspect are in the page menu (D/main/webMenuLogic.ts).
- chrome-behavior-061: Cmd-click, middle-click, target=_blank, Cmd+Shift-click and Shift-click (D/main/webGuard.ts popupDecision; webGuard.test.ts:197-205).
- chrome-behavior-107: auto reload on the first crash and the failure card with the sad icon (C/WebTab.tsx:357-371, R/lib/tabLive.ts crashPlan).
- chrome-behavior-108: the page fullscreen "Press Esc to exit" hint exists (C/WebTab.tsx:673, R/lib/lockHint.ts).
- chrome-behavior-109: PiP from the page menu (D/main/webMenuLogic.ts:48, webMenu.ts:119).
- chrome-behavior-112: DevTools through Cmd+Opt+I and Inspect; View Source writes a temp file (webMenu.ts:27-32).
- chrome-behavior-018: the code (appChords.ts:9, WebTab.tsx:272,417-423, appMenu.ts:134-136) is present; only the test is red and BG-DL owns it.

## ownerQA

No row in this area has final status NEEDS_REAL_ACCOUNT. Two rows need a real device or system state the owner should check by hand at the end:
- chrome-behavior-081: two-finger scroll swipe goes Back and Forward (needs a real trackpad and the Mac's "Swipe between pages" setting).
- chrome-behavior-108: app full screen toolbar reveal and the page fullscreen hint timing (needs a real window and display).
- chrome-behavior-110: the PDF viewer toolbar on an owner tab (static tests cannot show the viewer).
- chrome-behavior-028: native Spelling and Transformations menu actions in a real text field (the first responder actions need a live window).
