# Fix design: chrome-visual (how the built-in browser looks next to Chrome)

Designer: chrome-visual area. Read at build commit bf76608f6 (git objects only). Inputs: merged-rows-3.json (118 chrome-visual rows), chrome/chrome-visual.gaps.md, .verified.md, .spec.md, the three check reports, DECISIONS.md, inflight-files.json, PACKAGES-R1.md, PARITY-BACKLOG-2.md, native-mac/NATIVE-MAC.md.

Rules applied (DECISIONS.md): Chrome's numbers win for layout, metrics and behaviour; colours stay Tabs's own (rows 007, 040, 109, 110, 111, 114 are DECLINED and are not in this design). Sizes, radii, spacing and motion follow chrome-visual.spec.md. No literal duration above 120 ms in CSS (the design-tokens test "literal durations are <=120ms" is red and owned by BG-DD), so every Chrome duration and curve becomes a token in motion.css (package PCV-1) and the other packages use the tokens.

Counts. In scope: 29 PARTIAL, 3 MISSING, 81 DONE_UNTESTED, 0 DONE_RED, 0 NEEDS_REAL_ACCOUNT (so ownerQA is empty). T3 change items for this area: none. Seven fix packages (PCV-1 to PCV-7) and seven test packages (PCV-T1 to PCV-T7). BG-DL owns the webGuard shortcut tests; none of them is a chrome-visual row.

## Waits that apply to almost every package

