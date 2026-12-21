# Parity plan review cb-cv 1
Verdict: changes.

Scope: packages PCB-1 to PCB-9, PCB-T1 to PCB-T4b, PCV-1 to PCV-8, PCV-T1a to PCV-T7, plus the chrome-behavior and chrome-visual notApplicable and alreadyFixed keys. Read at bf76608f6 from git objects only. Not run: tests, servers, waves.mjs.

## Blocking items

1. PCB-1 (and PCB-8 sub-item 7): the claim that the existing htmlPages path opens "HTML, PDF, images and text" is false, and the files to change are not listed.
   - Problem: Cmd+O in a web tab (PCB-1 sub-item 7) and dropping any file on the strip (PCB-8 sub-item 7) are specified as "through the existing htmlPages path (HTML, PDF, images, text)". At bf76608f6 that path takes only HTML and PDF.
   - Evidence:
     - shared/htmlPage.ts:18: `isDropPageName = isHtmlFileName || /\.pdf$/i`.
     - main/index.ts:195: the picker filter is `['html','htm']`.
     - main/links.ts:43: `osHtmlFile` accepts only `.html?`.
     - BrowserStrip.tsx:289-293: `dropFile` filters with `isDropPageName`.
   - The build needs shared/htmlPage.ts, main/htmlPages.ts, main/links.ts and main/index.ts. None of these is in the plan.json `files` of PCB-1 or PCB-8. QF-C1 is in flight on shared/htmlPage.ts, main/htmlPages.ts and main/index.ts, so the wave tool does not gate these two packages on it for this change. PCB-1 would hit rule 8 (stop and re-run waves) the moment it starts.
   - Fix: add those four files to PCB-1 and to PCB-8, or move the "open any file type" work into one package, named for it, that owns them, with a wait on QF-C1. Replace "existing path" with "extend the path to images and text".

2. PCB-1: the file list is missing files its own sub-items need, and there is no wait for BG-DL.
   - Problem:
     - Sub-item 4 gives View > Stop an accelerator in appMenu.ts, and appMenu.ts is not in PCB-1's `files`.
     - Sub-item 11 (Cmd+Shift+M "profile switcher popup") needs a popup component. No component file is listed, and PCB-3 is where the profile list is built.
     - The section lists `main/webGuard.test.ts` ("a page forwards each new chord only for the owner's tab"), but plan.json does not.
     - plan.json waitsFor (`NM-J2, NM-I2, PRC-2, PRC-3`) drops BG-DL, which the section keeps ("BG-DL owns the red webGuard shortcut test, which PCB-1 extends").
   - Evidence:
     - BG-DL is in flight (qa/fix-BG-DL.md row 307 says it fixes the stale webGuard.test.ts:112 test). Its inflight-files.json list has 12 files and none is webGuard.test.ts, webGuard.ts or appChords.ts. So the file-based auto-gate cannot gate PCB-1 on BG-DL.
     - webGuard.test.ts:107-114 is the red test (the Ctrl+Mod chord).
   - Fix: add appMenu.ts, the profile-switcher component and webGuard.test.ts to PCB-1 `files`. Add an explicit logical wait on BG-DL to PCB-1 (and PCB-T1, see item 9). The reason is that BG-DL has not yet touched the file that the wave tool uses to gate it.

3. PCB-1: too large for one agent in one round.
   - Problem: the section has 13 sub-items, 11 of them BUILD, across 8 rows. PLAN.md's own split rule is "more than about 8 items".
   - The items are: new-window chords, Cmd+Opt+1-9, Cmd+. stop, Home, search box, Open File with new file types, Save, system print, profile switcher UI, email page, Help accelerator. They cut across main, renderer, a new popup, and the htmlPages work from item 1.
   - Fix: split into PCB-1a (chord table and web meanings: window, private window, jump, stop, home, searchbox, save, printsys) and PCB-1b (open-file types, profile switcher, email page, Help accelerator). PCB-1b waits for PCB-3 for the profile list.

