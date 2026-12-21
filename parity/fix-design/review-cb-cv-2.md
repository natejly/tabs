# Parity plan review cb-cv 2
Verdict: changes.

Scope: chrome-behavior (PCB-1 to PCB-11, PCB-T1 to PCB-T4b) and chrome-visual (PCV-1 to PCV-8, PCV-T1a to PCV-T7) at plan state "Main-session calls on revision 1". Read at bf76608f6 from git objects only. Nothing was run (no tests, servers, waves.mjs, plancov). I read plan.json lines for every PCB and PCV package, the two group files, waves.json gates for PCB-10 and PCB-11, and inflight-files.json holders for appMenu.ts, pageDialogs.ts, ipc.ts, preload/index.ts, htmlPage.ts, htmlPages.ts, Stage.tsx. Counts in the handoff note check out (161 packages: 123 fix, 34 test, 4 precursor).

## Round-1 blocking items

| # | Item | Status | Note |
|---|---|---|---|
| 1 | PCB-1 and PCB-8: the htmlPages path takes only HTML and PDF; files not listed | Fixed in part | PCB-10 now owns it and lists shared/htmlPage.ts, main/htmlPages.ts, main/links.ts, main/index.ts, BrowserStrip.tsx, with a QF-C1 wait. The corrected facts are true at bf76608f6 (htmlPage.ts:18, index.ts:195, links.ts:43, BrowserStrip.tsx:290). The new package has its own file-list gaps: new blocking item N1. |
| 2 | PCB-1 file list and BG-DL wait | Fixed | appMenu.ts and webGuard.test.ts in files; BG-DL in waitsFor; profile popup moved out. (waves.json shows PCB-1 gated on BG-DL.) |
| 3 | PCB-1 too large | Fixed | Split into PCB-1 (6 build items) and PCB-10; PCB-10 waits PCB-1 and PCB-3. |
| 4 | PCB-8 and PCV-2 each build `tabWidths` | Fixed in text, new problem | One owner (PCV-2), PCB-8 waits PCV-2, no second function. The overflow rewrite in PCV-2 is under-specified for the existing e2e and strip code: new blocking item N2. |
| 5 | Site-info chip and Dangerous state had three owners | Fixed | Only PCV-8 builds 078, 079, 083 and the 074 Dangerous state. PCB-4 keeps the file icon. PCV-5 plan.json rows are 070 and 081, files no longer list SiteInfo.tsx or siteInfo.ts. PCV-8 waits PCV-5, PCB-6, PCB-4. |
| 6 | Share built twice, shareMenu.ts unlisted | Fixed | PCB-2 lists and owns main/shareMenu.ts (absent at bf76608f6, confirmed); PCV-5 waits PCB-2 and only adds the ipc.ts and preload hook. |
| 7 | PCB-T3a metric test contradicted PCV-T4a | Fixed | Pins 34 px bar and button only, no CSS build, `files` empty, 46 px left to PCV-T4a. |
| 8 | chrome-behavior-100 not-applicable reason not allowed | Fixed (main-session call 4 applied) | Built as PCB-11 under B1 to B7. Conditions match DECISIONS "Parity fix plan after revision 1" item 4 point by point. The facts hold at bf76608f6: login handler pageDialogs.ts:119-134 with `botAuth.set` at line 124, `isBotSession` web.ts:46, `HANDED_NO_FILL`/`isGuestHanded` in handedGuests.ts:9, `sealer` in seal.ts, `chromeOwner` preload at index.ts:162. Not-applicable entry removed from plan.json. Test-seam notes in non-blocking items. |
| 9 | PCB-T1 BG-DL wait and test file | Fixed | BG-DL in waitsFor, main/webGuard.test.ts in files. |
| 10 | PCB-7 file list and PiP mechanism | Fixed | PiP through `executeJavaScript` and `insertCSS` from webparts/pip.ts (webGuard.ts:16-17 does strip preloads, confirmed), settingsKeys files, viewSource.ts, pip.test.ts listed. See the view-source note below. |

## New blocking items

