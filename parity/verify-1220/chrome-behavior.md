# Verify 2026-12-20: chrome-behavior (120 rows) against build commit 68a506a21

Method: read-only. Code read from git objects of 68a506a21 only (git grep, git show). No tests were run. "Test" means a test file and test name that exists in that commit and is not in baseline/build-68a506a21/i21-m-desktop.names or i21-m-server.names. Paths are relative to packages/desktop/src unless they start with `e2e/` (packages/desktop/e2e/pr/, written but not run here).

Known-red tests that bear on this area (from i21-m-desktop.names): `main/webGuard.test.ts` "every app shortcut leaves a page for the app, from the one list in shared/appChords.ts" and `test/shortcuts.test.ts` "every app chord has a description in the one registry...". Rows whose only covering test is one of these are DONE_RED.

Owner decisions applied: DECISIONS.md section "PARITY-BACKLOG section 3 is overridden" (build bookmarks, user tab groups, windows, context-sensitive Chrome chords for 002/004/005/007/011; 105 only if a safe Electron path exists, and one was found: certProceed.ts). No chrome-behavior row is listed in PARITY-BACKLOG-2 section 0 "Rows with no package, on purpose". Rows 010, 024, 032, 092, 106, 120 were marked not_applicable by the audit and have no package; they are reported NO_PACKAGE_BY_DESIGN with a note that section 0 does not list them.

## Counts by status

| Status | Rows |
|---|---|
| DONE | 80 |
| DONE_RED | 1 |
| DONE_UNTESTED | 29 |
| PARTIAL | 4 |
| MISSING | 0 |
| DECLINED | 0 |
| NO_PACKAGE_BY_DESIGN | 6 |
| NEEDS_REAL_ACCOUNT | 0 |
| Total | 120 |

Visual rows (037, 039, 040, 073, 078): CSS was read, but a static check cannot settle the look. Many behaviours also need a live Electron run (the package notes all say "QA pending"); this report only certifies code and tests.

## Rows

Format: id | status | package | evidence | test | note