4. PCB-8 versus PCV-2: two packages design tab widths and overflow differently, with no link between them.
   - Problem:
     - PCB-8 sub-item 1 builds `tabWidths(count, strip)` in `browserTabs.ts`. Tabs shrink to the minimum, then stack with a 6 px overlap, and there is no horizontal scroll.
     - PCV-2 sub-items 006 and 014 build a different `tabWidths(available, count, activeIndex)` in a new `lib/tabWidths.ts`, in the same strip CSS (toprail.css, browserstrip.css) and BrowserStrip.tsx. It keeps scroll ("tabs shrink or scroll instead of using the 42 px").
     - PCB-8's waitsFor does not list PCV-2, and PCV-2's does not list PCB-8. Two functions with the same name would be built. The test for overlap in one would fail against the geometry of the other.
   - Evidence:
     - toprail.css:36-38 says "then the strip scrolls, as in Chrome".
     - chrome-behavior-041 (spec) says Chrome never scrolls the horizontal strip and stacks at 6 dip.
     - chrome-visual-014 (spec) gives the width distribution.
   - Fix: one package owns the width and overflow model (put 041 into PCV-2, or make PCB-8 build on PCV-2's `tabWidths` after it). Add the wait. Name one function and delete the other design.

5. PCB-4, PCV-5 and PCV-8: the site-info chip and Dangerous state have three owners in the section text, so the "fix test fails on the parent" rule breaks.
   - Problem: plan.json moves chrome-visual-078, 079, 083 and chrome-behavior-074 (Dangerous) to PCV-8. The section text was not edited to match.
   - PCV-5's section still has "Rows: 070, 079, 081, 078, 083". Its sub-items build 079, 078 and 083. It lists the `siteState({loadError:-201})` dangerous test and `.site-info` 24 px tests. It lists SiteInfo.tsx, siteInfo.ts and siteInfo.test.ts as files. plan.json PCV-5 rows are only 070 and 081, and its files omit SiteInfo.tsx and siteInfo.ts.
   - PCB-4 sub-item 3 and its `siteInfo.test.ts` bullet still build the red "Dangerous" chip state (`iconKind` is `danger`).
   - An agent reading the section builds the same state in PCB-4, PCV-5 and PCV-8. PCV-8's test then passes on its parent, which breaks rule F4.
   - Fix: edit the three sections so the Dangerous state, tune glyph, Not-secure chip and label slide appear only in PCV-8. Remove 078, 079 and 083 from PCV-5's header, sub-items, tests and files. Remove the red-state part of 074 from PCB-4. PCB-4 keeps only the file icon.

6. PCB-2 and PCV-5: Share is built twice, and PCB-2's file list lacks the file that does it.
   - Problem: PCB-2 sub-item 1 builds a File > Share submenu "from ShareMenu" (macOS share sheet). PCV-5 sub-item 081 builds the toolbar Share icon through a new `main/shareMenu.ts`. `main/shareMenu.ts` does not exist at bf76608f6 (ls-tree shows none).
   - PCB-2's `files` do not include it, and PCB-2 would have to create it or call something that is not there. PCV-5 would then create it again as "new".
   - Fix: PCB-2 owns `main/shareMenu.ts` and lists it. PCV-5 consumes it and drops "new". PCV-5 already waits for PCB-3, which waits for PCB-2 through appMenu.ts.

7. PCB-T3a: its metric test contradicts PCV-T4a and the Chrome rows.
   - Problem: PCB-T3a says "the current showHomeButton toolbar is 46 px (addressbar.css:43-45), so the test records the decided number and the package changes the CSS to it if it differs", and pins "34 px toolbar field". That reads as shrinking the 46 px toolbar to 34 px.
   - Evidence:
     - chrome-visual-059 and PCV-T4a require the toolbar to be 46 tall (34 content + 6 + 6).
     - chrome-behavior-078 ("button height 34") was marked as a "46px toolbar vs 34" conflict because the audit conflated the two.
     - chrome-behavior-073 is the location bar at 34 px, which is already addressbar.css:2.
   - Fix: PCB-T3a pins the 34 px location bar and 34 px button height, and leaves the 46 px toolbar. State in the section that PCV-T4a owns the 46 px height. Do not build a CSS change.

8. notApplicable chrome-behavior-100 (saving HTTP-auth credentials): the reason is not one of the five DECISIONS allows.
   - Problem: the row says credentials "can be saved by password manager". The plan calls it "a separate, security-sensitive feature" with "no password manager or saved-credential store". Under "Build every row" the only acceptable reasons are 1 to 5.
   - Reason 2 (no API) does not apply, because Electron has `safeStorage`. Reason 5 needs a spike first, and the plan names no spike.
   - Fix: either build a Keychain-backed (safeStorage) "Save password" choice on the Sign in sheet, off by default, in PCB-5, or have the main session record the call as an explicit judgement against DECISIONS. Do not leave it as a designer call.

9. PCB-T1: no wait for BG-DL, and the test file is not in its `files`.
   - Problem: the section says "waits for BG-DL, then confirms it is green". plan.json waitsFor is only PCB-1, PCB-2 and PCB-3. `files` lists webGuard.ts but not the test `main/webGuard.test.ts` (-018 is about that test). The auto-gate cannot see BG-DL's edit (inflight-files.json for BG-DL has no webGuard file).
   - Fix: list main/webGuard.test.ts and add BG-DL to waitsFor. This is the same cause as item 2.

10. PCB-7: the file list misses what its sub-items touch, and sub-item 3's mechanism conflicts with webGuard.
    - Problem:
      - Sub-item 3 adds a picture-in-picture hover button "injected through the guest preload". webGuard.ts:16-17 deletes `preload` and `preloadURL` from every guest's webPreferences, so there is no guest preload. No file for the injection is listed.
      - Sub-item 3's auto-PiP switch and sub-item 2's reveal, with the PCB-2 "Always Show Toolbar" setting, need rows in settings-registry.ts. It is not in PCB-7's `files` (and not in PCB-2's).
      - The view-source "new read-only tab (text, line numbers)" needs a tab kind or viewer component. None is listed.
    - Fix: name the injection mechanism (for example `executeJavaScript` or `insertCSS` from `webparts/`, which stays inside the guard) and list its file. Add settings-registry.ts to PCB-7 and PCB-2. Add the view-source viewer file.