N1. PCB-10: the file list is missing what its own sub-items change, and one existing test breaks.
- Problem:
  - Sub-items 2, 4, 5 and 6 add web meanings (Cmd+O, Cmd+Shift+M, Cmd+Shift+I, Cmd+Shift+?). The renderer handlers for those meanings live where `webMeaning` is consumed: Stage.tsx:280 and WebTab.tsx:448 (after PRC-2, webtab/keys.ts). PCB-1 lists Stage.tsx and webtab/keys.ts for the same job; PCB-10 lists neither. The tool therefore cannot gate PCB-10 against other holders of those files, and the sub-items cannot be built from the listed files.
  - Sub-item 5 (email the page) needs a main-side call to open a `mailto:`. Nothing listed does it: `desktop:openExternal` goes through `openExternalSafe` (ipc.ts:368), and ipc.ts and preload/index.ts are not in PCB-10's files. Name the mechanism (a webparts/keys.ts action or an ipc line) and list the file.
  - Sub-item 3 (row 118) says dropping a file on page content opens it in a tab. The evidence for 118 is "drops on page content do nothing". That needs a main-side drop handler. It was `D/main/web.ts (page drop)` in PCB-8's list; the move to PCB-10 dropped it and PCB-10 does not list web.ts or webparts/*.
  - `test/links.test.ts:74-76` asserts `osHtmlFile('/a/b.txt')` is null. Sub-item 1 makes `osHtmlFile` accept text, so this existing test fails and it is not in the plan. Worse, `osHtmlFile` also gates `app.on('open-file')` (index.ts:250): widening it makes Tabs claim every text or image file the OS hands it. The package needs a separate predicate for the picker and drops, and keeps `osHtmlFile` for open-file.
  - `D/main/htmlScope.test.ts` is listed; the real file is `D/test/htmlScope.test.ts` (htmlScope.test.ts:8). Also, `typeOf` (shared/htmlPage.ts:27-30) already maps txt, md, png, jpg and the rest, so the work is the entry gates (`isDropPageName`, htmlPages.ts:42 error text, picker filter), not a new scheme; say so, so the agent does not rewrite the scoped server.
- Fix: add Stage.tsx, components/webtab/keys.ts, main/webparts/keys.ts (or the file that does the mailto and the page drop), main/ipc.ts and preload/index.ts only if a channel is added, test/links.test.ts and the corrected htmlScope path to PCB-10 `files`; split `osHtmlFile` from the new predicate; re-run waves.

N2. PCV-2: replacing the strip's horizontal scroll breaks existing code and three e2e specs, but the plan lists "the floor line only" of one.
- Problem: PCV-2 deletes the scroll model (toprail.css:36-59) and builds the 6 px overlap stack (chrome-behavior-041, right per chrome-behavior.spec.md:69). At bf76608f6 the scroll model is also used by:
  - BrowserStrip.tsx:164 and :178 (`data-cut-l`, `data-cut-r` markers), :193 (ResizeObserver on `.bs-scroll`), :213 `wheelX`, :341 the `.bs-scroll` element, :346 `.bs-bot-list onWheel`; stripHit.ts:17 (`closest('.bs-scroll, .bs-bot-list')`).
  - e2e/pr/feat-chrome-tabs.spec.ts:38-60: the whole test is "tabs scroll sideways and every tab stays reachable"; it asserts `scrollWidth > clientWidth`, wheel scroll, `scrollLeft`, and the active tab "scrolled fully into view". Only line 49 (the 127.5 floor) is in PCV-2's scope.
  - e2e/pr/desktop-reliable-title-bar-9f83.spec.ts:64-80 asserts the strip overflows and sets `scrollLeft`.
  - e2e/pr/feat-browser-tabs.spec.ts:71 branches on `.bs-scroll` overflow.
- None of the last two specs is in PCV-2 or any other package. After PCV-2 merges, three e2e specs are red and the strip keeps dead scroll code. The Bot's own list `.bs-bot-list` (separate row, `min-width:140px`) is not mentioned: does it scroll or stack?
- Fix: PCV-2 lists and rewrites the three specs (the first becomes "tabs stack with a 6 px overlap, none is cut off, every tab can be activated by click and keyboard"), deletes `wheelX`, the `data-cut` markers and the scroller CSS, and states what `.bs-bot-list` does. State the overflow limit (what happens when count x 6 px exceeds the strip) so a tab is never unreachable; the plan can say "tab search and Cmd+1..9 still reach it". Size: with this the package is larger than M; keep it one package only if the specs are in and the Bot list stays as is; otherwise split the Bot list and the specs into PCV-2b.

N3. PCB-10 and PCV-5 build the same profile popup, and nothing orders them.
- Problem: PCB-10 sub-item 4 creates `C/ProfileSwitcher.tsx` ("the profile switcher popup", fed by PCB-3). PCV-5 sub-item 070 builds a 28 px profile chip whose click opens "a menu of the web profiles (New tab in <profile>, Open private window, Manage profiles)". Chrome's Cmd+Shift+M opens exactly that menu from the avatar chip. PCB-10 (wave 9) runs before PCV-5 (wave 10) and does not wait for it, so two components render one list.
- Fix: PCB-10 builds only the chord and the action "open the toolbar profile chip's menu"; ProfileSwitcher.tsx is dropped from PCB-10 (or PCV-5 imports it). PCB-10 waits for PCV-5; PCB-1 stays the chord table owner. The plan.json `files` and the section both change.

## Non-blocking items