- NM-S1 (in flight, CSS value sweep; touches toprail.css, browserstrip.css, addressbar.css, stage.css, downloads.css, bookmarksbar.css, styles.css, primitives.css, openbot.css, Stage.tsx, frame.ts, frame.test.ts, design-tokens.test.ts, Favicon.tsx, BookmarksHost.tsx, lib/downloads.ts). Its codemod re-runs after any merge; PCV packages must merge after it.
- LG-TABS (in flight, glass tab strip; liquid-tabs.css, design-tokens.test.ts). It changes the strip CSS, so every strip package waits.
- BG-DD (in flight, owns the red "literal durations" test; touches AddressBar.tsx, BookmarkStar.tsx, BookmarksBar.tsx, GroupBubble.tsx, addressbar.css, bookmarksbar.css, stage.css, motion.css, styles.css, lib/toast.tsx, popover-motion.css, design-tokens.test.ts).
- QF-C1 (in flight; WebTab.tsx, WebToolbar.tsx, addressbar.css, main/web.ts, main/ipc.ts, main/index.ts, preload/index.ts).
- NM-D1 (in flight; main/frame.ts, frame.test.ts, popout.ts, popOut.test.ts, Stage.tsx, openbot.css, ipc.ts, preload).
- Not started, planned files overlap: NM-S2 (cursor, scrollbar, hover and press sweep; browserstrip.css, toprail.css), NM-B2 (motion, spinner, progress; motion.css, browserstrip.css, downloads.css), NM-E (Tooltip.tsx, .ui-tip, browser hover card in Stage.tsx and stage.css, TopRail.tsx), NM-G2 (TopRail.tsx, toprail.css, openbot.css), NM-J2 (browser area: browserstrip.css, toprail.css strip rules, addressbar.css, AddressSuggest.tsx, stage.css, WebTab.tsx).
- NM-K (last, raw buttons and title= migration over BrowserStrip.tsx, WebTab.tsx) is left out of every waitsFor on purpose. It is planned last and does not depend on PCV, so PCV before NM-K creates no cycle; making PCV wait for NM-K would push the whole area to the end of the chain. NM-K merges origin/build after PCV.
- PCB packages (the chrome-behavior designer's packages) also touch WebTab.tsx, WebToolbar.tsx and BrowserStrip.tsx. Their ids are not known when this file is written. The merger orders them; only PCV-5 has a hard link (PCB profiles menu, chrome-behavior-032).

Decision for the main session. NM-J2 says "close hit target 16 px with a hover disc". Chrome's close button hit target is 28x28 with a 16 px glyph (spec row 026), and DECISIONS says Chrome's metrics win in the browser area. PCV-2 builds 28 and 16. NM-J2's reviewer must not revert it; the main session should correct the NM-J2 line before NM-J2 starts.

---

### PCV-1: Chrome motion tokens and the CSS timing sweep

Kind: fix. Size: M.
Rows: chrome-visual-115, 117, 035, 031, 053, 116, 075 (the hover and focus timing part). Row 118 is split: its CSS-timing part is here, hover card timing is PCV-4, status bubble timing is PCV-7. Drift keys: none.

Confirmed at bf76608f6: motion.css has one curve (--ease-out cubic-bezier(.23,1,.32,1)); no Chrome curves. toprail.css:45 hover pill is a ::before with no transition. browserstrip.css:79 tab background transition is 240 ms (--dur-reveal); :118 group collapse 200 ms ease-out; :99 favicon grow 250 ms ease-out (Chrome: EASE_IN). addressbar.css:2 address hover 140 ms (--dur-hover; Chrome 200); :46 and :51 literal 300 ms; :111 literal 600 ms (Chrome numbers, but literals over 120 ms trip the red test); :115 literal 250 ms. No title relayout animation (Chrome 100 ms).

Sub-items (all build):
1. Tokens in motion.css: --ease-chrome-out cubic-bezier(0,0,.58,1), --ease-chrome-in cubic-bezier(.42,0,1,1), --ease-chrome-in-out cubic-bezier(.42,0,.58,1), --ease-chrome-fast-out-slow-in cubic-bezier(.4,0,.2,1), --ease-chrome-fast-out-slow-in-3 cubic-bezier(0,0,0,1); durations --dur-chrome-tab 200ms (open, close, reorder, collapse), --dur-chrome-hover 200ms, --dur-chrome-title 100ms, --dur-chrome-favicon 250ms, --dur-chrome-icon 300ms (reload swap), --dur-chrome-chip 600ms, --dur-chrome-label 150ms, --dur-chrome-popup 82ms. The reduced-motion block collapses them like the existing tokens.
2. Tab hover pill fades in 200 ms ease-out and out 200 ms ease-in (opacity on the ::before; background on split-group tabs), replacing the 240 ms background transition (row 035, 115).
3. Favicon grow uses the 250 ms token with EASE_IN (row 031). Group collapse 200 ms (row 053). Title relayout 100 ms on the body padding when the close button appears (row 115).
4. addressbar.css: address hover and focus 200 ms; the literal 300, 600 and 250 ms become tokens; keyword curves become Chrome curves (rows 075, 116, 117).
5. stripMotion.ts reads the new tokens (playFlip, collapseGhost) instead of --dur-snap, so PCV-3 only changes behaviour (row 115).

Files:
- packages/desktop/src/renderer/src/motion.css
- packages/desktop/src/renderer/src/components/browserstrip.css
- packages/desktop/src/renderer/src/components/toprail.css
- packages/desktop/src/renderer/src/components/addressbar.css
- packages/desktop/src/renderer/src/lib/stripMotion.ts
- packages/desktop/src/test/chromeMotion.test.ts (new)
- docs/ui/REFERENCE.md (regenerated with pnpm ui:ref)

Tests (each fails on bf76608f6):
- chromeMotion.test.ts: motion.css defines the five curves with the exact beziers and the eight durations; the reduced-motion block lists them (all absent at base).
- toprail.css `.bs-tab:not(.on)::before` carries `transition: opacity var(--dur-chrome-hover) var(--ease-chrome-out)` and the hover-out rule uses --ease-chrome-in (no transition at base).
- addressbar.css `.ab` transition uses --dur-chrome-hover (140 ms at base); no declaration in addressbar.css, browserstrip.css or toprail.css has a literal duration above 120 ms (300, 600, 250 at base).
- browserstrip.css favicon grow uses --dur-chrome-favicon and --ease-chrome-in (ease-out at base).

Blocking review items: no colour changed; no literal duration above 120 ms (the red test must not get worse and must lose these lines); reduced motion still collapses every new token; docs/ui/REFERENCE.md regenerated; token names reconciled with NM-B2 if it merged first; keyword curves left in the three files only where a row says so.

waitsFor: NM-S1, LG-TABS, BG-DD, QF-C1, NM-B2, NM-S2, NM-J2.

---

### PCV-2: Tab strip geometry: widths, close target, trailing drag area, separators

Kind: fix. Size: L (revision 2 non-blocking item: it deletes the scroll model and rewrites three e2e specs, so it is above M; it stays one package, because `.bs-list` and `.bs-bot-list` share the strip code).
Rows: chrome-visual-003 (build sub-item), 006, 014, 020, 026, 051, and chrome-behavior-041 (revision 1, review cb-cv item 4: this package is the ONE owner of tab width and overflow; PCB-8 no longer builds `tabWidths`). Drift keys: none.

Confirmed at bf76608f6: toprail.css:23-26 first tab flush with the Stage panel edge plus --tr-clear; no reserved trailing area (only stripHit.ts clipping); toprail.css:44,47 plain flex (no floor, no left-to-right spare pixels); toprail.css:72-74 separator hides only for on, hover, last, before on, before group (nothing for data-sel, 150 ms binary fade); toprail.css:62 close 24x24, BrowserStrip.tsx glyph 10; toprail.css:78 joined rule keyed on `:is(.bs-list, .bs-bot-list) > .bs-tab.on`, but grouped tabs sit in `.bs-ug` (BrowserStrip.tsx:312), so a grouped active tab is a plain pill.

Sub-items:
- 003a build: when the traffic lights sit above the strip (sidebar hidden, or Full layout), the first tab's visible body starts at x=94 on macOS 15 and earlier, x=86 on macOS 26 (strip region at 82 or 74 plus 12). Done through one exported helper in frame.ts and the existing --lead-end clearance.
- 003b not applicable (see list): fixed first-tab x while the sidebar is open.
- 006 build: keep at least 42 px of empty, draggable frame after the new-tab button; tabs shrink, then stack (see 014 and 041), instead of using it.
- 014 and chrome-behavior-041 build (one function, one design): a pure `tabWidths(available, count, activeIndex)` in lib/tabWidths.ts (floored widths, cap 232, active holds 56, others down to 32, spare pixels given one each left to right) applied as a CSS variable per tab by the strip's ResizeObserver; flex stays as the fallback for split groups. Below the minimum, as Chrome on Mac does (chrome-behavior-041), tabs stack with a 6 px overlap and the strip never scrolls horizontally; the CSS that scrolls the strip today (toprail.css:36-59, whose comment says "then the strip scrolls, as in Chrome") is replaced, and the e2e floor in e2e/pr/feat-chrome-tabs.spec.ts:38 (127.5 px against a CSS minimum of 32 px) is corrected to the real minimum. `tabWidths` also returns the per-tab overlap offset; there is no second `tabWidths` in browserTabs.ts.
  Revision 2 (review cb-cv N2): replacing the scroll model touches more than the CSS, and all of it is in this package now.
  - Delete in BrowserStrip.tsx: the `data-cut-l`/`data-cut-r` effect on `list` (:164-173, :178) and its fade CSS; the `.bs-scroll` overflow-x rule and the scroller CSS (toprail.css:36-59); the `.bs-scroll` ResizeObserver line at :193 (the observer stays for `.bs-bot-list`). `.bs-scroll` stays as a plain non-scrolling flex box so stripHit.ts:17 `closest('.bs-scroll, .bs-bot-list')` and `hitInsets` still find a container (a tab inside it is never cut, so `data-off` is never set; stripHit.test.ts is updated, the trailing 42 px drag test unchanged).
  - The Bot tab list `.bs-bot-list` (separate row, `min-width:140px`, :346) is NOT part of chrome-behavior-041 (Chrome has no Bot row): it keeps its own sideways scroll, its `wheelX` handler (:213, :346) and its scrollIntoView on the active tab, unchanged. `wheelX` is not deleted; it is only no longer on `.bs-scroll`. So the Bot list stays as it is and the package stays one package.
  - Overflow limit: tab width never goes below the floor (32 px, active 56 px). Below that the step between tabs shrinks until the 6 px overlap floor; past `floor((available - width) / 6) + 1` tabs the extra tabs sit fully behind the last visible one (drawn, not clickable in the strip). No tab is ever unreachable: the active tab is drawn on top at 56 px; Cmd+1..9, Cmd+Alt+Left and Right (appChords.ts:56) and tab search (TabSearch.tsx, Cmd+Shift+A) reach any tab; closing tabs restores the width. `tabWidths` returns `{ width, left, hidden }` per tab and the test pins the limit.
  - The three e2e specs that assert the scroll model are rewritten here (all three are in the files): `e2e/pr/feat-chrome-tabs.spec.ts:38-60` (the whole test "tabs scroll sideways and every tab stays reachable" becomes "tabs stack with a 6 px overlap, none is cut off, and every tab can be activated by click and by keyboard"); `e2e/pr/desktop-reliable-title-bar-9f83.spec.ts:64-80` (it asserts `scrollWidth > clientWidth` and sets `scrollLeft`; it becomes "an overfull strip leaves the rest of the title bar draggable", asserting the no-drag holes and the 42 px trailing drag area with the stack instead of scrolling); `e2e/pr/feat-browser-tabs.spec.ts:71` (the `.bs-scroll` overflow branch for the drag test is removed: with stacking every chip is reachable, so the test always drags to the first chip).
- 020 build: separator also hidden beside multi-selected tabs (data-sel), before the first tab and between a group header and its first tab; opacity follows the neighbour hover value with the PCV-1 token (200 ms in, 200 ms out) instead of a binary 150 ms.
- 026 build: close hit target 28x28 (an ::after on .bs-x), 16 px glyph, circular highlight 16 px at 0.16 opacity, shown instantly; middle click already closes.
- 051 build: the joined active-tab rules also match `.bs-ug > .bs-tab.on`; the tab is outlined 2 px in the group colour, continuous with the underline.

Files:
- packages/desktop/src/renderer/src/components/toprail.css
- packages/desktop/src/renderer/src/components/browserstrip.css
- packages/desktop/src/renderer/src/components/BrowserStrip.tsx
- packages/desktop/src/renderer/src/lib/tabWidths.ts (new)
- packages/desktop/src/renderer/src/lib/stripHit.ts
- packages/desktop/src/main/frame.ts
- packages/desktop/src/renderer/src/openbot.css
- packages/desktop/src/test/frame.test.ts
- packages/desktop/src/test/tabWidths.test.ts (new)
- packages/desktop/src/test/stripHit.test.ts
- packages/desktop/e2e/pr/feat-chrome-tabs.spec.ts (revision 2: the whole scroll test is rewritten as a stacking test, not only the floor line)
- packages/desktop/e2e/pr/desktop-reliable-title-bar-9f83.spec.ts (revision 2, rewritten without scrollLeft)
- packages/desktop/e2e/pr/feat-browser-tabs.spec.ts (revision 2, the overflow branch removed)

Tests (each fails on bf76608f6):
- tabWidths.test.ts: 7 tabs in 1000 px give floored widths summing to the space with the spare pixels on the leftmost tabs; share below 56 gives the active tab 56 and the rest 32 or more; cap 232 (module missing at base); 60 tabs in 800 px stack with the 6 px overlap and the strip is not scrollable (chrome-behavior-041).
- frame.test.ts: `tabLeadX('24.6.0')` is 94 and `tabLeadX('25.0.0')` is 86 (absent at base).
- toprail.css: `.bs-x` has a 28 px hit box and the glyph is 16 (24 and 10 at base); a `.bs-ug > .bs-tab.on` rule with flares and height 35 exists (absent at base); the separator rule matches `[data-sel]` neighbours (absent).
- stripHit.test.ts: with 14 tabs the trailing 42 px of the strip is a drag region (not at base).
- e2e `packages/desktop/e2e/pr/chrome-tab-geometry.spec.ts` (one spec, own port, through heavy.sh): with 12 web tabs the computed widths equal tabWidths(), the close box is 28x28, a grouped active tab has height 35.

Blocking review items: colours untouched; pinned, split-group and Bot-owned tabs unchanged; the drag-region guard (stripHit) still passes; NM-J2's 16 px close line not followed (decision above); macOS 26 position checked by unit test only and flagged as a manual QA line; uiRatchet baselines unchanged.

waitsFor: NM-S1, LG-TABS, NM-D1, LG-RAIL, BG-DD, PCV-1, NM-S2, NM-G2, NM-J2.

---

### PCV-3: Tab open, close, reorder, drag, detach point and tab state indicators

PLAN.md note: the old wait on PCV-2 was file-only and is dropped; waves.mjs serialises them.

Kind: fix. Size: L.
Rows: chrome-visual-043, 044, 045, 042, 015, 032, 033 (PiP sub-item). Drift keys: none.

Confirmed at bf76608f6: motion.css:164-165 `@starting-style` fade plus 8 px rise, no width growth; stripMotion.ts:86 collapseGhost fades and scales (no width shrink); stripMotion.ts:25 playFlip 160 ms; native drag image (BrowserStrip.tsx:244-256); the 16 px step is used (BrowserStrip.tsx:247) but untested; detach happens on drop (BrowserStrip.tsx:256) and opens at saved bounds; closing mode watches the strip bounds only (BrowserStrip.tsx:340 onMouseLeave); crash shows a sad icon with no rise; no attention dot for a title change on a background or pinned tab.

Sub-items:
- 043 build: a new tab starts 18 px wide at its left neighbour's right edge and grows to its slot over --dur-chrome-tab while the others slide; also for foreground opens; the first tab of a window does not animate.
- 044 build: a closing tab shrinks its width to 0 over 200 ms while later tabs slide left, then unmounts; it is inert meanwhile (replaces the fade-and-scale ghost).
- 045 build: during a drag the native drag image is hidden for drops inside the strip and an in-strip tile follows the pointer horizontally; neighbours slide 200 ms; on drop the tile animates into its slot; an interrupted animation restarts from the current position.
- 042 build: keep the 10 px start and 16 px step (add the missing tests); show the detach state (strip dims, tile lifts) once the pointer is more than 15 px above or below; the new window opens at the drop point instead of the saved bounds.
- 042 not applicable: a live tear-off window that follows the pointer during the drag (see list).
- 015 build: closing mode keeps widths until the pointer leaves the strip plus 40 px below and 60 px trailing (a padded watch rect), not the bare strip bounds.
- 032 build: crashed tab: favicon drops out and the sad icon rises in over 1 s; a title change on a pinned or background tab shows the 3 px attention dot (accent colour) with the favicon cropped around it.
- 033 build, spike first: a picture-in-picture indicator (accent colour) through the guest page's enter and leave events; if the spike finds no safe path it is reported with reason 2.
- 033 not applicable: Bluetooth, USB, HID, serial indicators; and a recording dot that tracks live capture (see list).

Files:
- packages/desktop/src/renderer/src/components/BrowserStrip.tsx
- packages/desktop/src/renderer/src/lib/stripMotion.ts
- packages/desktop/src/renderer/src/lib/tabLive.ts
- packages/desktop/src/renderer/src/components/browserstrip.css
- packages/desktop/src/renderer/src/components/toprail.css
- packages/desktop/src/renderer/src/motion.css
- packages/desktop/src/main/popout.ts
- packages/desktop/src/test/stripMotion.test.ts
- packages/desktop/src/test/tabLive.test.ts
- packages/desktop/src/test/popOut.test.ts

Tests (each fails on bf76608f6 unless marked regression):
- stripMotion.test.ts: `growPlan()` starts at 18 px, lasts the 200 ms token, and returns null for the first tab; `shrinkPlan()` ends at width 0; `watchRect(strip)` is the strip plus 40 below and 60 trailing; `detachState(y, top, bottom)` flips at 15 px (regression for the 15 px magnet, new for the state). A 16 px step regression test (passes at base, kept so the step cannot drift).
- popOut.test.ts: `popOutBounds(dropX, dropY, size)` places the window at the drop point (saved bounds at base).
- tabLive.test.ts: `crashPhase(msSinceCrash)` runs 0 to 1 over 1000 ms; `titleAttention({pinned, active, prev, next})` is true only for a changed title on a pinned or background tab.
- e2e `chrome-tab-motion.spec.ts`: opening a tab produces a width animation of 200 ms (getAnimations), closing produces a width animation to 0, reduced motion produces none.

Blocking review items: reduced motion and keyboard-driven changes jump (keyDriven) as before; native cross-surface drops (BS_MIME, PAGE_MIME, HAND_MIME to a Bot or the chat) still work, with a hand-test line; no layout thrash on every pointer move (transforms only); pinned-first ordering kept; detach at the drop point checked against the display bounds.

waitsFor: PCV-1, PCV-2, NM-S1, LG-TABS, NM-D1 (popout.ts, popOut.test.ts), BG-DL (popOut.test.ts), QF-C1 (main/web.ts, preload), NM-B2, NM-S2, NM-J2.

---

### PCV-4: Tab hover card: shape, text, delay, fades

Kind: fix. Size: M.
Rows: chrome-visual-055, 056, 057, 058 (fade-out and preview cross-fade), 118 (hover-card timing). Drift keys: none.

Confirmed at bf76608f6: primitives.css:60-61 `.ui-tip-card` width 256, padding 8/12, preview radius var(--radius-sm); the card radius comes from `.ui-tip` (--radius-sm); offset 8 and centred under the tab (Tooltip.tsx:63 align center); CARD_GRACE 500 (Tooltip.tsx:18); only Escape and pointerdown hide it (Tooltip.tsx:53-54); fade-in 160 ms only, no fade-out, no preview cross-fade (primitives.css:64).

Sub-items (all build): radius 16; 6 px gap; left edges aligned to the tab (TOP_LEFT, aligned with the tab's left edge, not centred); padding 12 on all sides; 4 px between title and domain; title 13 px semibold, two lines; grace 300 ms; any key press, click or scroll hides it; fade in on first show and fade out on leave with the PCV-1 token; the preview image cross-fades when the card slides to the next tab (200 ms slide stays).

Files:
- packages/desktop/src/renderer/src/ui/Tooltip.tsx
- packages/desktop/src/renderer/src/ui/primitives.css
- packages/desktop/src/renderer/src/lib/hoverCard.ts
- packages/desktop/src/renderer/src/components/BrowserStrip.tsx
- packages/desktop/src/test/hoverCard.test.ts
- packages/desktop/e2e/pr/chrome-hover-card.spec.ts (new)

Tests (each fails on bf76608f6):
- hoverCard.test.ts: exported CARD_GRACE is 300 (500 at base); `cardAnchor(tabRect)` returns left-aligned x with a 6 px gap (centred, 8 at base); `showsImmediately(now, lastHide)` uses 300.
- primitives.css `.ui-tip-card`: radius 16, padding 12, `.ui-card-sub` margin-top 4, a fade-out keyframe present (radius sm, padding 8/12 at base).
- e2e: hover a tab for the delay; card left edge equals the tab's, top is tab bottom plus 6, radius 16; pressing a key removes it.

Blocking review items: NM-E's tooltip rewrite (delay 1000, no slide) applies to `.ui-tip` only; the `card` variant keeps Chrome's numbers (NM-E says the same, check the merged code); the card never opens while a menu is open (NM-E rule B-15); stays inside the window; colours untouched; reduced motion removes the fades.

waitsFor: NM-E, NM-S1, LG-TABS, BG-DD, NM-J2, PCV-1.

---

### PCV-5: Toolbar profile chip and page-action icons (Share)

PLAN.md split (items A and B): this package keeps the profile chip (chrome-visual-070) and the page actions and Share (081). The site-info chip states (078 tune glyph, 079 Not secure and the certificate-error Dangerous state, 083 label slide, and chrome-behavior-074's Dangerous state) moved to PCV-8, with SiteInfo.tsx and siteInfo.ts. The profile chip reads the profiles menu built in PCB-3, so this package waits for PCB-3 (this replaces the id in the old wait list that matched no package).

Revision 1 (review cb-cv items 5 and 6): the 079, 078 and 083 sub-items, their tests and the SiteInfo.tsx and siteInfo.ts files below are PCV-8's and are NOT built here (they stay in the text only as the 24 px `.site-info` measurement that PCV-8 owns). Share: `main/shareMenu.ts` is built by PCB-2 (File > Share); this package CONSUMES it for the toolbar icon (the ipc.ts registration line and the preload channel stay here) and does not create the file.

Kind: fix. Size: M.
Rows: chrome-visual-070, 081. (079, 078 and 083 are PCV-8's.) Row 060 is checked in test package PCV-T4 after this package. Drift keys: none.

Confirmed at bf76608f6: WebToolbar.tsx:141-149 has no avatar chip (More, then the Bot chip); the toolbar profile name badge exists on tabs only (.bs-prof); shared/siteInfo.ts has a "Not secure" label and `.insecure` colour only (no chip padding, no Dangerous state); addressbar.css:77 `.site-info` is 28 px (Chrome 24); `tune` glyph absent; the page-action row has the star, zoom and popup chips only; no share; the site-info label change is instant (no 150 ms).

Sub-items:
- 070 build: a 28 px circular profile chip at the toolbar's right end before More, showing the profile initial in the profile's own colour (the private profile gets its mask glyph); it opens a menu of the web profiles ("New tab in <profile>", "Open private window", "Manage profiles") built from the same list as the menu-bar Profiles menu that chrome-behavior-032 adds, so the two share one list module. DECISIONS 2026-12-20 item 5. Revision 2 (review cb-cv N3): this chip's menu is the ONLY profile popup; PCB-10 (Cmd+Shift+M) builds no popup of its own and waits for this package. To let the chord open it, this package exports `openProfileMenu()` and `onOpenProfileMenu(cb)` from a new tiny module `R/lib/profileMenu.ts` (the chip subscribes, PCB-10's key handler calls it); the chip opens the same menu from a click and from the call. Test: calling `openProfileMenu()` opens the chip's menu.
- 070 not applicable: a Google account avatar or sign-in (see list).
- 079: PCV-8 (Not secure chip and the certificate-error Dangerous state; Safe Browsing driven "Dangerous" is not applicable, see list). Not built here.
- 081 build: right-hand page actions at 20 px icons in a 24 px circular hit box, 8 px apart, the rightmost 12 px from the bar's edge; the star stays rightmost; a Share icon (macOS share sheet through Electron's ShareMenu; Copy link stays in the page menu); the zoom chip shows only when zoomed.
- 081 not applicable: install, translate, reader mode, cast icons (see list).
- 078 and 083: PCV-8 (tune glyph circle and the 150 ms label slide). Not built here.

Files:
- packages/desktop/src/renderer/src/components/WebToolbar.tsx
- packages/desktop/src/renderer/src/components/AddressBar.tsx
- packages/desktop/src/renderer/src/components/addressbar.css (the avatar and page-action rules only)
- packages/desktop/src/renderer/src/components/icons.tsx (`share`; the `tune` glyph is PCV-8's)
- packages/desktop/src/renderer/src/lib/profileMenu.ts (new, revision 2: `openProfileMenu()` for PCB-10's Cmd+Shift+M)
- packages/desktop/src/main/ipc.ts and packages/desktop/src/preload/index.ts (one registration line and one channel that call PCB-2's main/shareMenu.ts)
- packages/desktop/src/test/toolbarProfile.test.ts (new)

Tests (each fails on bf76608f6):
- toolbarProfile.test.ts: `profileChip(profiles, tabProfile)` returns the initial and tint for a named profile, the mask for private, and the menu rows; module missing at base.
- addressbar.css: `.wtb-avatar` 28 px circle; page-action icons 20 px with 24 px hit boxes and 8 px gaps (28 and no avatar rule at base).
- icons.tsx exports `share` (absent at base).
- e2e `chrome-toolbar.spec.ts`: toolbar order back, forward, reload, address bar, page actions, downloads, avatar, More, with the Bot chip last.

Blocking review items: ShareMenu is the macOS public API and is skipped, not stubbed, on other platforms; no new core-file feature code (the ipc.ts and preload edits are the one-line hook, in their own commit if needed); profile list module shared with the PCB profiles menu, no duplicate; colours untouched; the Bot chip and the take-back strip unchanged.

waitsFor: QF-C1, BG-DD, NM-D1, NM-S1, LG-TABS, QF-H (ipc.ts), NM-G2, NM-J2, NM-F1 (icon weight), PCV-1, PCB profiles menu (the package that owns chrome-behavior-032).

---

### PCV-8: Site-info chip: tune glyph, Not secure and Dangerous states, label slide

Split from PCV-5 (PLAN.md items A and B). Kind fix, size M. Rows chrome-visual-078, 079, 083 and chrome-behavior-074 (the Dangerous certificate-error state; moved from PCB-4).
Build: the site-info chip items of the old PCV-5 section below: the tune glyph in a 24 px circle (078), "Not secure" and the certificate-error "Dangerous" label states (079; Safe Browsing driven labels stay not applicable), and the 600 ms open and 150 ms label change (083). One owner for the chip: PCB-4 and PCB-5 only feed it data.
Files: R/components/SiteInfo.tsx, D/shared/siteInfo.ts, R/components/addressbar.css, R/components/AddressBar.tsx; tests in siteInfo.test.ts.
Tests: from the old PCV-5 list for these rows; a certificate error maps to Dangerous.
Blocking review: changing the Liquid Glass off look; a Chrome number replaced by a guess.
waitsFor: PCV-5, PCB-6 (certificate error pages), PCB-4.

### PCV-6: Find bar shape, separator, no-match tint, slide and infobar slide-open

Kind: fix. Size: M.
Rows: chrome-visual-096, 097, 098, 099, 103. Drift keys: none.

Confirmed at bf76608f6: stage.css:122 `.web-find` absolute at top 44, right 12, radius 999, border 1px, shadow-2; slide is a 6 px rise on open only (stage.css:125); no vertical separator and no no-match tint (WebTab.tsx:682-688); Previous and Next buttons and the n/m count exist; stage.css:118 `.infobar` min-height 56, appears with no motion; the right edge is the page's, not the address bar's.

Sub-items (all build): radius 8 rounded rectangle; fill = the popover surface token; the bubble shadow; a thin 1x16 vertical separator before Previous; the count turns red (token) when a query has no match; right edge aligned with the address bar's right edge (a --find-right variable from the toolbar's measured `.ab` box); slide down by its own height on open and back up on close (an exit animation, then unmount); keeps the dodge (5 px) rule; the infobar slides open over 200 ms (height 0 to 56), and several stack.

Files:
- packages/desktop/src/renderer/src/components/stage.css
- packages/desktop/src/renderer/src/components/WebTab.tsx
- packages/desktop/src/renderer/src/components/InfoBar.tsx
- packages/desktop/src/renderer/src/lib/findBar.ts (new: findState, findRight)
- packages/desktop/src/test/findDodge.test.ts
- packages/desktop/src/test/findBar.test.ts (new)

Tests (each fails on bf76608f6):
- findBar.test.ts: `findState(q, total)` is `none` for a query with 0 matches and `idle` for an empty query; `findRight(abRight, stageRight)` returns the inset; module missing at base.
- stage.css: `.web-find` radius 8 (999 at base); a `.web-find .sep` rule 1x16; a `web-find-out` keyframe exists; `.infobar` has an open animation using --dur-chrome-tab.
- findDodge.test.ts stays green (regression).
- e2e `chrome-find.spec.ts`: Cmd+F, bar right edge equals the address bar's right edge, slide animation lasts the bar height, no-match query turns the count red.

Blocking review items: BG-DD's stage.css edits merged first; reduced motion removes the slides; the find bar never covers the address bar; backdrop-filter count stays within the three-blur limit (DECISIONS glass item 4); colours untouched.

waitsFor: QF-C1, BG-DD, NM-S1, LG-TABS, NM-D1 (Stage.tsx), NM-J2, PCV-1.

---

### PCV-7: Link status bubble look, fades, dodge and web toast

Kind: fix. Size: S.
Rows: chrome-visual-105, 106, 107, 108, 118 (bubble timing). Drift keys: none.

Confirmed at bf76608f6: stage.css:310 `.web-bubble` radius 0 6px 0 0, padding 3px 8px, 1px border, hops right on pointer entry (not within 20 px); linkBubble.ts:4 SHOW_MS 80, HIDE_MS 250, EXPAND_MS 1600 but no fade (only a 120 ms max-width transition); stage.css:313 `.web-toast` is a 36 px pill, no icon or action; undo toasts go to the app toast (linkBubble.ts useWebToast).

Sub-items (all build): the bubble moves out of the way when the pointer is within 20 px; radius 4 on the outward corner only; 5 px horizontal padding; a 1 px shadow at alpha 0x1E instead of a border; fade in 120 ms and fade out 200 ms after the 80 and 250 ms delays; the toast is a 48 px pill with a 20 px icon, 12 px left margin, 16 px before an action button (36 px tall), so undo toasts stay in the web toast.

Files:
- packages/desktop/src/renderer/src/components/stage.css
- packages/desktop/src/renderer/src/lib/linkBubble.ts
- packages/desktop/src/renderer/src/components/WebTab.tsx
- packages/desktop/src/test/linkBubble.test.ts

Tests (each fails on bf76608f6):
- linkBubble.test.ts: exports FADE_IN_MS 120 and FADE_OUT_MS 200 (absent); `bubbleSide(rect, pointer)` returns `right` when the pointer is within 20 px (hops on entry at base); `toastModel({undo})` keeps the action in the web toast (falls back to the app toast at base).
- stage.css: `.web-bubble` radius 4 on one corner, padding 0 5px, no border; `.web-toast` min-height 48 (36 at base).

Blocking review items: bubble text elided in the middle or end; a toast with an action is keyboard reachable; reduced motion drops the fades; colours untouched.

waitsFor: QF-C1, BG-DD (lib/toast.tsx, stage.css), NM-S1, LG-TABS, NM-J2, PCV-1.

---

## Test packages

Common to every test package: they write CSS and logic tests that assert the value the row states (the Chrome number from chrome-visual.spec.md), parse the CSS files at the tip of build, and add one e2e spec per package that reads getComputedStyle in the real window (through heavy.sh, own PORT, own data root, BOATHOUSE_NO_FOCUS=1). A shared helper `packages/desktop/src/test/cssValues.ts` (new, owned by PCV-T1, reused by the rest) returns a rule's declarations by selector. Where a test shows the row is not complete, the package builds the missing part in the same package. Rows it already knows about are listed under "Suspected gaps to build". Every test package waits for NM-S1, LG-TABS, NM-J2 and BG-DD (design-tokens test and the CSS files), and for the fix packages named below, so it asserts the final values.

### PCV-T1b: Tests B: tab shape (flare radii, hover pill, narrow radius, separator)

Split from PCV-T1 (PLAN.md item B). Kind test, size M. Rows chrome-visual-016, 017, 018, 019, 036, 037: the tests named for those rows in the PCV-T1a section below; the suspected gaps flare radius 12 and separator radius 1 are built here. Files browserstrip.css, toprail.css. Reuses the cssValues helper that PCV-T1a creates. waitsFor PCV-T1a, PCV-2.

### PCV-T1a: Tests A: strip frame, heights, full-screen hit areas, hairline, body insets (owns the cssValues helper)

PLAN.md split (item B): this section keeps rows chrome-visual-001, 004, 008, 009, 021, 041 and creates `test/cssValues.ts`. The tab-shape rows (016, 017, 018, 019, 036, 037) are PCV-T1b. Test packages list a product file only for a gap they are known to build (rule F8 in PLAN.md).
Kind: test. Size: M. Rows: chrome-visual-001, 004, 008, 009, 016, 017, 018, 019, 021, 036, 037, 041.
Tests: top stack 41 + 46 with the toolbar drawn 1 px up (001, 009); the 28 px resting and 35 px active tab heights (009); full screen `.native-fs` tab hit areas reach the top and the Back hit area reaches the left (004, e2e with the class forced; a real full-screen window is a manual line for the owner); toolbar bottom hairline (008); active tab flare radii and fill equal the stage surface (016, 036); hover pill detached, 28 px, radius 10, 6 px clear (017, 037); narrow tab radius formula (018); separator 2x16 radius 1 in the 6 px gap (019); body insets (021); no stroke (041).
Suspected gaps to build: flare radius 12 (Tabs 10, spec concave radius 12); separator radius 1 (Tabs uses --r-tick = 2); body inset 12 versus Tabs 8 left if the e2e shows tab content off.
waitsFor: NM-S1, LG-TABS, NM-J2, NM-G2, BG-DD, PCV-1, PCV-2.

### PCV-T2b: Tests B: pinned tab, loading arc, favicon growth, hover text colour, reduced motion

Split from PCV-T2 (PLAN.md item B). Kind test, size M. Rows chrome-visual-029, 030, 031, 039, 046: the tests for those rows in the PCV-T2a section below; the suspected gap "the throbber replaces the favicon with a 14 px arc" is built here. waitsFor PCV-T1a (helper), PCV-3, NM-B2, NM-J2.

### PCV-T2a: Tests A: new-tab button, favicon, title fade, close button thresholds, narrow priority

PLAN.md split (item B): this section keeps rows chrome-visual-022, 023, 024, 025, 027, 028; the suspected gap title font 13 versus 12 is built here; revision 1 (review cb-cv item 4): the "Paste and go" build belongs to PCB-8 (`pasteGoItems`), this package only tests the menu entries and waits for PCB-8. Rows 029, 030, 031, 039, 046 are PCV-T2b.
Kind: test. Size: M. Rows: chrome-visual-022, 023, 024, 025, 027, 028, 029, 030, 031, 039, 046.
Tests: new-tab button 28 px circle at y 6..34 with the right-click menu (022, 023); favicon 16 px (024); title nowrap with the fade mask and no ellipsis (025); close visible on inactive tabs from the 108 px / 84 px container thresholds, never on pinned (027); the narrow priority (alert replaces the favicon under 64 px, title hides at 72 px) (028); pinned tab shows the favicon only, 64 px (029); loading arc 2 px, 16 px box (030); favicon grows from 10 px to 16 px over 250 ms ease-in (031, asserts PCV-1); text colour does not change on hover (039); reduced motion drops every strip animation (046).
Suspected gaps to build: the throbber replaces the favicon with a 14 px arc (Chrome keeps a 10 px favicon inside the 16 px arc); title font 13 versus the spec's 12; new-tab right-click menu lacks "Paste and go" (built in PCB-8, tested here).
waitsFor: NM-S1, LG-TABS, NM-J2, NM-B2, PCV-1, PCV-2, PCV-3.

### PCV-T3: Tab groups
Kind: test. Size: S. Rows: chrome-visual-044 (the shrink of the closing tab, asserts PCV-3), 047, 048, 049, 050, 052, 053, 054.
Tests: group chip 20 tall, radius 6 (047); untitled chip 20x20 (048); nine light and dark colours equal the spec hex values (049); 2 px underline inset 18 px that pokes out 2 px each side of an active tab (050); 16 px spacing before and after the chip (052); collapsed group 14 px gap and 200 ms collapse (053); the editor bubble offers name, nine swatches, new tab in group, ungroup, move to window, close group (054).
Suspected gaps to build: the group underline is flat (no 18 px inset, no 2 px poke-out); collapse timing 240 versus 200 (handled by PCV-1, asserted here).
waitsFor: NM-S1, LG-TABS, NM-J2, BG-DD (GroupBubble.tsx), PCV-1, PCV-2, PCV-3.

### PCV-T4b: Tests B: toolbar background, Stop hold, Home setting, More menu, glyphs, back and forward history menu

Split from PCV-T4 (PLAN.md item B). Kind test, size M. Rows chrome-visual-065, 067, 068, 071, 072, 073: the tests for those rows in the PCV-T4a section below. No product file is listed because no gap is known (rule F8 in PLAN.md); a failing metric is built here and the main session re-runs waves.mjs.

### PCV-T4a: Tests A: toolbar height, order, buttons, hover and press layers, disabled state

PLAN.md split (item B): this section keeps rows chrome-visual-059, 060, 061, 062, 063, 064 (the test for 060 asserts PCV-5). Rows 065, 067, 068, 071, 072, 073 are PCV-T4b.
Kind: test. Size: M. Rows: chrome-visual-059, 060, 061, 062, 063, 064, 065, 067, 068, 071, 072, 073.
Tests: height 46, side padding 6, gap 2 (059, 062); order back, forward, reload, [home], address bar, page actions, point-at, downloads, avatar, More, Bot chip (060, asserts PCV-5); 34 px buttons with 20 px glyphs (061); full-circle hover and press at 6%/10% and 8%/16% (063); disabled opacity .35 (064); background equals the stage surface (065); Stop held 1350 ms and the 300 ms swap with the PCV-1 token (067); Home hidden by default, shown by the setting (068); More is vertical dots with the update pill (071); tailed-arrow back and forward, circular reload arrow, `tune` (072); 500 ms hold and right-click history menu on Back and Forward (073).
Suspected gaps to build: none known; any failing metric is built here.
waitsFor: NM-S1, LG-TABS, NM-G2, NM-J2, NM-F1, QF-C1, BG-DD, PCV-1, PCV-5.

### PCV-T5b: Tests B: site-info chip, chip radius and label timing, popup frame and rows, hover shape

Split from PCV-T5 (PLAN.md item B). Kind test, size M. Rows chrome-visual-078, 082, 083, 085, 086, 087: the tests for those rows in the PCV-T5a section below; the 078 and 083 tests assert PCV-8, so this package waits for it. No product file is listed (rule F8).

### PCV-T5a: Tests A: address bar shape, hover, focus ring, idle text, editing indent, dirty border

PLAN.md split (item B): this section keeps rows chrome-visual-074, 075, 076, 077, 080, 084. Rows 078, 082, 083, 085, 086, 087 are PCV-T5b.
Kind: test. Size: M. Rows: chrome-visual-074, 075, 076, 077, 078 (asserts PCV-5), 080, 082, 083 (asserts PCV-5), 084, 085, 086, 087.
Tests: 34 px tall, full radius, transparent border at rest (074); hover 200 ms (075, asserts PCV-1); focus fill and 3 px ring, select-all on focus (076); idle text 14 px, host bold, scheme hidden (077); site-info 24 px circle (078); editing indent 7/6 px (080); chips radius 12 with a 16 px icon (082); chip 600 ms open and the 150 ms label change (083); an edited value that differs from the page address gets the 1 px dirty border (084); popup frame offsets -5 and -6, radius 16 (085); rows 40 px with a 40 px icon column (086); the hover shape with the right-cap radius and the 4 px keyboard accent bar (087).
Suspected gaps to build: none known.
waitsFor: NM-S1, LG-TABS, NM-J2, BG-DD, QF-C1, PCV-1, PCV-5.

### PCV-T6: Suggestions, bookmarks bar and state layers
Kind: test. Size: M. Rows: chrome-visual-089, 090, 091, 092, 093, 094, 095, 112, 113, 116 (asserts PCV-1).
Tests: popup open fade 82 ms token (089); "Switch to this tab" action chip (090); bookmarks bar toggle, 34 px, fits and chevron (091); bookmark button 28 tall, 16 px icon, 12 px label (092); bar padding 0 8 0 6, gap 4 (093); separator 2x16 with 8 px margins (094); hover pill radius and 12 px text (095); state layers 6% / 10% / 8% / 16% (112); light and dark switching defines the same token sets (113); toolbar and address timings use tokens only (116).
Suspected gaps to build: bookmark hover radius 12 versus Chrome 14.
waitsFor: NM-S1, LG-TABS, NM-J2, BG-DD (bookmarksbar.css, BookmarksBar.tsx), PCV-1, PCV-5.

### PCV-T7: Page overlays, downloads and infobar
Kind: test. Size: S. Rows: chrome-visual-058 (asserts PCV-4), 096 (asserts PCV-6), 101, 102, 103 (asserts PCV-6), 104, 105 (asserts PCV-7).
Tests: hover card slide 200 ms and fades (058); find bar position (096); download bubble opens on a fresh download and auto-closes after 5 s, pointer hold and leave rules, 320 wide and 450 px list cap (101); download row padding 8/20, 20 px icon, 3 px bar, 24 px buttons (102); infobar 56 tall, 12 px gaps, slide-open (103); infobar contents icon, message, detail, actions, close at the far right (104); status bubble position, one third width, 20 px dodge (105).
Suspected gaps to build: none known beyond the fix packages.
waitsFor: NM-S1, LG-TABS, NM-J2, BG-DD, NM-B2 (downloads.css), PCV-4, PCV-6, PCV-7.

---

## Not applicable (with reasons)

- chrome-visual-066 toolbar divider: Chrome draws it only beside an extensions area. Tabs has no extension host; DECISIONS 2026-12-20 ("Parity re-check results" item 5) declines it.
- chrome-visual-069 extensions area and puzzle button: no extension host; same DECISIONS line.
- chrome-visual-003 fixed first-tab x while the sidebar is open: with the sidebar open the strip starts at the Stage panel's edge because the sidebar owns the window's left side (DECISIONS "Rail and tabs" and the glass sidebar edge to edge). Chrome has no sidebar. The case with the lights above the strip is built (003a).
- chrome-visual-033 Bluetooth, USB, HID and serial indicators: Tabs denies these permissions in every guest page (sitePerms.test.ts lists hid, serial, usb as denied), so a tab can never be using one.
- chrome-visual-033 live recording dot that follows actual capture: Electron 45 gives no webContents event for camera or microphone in use. Workaround already built: the dot follows an allowed grant (WebTab.tsx). Reason 2.
- chrome-visual-042 live tear-off window that follows the pointer during the drag: the drag is an HTML5 drag session owned by the OS and Electron has no API to turn it into a window; the drop-point detach is built instead (reason 2).
- chrome-visual-070 Google account avatar and sign-in: Tabs has no Google account services in the toolbar; the chip shows the local web profile instead.
- chrome-visual-079 Safe Browsing driven "Dangerous" label: no Safe Browsing service. The certificate-error path is built.
- chrome-visual-081 install (app install), translate, reader mode and cast icons: Tabs has no PWA install, Translate, reader view or Cast subsystem (DECISIONS lists Cast, Translate and install icons as not worth building).

## Already fixed

None. Each PARTIAL and MISSING row was checked at bf76608f6 and the gap is still there. Two sub-items are already built and only need a test: the 16 px reorder step (BrowserStrip.tsx:247, covered by a regression test in PCV-3) and the Previous and Next buttons of the find bar (WebTab.tsx:686-687, covered in PCV-T7 and PCV-6).

## ownerQA

No chrome-visual row has the status NEEDS_REAL_ACCOUNT, so there is nothing to add to the owner's list from the row table. Two manual lines come from the test packages: a real macOS full-screen window (rows 004, PCV-T1) and the macOS 26 traffic-light position (PCV-2).