## Non-blocking items

- alreadyFixed chrome-behavior-018: the cited `shared/appChords.ts:9` is the `layout:` row. The find chords (find, findnext, findprev, findsel) are on line 8. WebTab.tsx:272, 417-423 and appMenu.ts:134-136 are correct and the behaviour is there. Fix the line number.
- All other alreadyFixed claims in the two groups were opened at bf76608f6 and the cited behaviour is present: chrome-behavior-001, 009, 012, 013, 014, 016, 057, 061, 107, 108, 109, 112 and chrome-visual-042, 098. The notes that the rest is built elsewhere match the packages (012 Cmd+. to PCB-1, 013 chord and menu to PCB-1, 107 Aw Snap to PCB-6).
- PCB-8 section: sub-items 3 and 4 (Chrome-order tab menu, Reading List) and the `tabMenuItems` test bullet are still written as BUILD. The header says PBS-1 owns them (and plan.json already does). Delete the stale bullets.
- PCV-T2a: its note says "Paste and go in the new-tab right-click menu is built here". PCB-8 sub-item 5 (chrome-behavior-051) builds the same menu entry, and PCV-T2a does not wait for PCB-8. Add PCB-8 to its waitsFor and drop the build.
- Duplicate tests on the same CSS and behaviour:
  - PCB-T3a (232 px tab, 35 px strip) and PCV-T1a/T2a;
  - PCB-T4b -090 (downloads bubble) and PCV-T7 101/102;
  - PCB-T4b -084/085 (find bar) and PCV-6/PCV-T7.
  - Not harmful, but each is another agent writing the same assertion. Keep one owner per assertion.
- chrome-behavior-024 (Cmd+Shift+F toggles Always Show Toolbar in Full Screen) is NO_PACKAGE_BY_DESIGN, yet PCB-2 builds the menu checkbox it toggles. Adding the chord in appChords.ts is one line. Consider adding it to PCB-2, so the chord and the item match.
- Size notes, not blocking: PCB-7 (6 BUILD items, 12 files, state machines for fullscreen reveal and hold-Esc) and PCB-8 (cross-window drag and re-attach through a main-side registry) are heavier than M. PCV-3 (L) mixes in-strip drag tile, width animations, detach point, crash animation and a PiP spike. Each is within one round only if the spike items are allowed to end as a reported reason 2.
- PCB-4 and PCB-6 sections still carry waits on each other (PCB-4 on PCB-6 "the certificate state") that plan.json removed. Harmless, but strip the text so an agent does not wait.
- chrome-visual-040 and the other DECLINED rows: DECLINED in the table, so nothing to cover.
- notApplicable calls checked against DECISIONS and not blocking:
  - chrome-behavior-001 Isolated Window, -016 print preview (reason 2, the system panel is the workaround), -029, -034, -057 Cast, -075, -114, -035;
  - chrome-visual-003 (sidebar edge), -033 (reason 2 named), -042 live tear-off (reason 2 named), -066, -069, -070, -079, -081;
  - chrome-behavior-015 file: pages (reason 5: the trust model; the safe picker is built).
- Coverage of every PARTIAL, MISSING and DONE_RED row in the two groups was compared sub-item by sub-item with the package text. Apart from items 1, 5, 7 and 8, no missing behaviour is without a package or an NA call. The discarded-tab ring (chrome-visual-032) already exists (browserstrip.css:140-142). chrome-behavior-092 (dangerous-download warning) and -010 (vertical tabs) are NO_PACKAGE_BY_DESIGN and left as is.