- PCB-11 test seam: no main test at bf76608f6 imports electron (no `main/*.test.ts` has `from 'electron'`), and pageDialogs.ts imports it. `authPrompt.test.ts` ("a Bot session gets no fill", "a handed tab is refused again at fill time", "proxy and different realm not filled", "the ipc handlers refuse a non-app sender") therefore needs a named pure function in authStoreLogic.ts (inputs: isBot, handed, isProxy, realm, store) and a sender-check function the ipc line calls. Name them in the section. The Settings rows (B6) point to "the e2e spec of PCB-T4a"; PCB-T4a has no such spec and rows 101/102 only. Add a Settings e2e line to PCB-11 or a pure `savedRows()` function. The "settings export, snapshot and sync builders" test must say which builders; "snapshot" is a server core file name (CLAUDE.md line 17), so the test must be read-only there.
- PCB-10 sub-item 1: "Other types go to Downloads' Open with" must not mean `shell.openPath` on a dropped .app, .command or script. Say "reveal in Finder only, or ignore". `dropFiles.test.ts` should pin that no executable type maps to open.
- PCB-7 view-source: the viewer must attach through the existing file-mode path (WebTab.tsx:125, htmlPages) because `guardWebAttach` refuses any src that is not `isWebNav` (webGuard.ts:15). viewSource.ts should say it writes a page and opens it through `htmlPage.open`; otherwise a new scheme or a `view-source:` address needs shared/webUrl.ts and index.ts scheme registration, which are not listed.
- PCB-1: the home action is "one function shared with WebToolbar.tsx:131", but WebToolbar.tsx is not in `files`. List it or say the function is exported from lib/webTab.ts and WebToolbar is not changed.
- plan.json PCB-1 `files` drop WebTab.tsx, web.ts (they became webtab/keys.ts and webparts/keys.ts after PRC-2 and PRC-3); the section "Files" line still lists WebTab.tsx and web.ts. Make the section match plan.json. Same for PCB-2 (web.ts) and PCB-8 (web.ts).
- Stale text: chrome-behavior.md:563 still says appChords.ts:9 for the find chords (:8 is right); PCV-T5a's header still lists rows 078 and 083 "asserts PCV-5" (plan.json already moves them to PCV-T5b, waiting PCV-8); PCB-8 "Files" still lists toprail.css, browserstrip.css and stripMotion.ts although it builds nothing there now; PCB-5, PCB-4, PCB-6 `waitsFor` text lines list old gates (plan.json authoritative).
- PCV-2 test files (frame.test.ts, tabWidths.test.ts, stripHit.test.ts) are not in plan.json `files`; frame.test.ts is held by NM-S1 and NM-D1 (frame.ts is listed, so the gate holds). Harmless.
- PCV-2 does not say what happens past the stack limit; see N2.
- PCB-T3b waits only PCB-8 but tests `tabLive.ts` crash and spinner states (row 047) and `holdWidths` (row 042) that PCV-3 changes (crashPhase, watchRect). Files are empty so the tool will not order it. Add PCV-3 to its waitsFor.
- Duplicate assertions remain (PCB-T3a and PCV-T1a/T2a on tab and strip numbers; PCB-T4b -090 and PCV-T7 101/102; PCB-T4b -084/085 and PCV-6/PCV-T7). Not harmful.
- chrome-behavior-024 (Cmd+Shift+F, Always Show Toolbar chord): now built in PCB-2 sub-item 1 (menu accelerator in appChords.ts), so the row's chord is covered; its NO_PACKAGE_BY_DESIGN status should be dropped from any list that still says so.
- Sizes: PCV-2 (7 rows, new function, CSS overhaul, frame helper, two e2e specs) is the heaviest M in these groups; PCB-7 and PCV-3 as in round 1.

## Checks that passed

- Coverage of rows whose owner changed: 041 to PCV-2 (builds overlap and the e2e floor), 118 to PCB-10 (HTML/PDF-only evidence at BrowserStrip.tsx:289-290 is what PCB-10 extends; page-content drop is the gap in N1), 015 and 022 to PCB-10, 049 to PBS-1, 074 split between PCB-4 (file icon) and PCV-8 (Dangerous), 078, 079, 083 to PCV-8, 100 to PCB-11. No behaviour is dropped from the plan; N1 and N3 are ownership and file-list defects, not missing rows.
- Waits: PCB-8 waits PCV-2, PCB-10, PBS-1; PCV-T2a waits PCB-8; PCV-5 waits PCB-2 and PCB-3; PCV-8 waits PCV-5, PCB-6, PCB-4; PCB-11 waits PCB-5 and is auto-gated on QF-H (ipc.ts), QF-C1, NM-D1, NM-S1 (waves.json). PCB-10's gates (QF-C1, BG-DL, NM-J2, NM-D1, KB-1, NM-S1) are correct for its listed files.
- Main-session calls 4 (PCB-11) applied exactly; calls 5 to 9 do not touch these groups. Owner rules: no Cmd+B change, no core-file feature code (PCB-11 touches ipc.ts and preload as one registration line plus one channel; botLoginCopy.ts and chromeOwner.ts stay unedited), no new not-applicable reason outside the DECISIONS list.
- Fix tests fail on the parent: PCB-10 (new `dropFiles.test.ts`; page kinds for png/txt), PCB-11 (new store files), PCV-2 (`tabWidths`, `tabLeadX` absent at bf76608f6: grep finds nothing), PCV-8 (Dangerous mapping), PCB-2 (`shareMenu.ts` absent).