- chrome-behavior-001 | DONE | P87 | renderer/lib/webTab.ts:138 openBrowserWindow (Private profile), shared/appChords.ts:12 newwindow/privatewindow, main/appMenu.ts:122, renderer/components/Stage.tsx:103 | test/privateProfile.test.ts (all 4), test/privateAllow.test.ts, test/webProfiles.test.ts, test/popOut.test.ts "chat, session and tab windows..." | Cmd+N still opens a New tab; windows are Cmd+Opt+N and Cmd+Opt+Shift+N. A window is a pop-out holding one tab (popOutApp), not a full multi-tab Chrome window.
- chrome-behavior-002 | DONE_UNTESTED | P97 | renderer/context.tsx:511 close-focus {web: inWebTab}, Stage.tsx:341 last web tab then window.close(), main/menuLogic.ts moveCloseAccelerator | test/closeKey.test.ts (key detection only), main/menuLogic.test.ts, test/appMenu.test.ts (close label) | The "last tab closes the window" path has no test. No Close All Windows.
- chrome-behavior-003 | DONE | none | shared/appChords.ts:9 reopen Mod+Shift+T, renderer/lib/stage.ts:106,198 | test/stage.test.ts "reopen brings back the newest closed tab of this Bot..." | Row was already `have`.
- chrome-behavior-004 | DONE | P97 | shared/appChords.ts webMeaning step (Ctrl+PageUp/Down any focus, Cmd+Opt+Left/Right in a web tab), Stage.tsx:280, WebTab.tsx:448 | test/webChords.test.ts "in a web tab Chrome keys win..." and "elsewhere the app meaning stands..." | Context-sensitive as DECISIONS.md:34 asks.
- chrome-behavior-005 | DONE | P97 | webMeaning jump (Cmd+1-8, Cmd+9 last tab), Stage.tsx:280 | test/webChords.test.ts same two tests | Outside a web tab Cmd+1-9 still open Bots.
- chrome-behavior-006 | DONE | P47 | Stage.tsx:279 Ctrl+Shift+PageUp/Down emit strip-act, BrowserStrip.tsx:280 move-left/right, appMenu.ts:175 | test/browserTabs.test.ts "planTabDrop and nudgeTab: reorder, swap inside a group, leave the group" | Chord handler itself has no test; the nudge logic does.
- chrome-behavior-007 | DONE | P97 | webMeaning search (Cmd+Shift+A in a web tab), renderer/components/TabSearch.tsx | test/webChords.test.ts "tab search matches every word in title or address" | Elsewhere Cmd+Shift+A is the approval jump.
- chrome-behavior-008 | DONE_UNTESTED | P47 | BrowserStrip.tsx:273 case duplicate, :450 menu entry (also "Duplicate N tabs"), appMenu.ts:174 Tab > Duplicate Tab | none found for duplicate | Searched test/ for Duplicate: only unrelated hits.
- chrome-behavior-009 | PARTIAL | P47 | Split chords shared/appChords.ts:10, renderer/lib/splitGrid.ts, Stage.tsx | test/stage.test.ts split tests, test/splitGrid.test.ts | Split opens a pane picker, not a copy of the page as Chrome's New split tab does; chords differ. P47.md lists 009 as left out and no later code found (searched "split" with duplicate in Stage.tsx/webTab.ts).
- chrome-behavior-010 | NO_PACKAGE_BY_DESIGN | none | n/a (audit: not_applicable; Tabs has Chat only/Split/Full layouts and a horizontal strip) | none | Not listed in PARITY-BACKLOG-2 section 0; reported here because it has no package and no build.
- chrome-behavior-011 | DONE | P97 | webMeaning history (Cmd+Left/Right in a web tab), shared/appChords.ts:20-25 webback/webforward | test/webChords.test.ts "in a web tab Chrome keys win..." | No right-to-left mirroring (optional in the row).
- chrome-behavior-012 | DONE | P47 | WebTab.tsx:264-267,437 reloadIgnoringCache; shared/appChords.ts:17 OWNER_TAB_CHORDS reload/hardreload; WebTab.tsx:442 Esc stops a load; appMenu.ts:151-152 | main/webGuard.test.ts "⌘R is the owner Browser tab's only: a Bot tab or a frame keeps it" | Hard-reload chord forwarding is not asserted separately.
- chrome-behavior-013 | DONE_UNTESTED | P47 | OWNER_TAB_CHORDS home Mod+Shift+H, WebTab.tsx:269 (home opens New tab), WebToolbar.tsx showHomeButton + settings.homepage, appMenu.ts:178 | none found | Home button is a setting (off by default).
- chrome-behavior-014 | DONE | none | WebTab.tsx openAddr on Cmd+L, AddressBar.tsx onFocus select() | e2e/feat-omnibox-row.spec.ts:46 (field selected whole) | e2e only; not run here.
- chrome-behavior-015 | PARTIAL | P54 | main/index.ts:193-196 showOpenDialog limited to html/htm, appMenu.ts:123 "Open File..." and "Open Location..." | none | Only HTML files open (as page tabs); other local files and file: pages are refused by design; Cmd+O is the Full layout chord. Searches: showOpenDialog, "Open file", openFile in main/renderer.
- chrome-behavior-016 | DONE | P54 | main/webMenu.ts:40 savePage html/pdf, appMenu.ts:126-127 Save Page As / Save as PDF / Print, lib/webBar.ts:57,66 | main/webMenuLogic.test.ts "print chord is Cmd+P on the Mac, Ctrl+P elsewhere..." and "P36 groups: save, media, go to URL..." |
- chrome-behavior-017 | DONE | none | main/webGuard.ts forwardsKey forwards only app chords | main/webGuard.test.ts "editing keys, zoom, Esc and every key without ⌘/Ctrl stay with the page" |
- chrome-behavior-018 | DONE_RED | P33 | shared/appChords.ts:9 find/findnext/findprev/findsel, WebTab.tsx:272,417-423, appMenu.ts:134-136 Find submenu | only main/webGuard.test.ts "every app shortcut leaves a page..." covers chord forwarding, and it is in i21-m-desktop.names | find.test.ts and findDodge.test.ts do not cover the chords. Code is present.
- chrome-behavior-019 | DONE | P34 | shared/webZoom.ts:3 ZOOM_PERCENTS (25..500), main/webGuard.ts zoomedLevel | main/webGuard.test.ts "zoom keys step through Chrome's list (25..500), 0 resets..." |
- chrome-behavior-020 | DONE | P53 | appChords history Mod+Y, bookmark Mod+D, bookmarkall, bookmarks Mod+Alt+B, downloads Mod+Shift+J (shared/appChords.ts:10-12), Stage.tsx:296, appMenu.ts:112 Clear Browsing Data | test/appMenu.test.ts "G-22: every APP_CHORDS id has a menu item...", test/bookmarksMenu.test.ts | Forwarding of these chords out of a page relies on the red webGuard test.
- chrome-behavior-021 | DONE | P54 | main/webMenuLogic.ts devKeyAction/isDevToolsKey, webMenu.ts, appMenu.ts:157 Developer submenu | main/webMenuLogic.test.ts "devtools shortcut", "devKeyAction maps F12, console and view-source chords", "dev chords: element picker is mac-only" | DevTools stay detached (docking not built).
- chrome-behavior-022 | DONE | P54 | appMenu.ts:109-118 app menu with Settings, hide, quit; chord settings | test/appMenu.test.ts "G-22: a packaged menu has no dev roles, has Help with role help, names Tabs..." | Cmd+Shift+I stays Details by design.
- chrome-behavior-023 | DONE_UNTESTED | none | appMenu.ts:131-141 Edit menu roles | none that checks the Edit items | appMenu.test.ts checks menu shape only.
- chrome-behavior-024 | NO_PACKAGE_BY_DESIGN | none | n/a (audit: not_applicable; toolbar is part of tab content) | none | Not listed in section 0.
- chrome-behavior-025 | DONE | P07 | main/windowLifecycle.ts:52 hold-to-quit, appMenu.ts:114 Warn Before Quitting | main/windowLifecycleLogic.test.ts "hold-to-quit: single press shows the hint..." and "quit shortcut \"double\"..." |
- chrome-behavior-026 | DONE | P54 | appMenu.ts:109-118 Settings, Clear Browsing Data, Import Bookmarks and Settings, Warn Before Quitting | test/appMenu.test.ts, main/menuLogic.test.ts |
- chrome-behavior-027 | DONE | P54 | appMenu.ts:120-129 New Window, Private Window, Open File, Open Location, Save, Print | test/appMenu.test.ts (accelerators, no repeats) |
- chrome-behavior-028 | DONE | P33 | appMenu.ts:131-141 Edit with Find submenu (Find, Next, Previous, Use Selection) | test/appMenu.test.ts "G-22: every APP_CHORDS id has a menu item..." |
- chrome-behavior-029 | DONE | P54 | appMenu.ts:144-162 Stop, Hard Reload, zoom, bookmarks bar, Always Show Full URLs, Developer | test/appMenu.test.ts, main/menuLogic.test.ts |
- chrome-behavior-030 | DONE | P53 | appMenu.ts:180-183 History menu | test/appMenu.test.ts |
- chrome-behavior-031 | DONE | P94 | lib/bookmarks.ts, shared/bookmarks.ts, main/bookmarksMenuLogic.ts, appMenu.ts:184 | test/bookmarksMenu.test.ts "the Bookmarks menu lists the bar, folders as submenus, then Other Bookmarks", test/bookmarks.test.ts | Built per DECISIONS Q7; Favorites stay separate.
- chrome-behavior-032 | NO_PACKAGE_BY_DESIGN | none | audit: not_applicable (needs Google profiles) | test/webProfiles.test.ts exists for Tabs' own named profiles | No menu-bar Profiles menu; named browser profiles and "New tab in <profile>" exist (TopRail.tsx:58-60). Not listed in section 0.
- chrome-behavior-033 | DONE | P47 | appMenu.ts:172-179 Tab menu, BrowserStrip.tsx:260-287 strip-act | test/appMenu.test.ts |
- chrome-behavior-034 | DONE | P54 | appMenu.ts:185-187 Minimize, Zoom, Task Manager, Downloads, Front | test/appMenu.test.ts | No Extensions item (Tabs has none).
- chrome-behavior-035 | DONE | P54 | appMenu.ts:188-190 Tabs Help, Keyboard Shortcuts, Updates, Report an Issue, Reveal Logs | test/appMenu.test.ts "G-22: ... has Help with role help" |
- chrome-behavior-036 | DONE_UNTESTED | P54 | renderer/lib/webBar.ts:48-79 webMoreItems: New window/private, Bookmarks, History, Downloads, Settings, zoom, Print, Save | none (webMoreItems has no test) |
- chrome-behavior-037 | DONE_UNTESTED | P67 | renderer/components/toprail.css:23,43-44 tab 232px wide, radius 10px, 35px active tab with flares | none | Static CSS read; the look is not settled by it. P67 says QA pending.
- chrome-behavior-038 | DONE | P96 | browserstrip.css:132 data-pinned tabs 64px; pinned tabs lead the strip; pinned sites also in sidebar (lib/pinnedSites.ts) | test/browserTabs.test.ts "pinned tabs lead the strip and survive close others", test/pinnedSites.test.ts | Pinned width 64px, not Chrome's favicon-only width.
- chrome-behavior-039 | DONE_UNTESTED | P67 | toprail.css:44,47 min-width 32px, active tab holds 56px, then the strip scrolls | none | Static only.
- chrome-behavior-040 | DONE_UNTESTED | P67 | browserstrip.css:58-59 container queries (title hidden at 72, close hidden on inactive at 64), toprail.css:52 data-fade tail | none | Row says keep; kept.
- chrome-behavior-041 | DONE | P67 | toprail.css:36-37,54-58 sideways scroll with edge fades | e2e/feat-chrome-tabs.spec.ts:38 "no overflow chevron; tabs scroll sideways and every tab stays reachable" | e2e only; Tabs scrolls instead of stacking, as the audit says to keep.
- chrome-behavior-042 | DONE_UNTESTED | P49 | renderer/lib/stripMotion.ts:35 holdWidths, BrowserStrip.tsx:340 releaseWidths on mouse leave | none (stripMotion.test.ts covers flipDeltas, drag, dropSlot only) |
- chrome-behavior-043 | DONE_UNTESTED | P49 | BrowserStrip.tsx:144-145 select on mouse press, middle-click close (onAuxClick) | none |
- chrome-behavior-044 | DONE | P49 | BrowserStrip.tsx:204,249,256 playFlip, previewShift, shouldDetach | test/stripMotion.test.ts "drag: 10 px starts it, 15 px above or below the strip detaches", "dropSlot...shiftSigns", "flipDeltas..."; test/browserTabs.test.ts planTabDrop; e2e/feat-stage-tab-drag.spec.ts |
- chrome-behavior-045 | DONE | P47 | BrowserStrip.tsx:12,145 selectRange/toggleSelect, lib/browserTabs.ts:81 | test/browserTabs.test.ts "multi-select: shift ranges in strip order, cmd toggles, menu actions cover the selection" |
- chrome-behavior-046 | DONE | P48 | BrowserStrip.tsx:110,153,275 speaker/mute, WebTab.tsx:639 setAudioMuted, browserstrip.css:87-91, sitePermsMain.ts:83 capture dot | test/tabLive.test.ts "alertPhase holds an ended alert 5 s, fades it for 1 s, then drops it" | Mute click path itself has no test.
- chrome-behavior-047 | DONE | P48 | BrowserStrip.tsx:146, browserstrip.css:83 spinner, lib/tabLive.ts, components/Favicon.tsx | test/tabLive.test.ts, test/faviconStore.test.ts, main/favicon.test.ts |
- chrome-behavior-048 | DONE | P32 | BrowserStrip.tsx:69-79,120,145 hover card (title, domain, memory, preview), lib/hoverCard.ts | test/hoverCard.test.ts "card delay runs 300 ms at pinned width to 800 ms at standard width, clamped" | Card body content untested.
- chrome-behavior-049 | DONE | P47 | BrowserStrip.tsx:412-452 TabMenu (Reload, Duplicate, Mute site, Add to group, Move to, Close others/right) | test/browserTabs.test.ts "tabsToClose picks the others or the tabs to the right", "multi-select..." |
- chrome-behavior-050 | DONE | P95 | lib/tabGroups.ts, BrowserStrip.tsx:37,349,418 "Add to group", GroupBubble.tsx | test/tabGroups.test.ts (3 tests) | Built per DECISIONS Q7.
- chrome-behavior-051 | DONE | none | TopRail.tsx new-tab-btn right after the last chip | test/tabstripPlusToolGroup.test.ts "the strip renders the + (New tab, with its shortcut) right after the tabs" |
- chrome-behavior-052 | DONE | P47 | lib/stage.ts:55-56,198 closed stack kept across restarts (CLOSED_MAX) | test/stage.test.ts "closed stack: capped at 10...", "persistence round-trips and drops the dirty flag" | Still one window, no multi-tab entries.
- chrome-behavior-053 | DONE_UNTESTED | P47 | BrowserStrip.tsx:341 accepts text/uri-list and opens a tab | none |
- chrome-behavior-054 | DONE | P36 | main/webMenuLogic.ts link group (open in tab, copy, save link, incognito and other profiles), webMenu.ts | main/webMenuLogic.test.ts "link, image and selection groups...", "link menu: incognito and other profiles only when offered, owner tabs only" |
- chrome-behavior-055 | DONE | P36 | webMenuLogic.ts:42 image group (open, copy, copy address, save image) | main/webMenuLogic.test.ts "link, image and selection groups..." | No Lens (Google).
- chrome-behavior-056 | DONE | P36 | webMenuLogic.ts selection group incl. Go to URL, search | main/webMenuLogic.test.ts "P36 groups: save, media, go to URL, add to dictionary, save page" | No Translate.
- chrome-behavior-057 | DONE | P36 | webMenuLogic.ts page group (Back, Forward, Reload, Print, Save page, Inspect) | main/webMenuLogic.test.ts "blank page: navigation, print, inspect", "P36 groups..." | No Cast, Lens, Translate (Google services).
- chrome-behavior-058 | DONE | P36 | webMenuLogic.ts:61 add-dict, webMenu.ts:118 addWordToSpellCheckerDictionary | main/webMenuLogic.test.ts "editable: spelling, then edit items...", "P36 rest: email, highlight link, writing direction, spell and emoji items" |
- chrome-behavior-059 | DONE | P36 | webMenuLogic.ts:43-44 video/audio group (loop, controls, PiP, save) | main/webMenuLogic.test.ts "P36 groups: save, media, go to URL..." |
- chrome-behavior-060 | DONE | none | main/webMenu.ts native Menu.popup on guest context-menu | main/webMenuLogic.test.ts "every id the page menu can produce has an action in webMenu.ts" |
- chrome-behavior-061 | DONE | P47 | main/webGuard.ts popupDecision, web.ts, popups.ts | main/webGuard.test.ts "popups: window.open with features is a popup window, target=_blank and ⌘-click are tabs..." (:205 shift-click opens a window); e2e/feat-cmd-click-background-tab.spec.ts | Opt-click download not verified.
- chrome-behavior-062 | DONE | P50 | AddressSuggest.tsx modified Enter; lib/webTab.ts:131 openFromOmnibox | test/omniEnter.test.ts "modified Enter: Cmd/Opt new tab, with Shift background, Shift alone a window, Ctrl the .com completion" |
- chrome-behavior-063 | DONE | none | main/popups.ts, shared/popupPolicy.ts, WebToolbar popup chip | test/popupPolicy.test.ts (4), main/webGuard.test.ts popups tests, test/privatePopupAllow.test.ts, e2e/fix-browser-popups.spec.ts |
- chrome-behavior-064 | DONE | none | AddressBar.tsx onFocus select-all, first-click handling | e2e/feat-omnibox-row.spec.ts:46 | e2e only.
- chrome-behavior-065 | DONE | P50 | AddressBar.tsx:82 idle view host-only (bold), fullUrls toggle line 71, shared/siteInfo.ts "Not secure" | test/browserTab.test.ts "address bar parsing", test/siteInfo.test.ts |
- chrome-behavior-066 | DONE | none | AddressSuggest.tsx inline completion, lib/omniSuggest.ts | test/omniSuggest.test.ts "typing a prefix puts the matching row first and completes it inline", test/addrSuggest.test.ts "suffixOf..." |
- chrome-behavior-067 | DONE | P50 | lib/omniSuggest.ts, main/omnibox.ts remote suggestions, addressbar.css:27 rows 40px | test/omniSuggest.test.ts, test/omniEnter.test.ts "search suggestions: each engine answer shape is read..." | Entity rows not built (Google-only).
- chrome-behavior-068 | DONE | P50 | shared/webUrl.ts webTarget, leading ? forces search | test/omniEnter.test.ts "a leading ? forces a search for what follows it...", main/webGuard.test.ts "address bar: URL or search" |
- chrome-behavior-069 | DONE | P50 | shared/webUrl.ts:22-28 keywordOf, AddressSuggest.tsx:51,117,133 chip and Tab | test/omniEnter.test.ts "keywords turn a typed site name into a search of that site" |
- chrome-behavior-070 | DONE | P50 | AddressSuggest.tsx Enter variants | test/omniEnter.test.ts "modified Enter..." (Ctrl .com completion) |
- chrome-behavior-071 | DONE | none | AddressSuggest.tsx:106-109 Shift+Delete forget, Esc restore | test/omniSuggest.test.ts "only history rows can be forgotten...", e2e/feat-omnibox-row.spec.ts:55 |
- chrome-behavior-072 | DONE_UNTESTED | P50 | AddressBar.tsx:69 "Paste and go"/"Paste and search", main/omnibox.ts clipboard text | none |
- chrome-behavior-073 | DONE_UNTESTED | P69 | addressbar.css:2 .ab height 34px, 16px icons, round | none | Static CSS; look not settled.
- chrome-behavior-074 | DONE | P51 | components/SiteInfo.tsx (lock is a button, bubble), shared/siteInfo.ts, AddressBar.tsx:78 | test/siteInfo.test.ts "site info: https secure, plain http labelled, localhost not, other schemes none" |
- chrome-behavior-075 | DONE | P51 | WebToolbar.tsx:106-111 zoom chip, popup chip, BookmarkStar, BlockedPerms | test/siteInfo.test.ts "blocked kinds...", test/popupPolicy.test.ts | No translate or install icons (Google features).
- chrome-behavior-076 | DONE | P94 | components/BookmarkStar.tsx, lib/bookmarks.ts | test/bookmarks.test.ts "the star finds a page under any spelling of its address" | Built per DECISIONS Q7.
- chrome-behavior-077 | DONE_UNTESTED | P50 | AddressBar.tsx:74-78 draggable icon sets text/uri-list | none |
- chrome-behavior-078 | DONE_UNTESTED | P69 | addressbar.css:43-45 toolbar 46px, 34px round buttons; Home button via showHomeButton setting; no extensions or profile chip | none | P69 chose 46px (chrome-visual-059) although DECISIONS says 34px toolbar; static only.
- chrome-behavior-079 | DONE_UNTESTED | P47 | WebToolbar.tsx:129-130 Reload/Stop morph and right-click menu (Reload, Hard reload, Empty cache) | none |
- chrome-behavior-080 | DONE_UNTESTED | P53 | WebToolbar.tsx:96-99 long-press and right-click history list, main/web.ts:334-335,382 | none |
- chrome-behavior-081 | DONE_UNTESTED | P53 | main/window.ts:131-133 swipe event steps back/forward | none | Needs a real trackpad to prove.
- chrome-behavior-082 | DONE_UNTESTED | P48 | browserstrip.css:83 .bs-spin on the chip, .web-load bar in WebTab.tsx | none that asserts the chip spinner | Page load bar kept as well.
- chrome-behavior-083 | DONE | P35 | WebTab.tsx:355,721 update-target-url bubble, lib/linkBubble.ts | test/linkBubble.test.ts "wide and toast timings follow Chrome", "linkText drops the slash of a bare origin only" |
- chrome-behavior-084 | DONE_UNTESTED | P33 | WebTab.tsx:686-687 Previous/Next match buttons | none |
- chrome-behavior-085 | DONE_UNTESTED | P33 | WebTab.tsx:417-423 shared last query, Cmd+G/Cmd+Shift+G/Cmd+E, Enter variants | test/findDodge.test.ts covers only the bar dodging a match | Chord forwarding is the red test.
- chrome-behavior-086 | DONE | P34 | shared/webZoom.ts:3-8 | main/webGuard.test.ts "zoom keys step through Chrome's list..." |
- chrome-behavior-087 | DONE_UNTESTED | P34 | main/webZoom.ts:8-12 per-site levels in web-zoom.json | test/privateProfile.test.ts "web.ts hands the Private flag to downloads, permissions and zoom" is a source check only | Persistence across restart untested.
- chrome-behavior-088 | DONE_UNTESTED | P34 | main/webZoom.ts:31 web:zoom event, WebToolbar.tsx:108-111 percent chip with zoom in/out/reset | none |
- chrome-behavior-089 | DONE_UNTESTED | P34 | main/webZoom.ts:64 setVisualZoomLevelLimits(1,3), :73 zoom-changed wheel handler | none | Needs a live page.
- chrome-behavior-090 | DONE | P70 | components/DownloadsButton.tsx:28-46 auto-open bubble with auto-close | test/downloads.test.ts "the bubble opens only for a running download that began after the toolbar did", "toolbar button: shown while running, unseen or within an hour..." |
- chrome-behavior-091 | DONE | P70 | main/downloads.ts:37,124-125 pause/resume, :86 always-open types, DownloadRowView.tsx | test/downloads.test.ts "prefs: only allowlisted types, lower-case, no repeats; withType adds and removes", "rows carry no path, show only the host, and retry only for web addresses" |
- chrome-behavior-092 | NO_PACKAGE_BY_DESIGN | none | audit: not_applicable (needs Safe Browsing) | test/downloads.test.ts "only documents and media open with the default app..." | Different mitigation only; not listed in section 0.
- chrome-behavior-093 | DONE | P70 | components/DownloadsPage.tsx (search, Clear all, grouped by day), chord Mod+Shift+J | test/downloads.test.ts "Downloads page: search by every word, grouped by day" |
- chrome-behavior-094 | DONE | P70 | main/downloads.ts:69-72 prefs().ask opens a Save panel | test/downloads.test.ts "a file saved where the owner chose is checked against that folder, not Downloads" |
- chrome-behavior-095 | DONE | P51 | WebTab.tsx:665 "Allow this time", AddressBar.tsx prompt card under the lock, main/sitePermsMain.ts | main/sitePerms.test.ts "owner: the five prompted permissions prompt, naming only what is undecided", "a queued request only runs while the page is still on the origin that asked"; e2e/feat-browser-permissions.spec.ts | Allow-once path has no direct test; no quiet-UI mode.
- chrome-behavior-096 | DONE | P51 | WebToolbar.tsx BlockedPerms chips, popup chip | test/siteInfo.test.ts "blocked kinds: only this origin's Block answers", test/popupPolicy.test.ts |
- chrome-behavior-097 | DONE | P51 | SiteInfo.tsx bubble (connection, per-kind permissions, Reset, Clear site data) | test/siteInfo.test.ts |
- chrome-behavior-098 | DONE | P51 | plugins/chromeimport/BrowserSettings.tsx, sitePermsMain.ts:126 web:clearSiteData | main/sitePerms.test.ts "storage: ask deletes the key...", e2e/harden-4-permissions-settings.spec.ts |
- chrome-behavior-099 | DONE | P52 | main/pageDialogs.ts:136-158 alert/confirm/prompt/beforeunload via Page domain, shared/pageDialogs.ts makeDialogGuard | test/pageDialogs.test.ts "dialogHeading names the origin", "dialog guard offers prevent-more on a quick second dialog, then hides until reset" | Wording needs a live check.
- chrome-behavior-100 | DONE | P52 | main/pageDialogs.ts:121 app.on('login') sheet | test/pageDialogs.test.ts "failHost and authTitle", "authStatus is one short line" |
- chrome-behavior-101 | DONE_UNTESTED | P52 | main/pageDialogs.ts:22-29 will-prevent-unload Leave/Stay | none (pageDialogs.test.ts does not cover it) |
- chrome-behavior-102 | DONE_UNTESTED | P52 | main/pageDialogs.ts:76 quit prompt, main/index.ts:345 confirmQuit, downloads.ts:49 | none |
- chrome-behavior-103 | DONE_UNTESTED | P61 | main/external.ts:1-40 allowlist, "Open <app>?" prompt, remembered per origin; prompt in pageDialogs.ts | none (no external.test.ts) |
- chrome-behavior-104 | DONE | P52 | WebTab.tsx:154,375 "didn't load" card with host and ERR_ line, Try again | test/pageDialogs.test.ts "errCode reads the Chrome code from an Electron description", "failHost and authTitle" | No dino game or details toggle.
- chrome-behavior-105 | DONE | P98 | main/certProceed.ts (verify-procedure based Proceed, no certificate-error listener), certTrust.ts, certInfo.ts, WebTab.tsx CertDetails and typedUnsafe | main/certProceed.test.ts (5 tests incl. thisisunsafe), main/certErrorGuard.test.ts | DECISIONS.md:32: a safe path was found (setCertificateVerifyProc), so it was built.
- chrome-behavior-106 | NO_PACKAGE_BY_DESIGN | none | audit: not_applicable (Google Safe Browsing) | none | Not listed in section 0.
- chrome-behavior-107 | DONE | P48 | WebTab.tsx:357-362 render-process-gone, lib/tabLive.ts:15 crashPlan, BrowserStrip.tsx:146 sad icon | test/tabLive.test.ts "crashPlan backs off, gives up after 3 in 30 s, forgives old crashes" |
- chrome-behavior-108 | DONE | P54 | WebTab.tsx web-esc-hint, lib/lockHint.ts | test/lockHint.test.ts (2 tests) | No auto-reveal of the toolbar (audit: none needed).
- chrome-behavior-109 | DONE | P54 | webMenu.ts:119 pip action, webMenuLogic.ts:5,43 canShowPictureInPicture | main/webMenuLogic.test.ts "P36 groups: save, media, go to URL..." |
- chrome-behavior-110 | DONE_UNTESTED | P54 | main/webGuard.ts:18 plugins: true (Chromium PDF viewer) | e2e/fix-split-web-and-pdf.spec.ts covers split with PDFs, not the viewer toolbar | A static check cannot show that the viewer toolbar and thumbnails appear; needs a live run.
- chrome-behavior-111 | DONE | P54 | webMenu.ts wc.print (system panel with preview), savePage pdf, appMenu.ts:127 | main/webMenuLogic.test.ts "print chord is Cmd+P on the Mac, Ctrl+P elsewhere..." | No in-app preview pane.
- chrome-behavior-112 | PARTIAL | P54 | main/webMenu.ts:27-32 viewSource refetches HTML to a temp .txt in the default editor, appMenu.ts:157 | main/webMenuLogic.test.ts "devKeyAction maps F12, console and view-source chords" (chord only) | No in-app view-source tab; DevTools dock position not remembered.
- chrome-behavior-113 | DONE | P94 | components/BookmarksBar.tsx, bookmarksbar.css, webMeaning bookbar (Cmd+Shift+B in a web tab) | test/bookmarks.test.ts "the bar shows what fits and keeps room for the chevron when something is left out", "the menu tree nests folders and splits the bar from Other bookmarks" | Built per DECISIONS Q7.
- chrome-behavior-114 | DONE | P53 | components/HistoryDialog.tsx (search, remove, clear), Stage.tsx:296 Cmd+Y | main/chromeOwner.test.ts "historyList: newest first, every query word must match title or address", "forgetVisit..." | A dialog, not a tab.
- chrome-behavior-115 | DONE | none | lib/stage.ts:346-352 persistence, lib/pinnedSites.ts | test/stage.test.ts "persistence round-trips and drops the dirty flag", test/pinnedSites.test.ts "pins keep their order, survive a round trip..." |
- chrome-behavior-116 | PARTIAL | P53 | components/NewTabPage.tsx:49,76,175 large omnibox, Favorites, Library, Computer; imported bookmarks | test/openBox.test.ts "New tab, empty: Favorites..." | No most-visited tile grid and no Customize button (P53.md lists tiles as left out; searched topSites, Customize in NewTabPage.tsx: none).
- chrome-behavior-117 | DONE | P36 | webMenu.ts:118 add-dict; native macOS spellcheck | main/webMenuLogic.test.ts "P36 rest: ... spell and emoji items" |
- chrome-behavior-118 | DONE_UNTESTED | P47 | BrowserStrip.tsx:341 dropFile on the strip, lib/dragShield.ts | none | Files dropped on page content still do nothing.
- chrome-behavior-119 | DONE | P67 | main/frame.ts:34-35 hiddenInset and traffic lights, lib/stripHit.ts no-drag boxes | test/frame.test.ts, test/stripHit.test.ts (3 tests) | P67.md left the geometry alone; it was already set by #1519.
- chrome-behavior-120 | NO_PACKAGE_BY_DESIGN | none | audit: not_applicable (Google sync) | none | Not listed in section 0.
