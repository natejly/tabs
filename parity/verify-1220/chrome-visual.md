# chrome-visual: parity verification against build commit 68a506a21

Read from git objects only (git archive of packages/desktop/src and packages/protocol/src into the scratchpad; nothing was run). 118 rows. Judged against what each row says Chrome does (chrome-visual.spec.md), not against what the package claimed.

Path shorthand: files are under packages/desktop/src. toprail.css, browserstrip.css, addressbar.css, stage.css, WebToolbar.tsx, WebTab.tsx, BrowserStrip.tsx, AddressSuggest.tsx, SiteInfo.tsx, BookmarksBar.tsx, GroupBubble.tsx, DownloadsButton.tsx, InfoBar.tsx are in renderer/src/components; stripMotion.ts, linkBubble.ts, hoverCard.ts, tabLive.ts, tabGroups.ts, browserTabs.ts, downloads.ts are in renderer/src/lib; frame.ts is in main; tests are in test/ (node:test). A static check cannot settle how a visual row looks: every DONE_UNTESTED visual row means "CSS or code present, look not confirmed", and needs a screenshot pass (the QA round).

Known-red tests (baseline i21-m-desktop.names) near this area, none of which cover a row below: "literal durations are <=120ms except progress and ambient animations" (probably flags the 300 ms and 600 ms toolbar and chip animations; not verified), "padding, margin and gap px values sit on the 4px grid", "no focus rule in renderer CSS uses accent, warn or bad". No cited test is in a known-failing list, so there is no DONE_RED row. frame.test.ts, tabLive.test.ts, stripMotion.test.ts, tabGroups.test.ts, downloads.test.ts, hoverCard.test.ts, linkBubble.test.ts, findDodge.test.ts, siteInfo.test.ts, bookmarks.test.ts were all checked against both lists.

Owner decisions used: DECISIONS.md "Defaults stated to the owner" (Chrome parity means Chrome's layout, metrics and behaviour in Tabs's own colours; Chrome's numbers win; strip metrics after #1519), Q7 (bookmarks and user tab groups built Chrome-style), Q9 (Chrome pixel parity yes). PARITY-BACKLOG-2 section 0 lists no chrome-visual row. The old "by design" cuts of 013, 029, 047-054 and 091-095 (PARITY-BACKLOG.md lines 717-731) are superseded by DECISIONS answer 2 and Q7 and those rows were built (P96, P95, P94). Playwright specs under e2e/pr exist for the strip and toolbar but were not counted as covering: several predate the Chrome metrics (for example desktop-reliable-title-bar-9f83 asserts 8px corners and 240px tabs) and none was run.

## Counts

| Status | Rows |
|---|---|
| DONE | 26 |
| DONE_RED | 0 |
| DONE_UNTESTED | 69 |
| PARTIAL | 14 |
| MISSING | 3 |
| DECLINED | 6 |
| NO_PACKAGE_BY_DESIGN | 0 |
| NEEDS_REAL_ACCOUNT | 0 |
| Total | 118 |

## Rows

Format: id | status | package | evidence | test | note

chrome-visual-001 | DONE | P67 | main/frame.ts:17 TOP_RAIL_H=41; openbot.css:14 .main margin-top -1px (kTabstripToolbarOverlap); addressbar.css:43 .wtb height 46; BookmarksBar.tsx and InfoBar.tsx exist as the optional rows | frame.test.ts "traffic lights sit left at a 14px inset and centred on the top rail; the default rail is the mockup 76" (asserts 41 and the window-row and top-rail heights) | 41 + 46 - 1 = 86. The 46 px toolbar and the 1 px overlap are CSS only, not asserted.
chrome-visual-002 | DONE | P67 | main/frame.ts:15,19,28-35 (x=20,y=12 centre 19; macOS 26 x=12,y=10 by Darwin 25+) | frame.test.ts same test (asserts both positions and the CSS mirrors) | Real window position needs a Mac to see.
chrome-visual-003 | PARTIAL | P67 | toprail.css:23-25 --tr-clear, first tab flush with the Stage panel edge | none | The first tab still starts at the Stage panel's left edge after the sidebar toggle and Bot pill, not at Chrome's fixed x after the lights. P67 left it on purpose (sidebar owns the window's left); no decision file records it.
chrome-visual-004 | DONE_UNTESTED | P67 | toprail.css:119-120 .native-fs tab hit areas grow 10px upward; addressbar.css:108 Back hit area grows 6px left; addressbar.css:101-104 toolbar slides in at the top edge | none | Square tops and first-tab x=12 not checked. Only a real native full-screen window settles it.
chrome-visual-005 | DONE | none (audit: have) | radius tokens in styles.css (window 21, panel concentric 13) | design-tokens.test.ts "radius scale: xl is 16, the panel is concentric with the window corner (21 - 8 inset), bubbles 16" and "radius tokens: controls 6, cards 10, large 16, window 21" | Tabs uses 21, Chrome 16 or 20 on macOS 26; follows the macOS window.
chrome-visual-006 | PARTIAL | none (audit: not_applicable) | toprail.css:2 .top-rail app-region drag; stripHit.ts clips each tab's no-drag box so empty strip drags the window | stripHit.test.ts "a tab cut by either edge loses the part outside the strip (that part of the title bar drags the window)" | Empty strip drags, but no reserved 42 px after the new-tab button; the Bot pill and layout buttons share the row.
chrome-visual-007 | DECLINED | none | frame is the Tabs rail tint (styles.css --glass-rail-bg, --bg-sunk) | none | DECISIONS.md "Chrome parity means Chrome's layout, metrics and behaviour in Tabs's own colours."
chrome-visual-008 | DONE_UNTESTED | none (audit: have) | addressbar.css:43 .wtb border-bottom 1px var(--border) | none | Hairline present; colour is Tabs's own.
chrome-visual-009 | DONE | P67 | frame.ts:17 strip 41; toprail.css:44 tab 28 tall margin-bottom 7 (y=6..34); active 35 tall (toprail.css:~78) | frame.test.ts "traffic lights sit left..." asserts the 41 strip | Tab heights 28 and 35 are CSS only.
chrome-visual-010 | DONE | P67 | toprail.css:44 flex 0 1 232px | frame.test.ts "tab strip metrics follow Chrome: 232 wide, 32 / 56 minimums, 6px gap, separators hide from 20 tabs" | The 12 px feet are drawn by the ::before and ::after flares (toprail.css:81-82).
chrome-visual-011 | DONE | P67 | toprail.css:37 .bs-scroll gap 6px | frame.test.ts same test | Bodies 6 px apart as Chrome.
chrome-visual-012 | DONE | P67 | toprail.css:44 min-width 32, :47 active min-width 56 | frame.test.ts same test | Below 32 the strip scrolls (Chrome overflows off the end).
chrome-visual-013 | DONE | P96 | browserstrip.css:132 pinned flex 0 0 64px; browserTabs.ts isPinnedTab, pinnedFirst; BrowserStrip.tsx data-pinned | browserTabs.test.ts "pinned tabs lead the strip and survive close others" | 64 px is CSS only. Both pin kinds coexist (DECISIONS answer 2).
chrome-visual-014 | DONE | P67 | toprail.css:44,47 equal flex share, capped at 232, active holds 56 | frame.test.ts same test | No pixel flooring (browser layout is fractional); visually equivalent.
chrome-visual-015 | DONE_UNTESTED | P49 | stripMotion.ts:35 holdWidths; BrowserStrip.tsx:258 calls it on mouse close; BrowserStrip.tsx:340 releaseWidths on mouse leave of the strip | none (stripMotion.test.ts does not cover holdWidths) | Chrome's 40 px below and 60 px past-the-end watch area is just the strip's own bounds here.
chrome-visual-016 | DONE_UNTESTED | none (audit: have) | toprail.css:81-82 radial-gradient flares, --bs-r 10px, active tab drawn to the rail foot | none | Look not confirmed (flare radius 10 vs Chrome's concave 12).
chrome-visual-017 | DONE_UNTESTED | P67 | toprail.css:45 detached hover pill via ::before, 28 tall | none | Multi-selected tabs reuse the hover fill (browserstrip.css:136).
chrome-visual-018 | DONE_UNTESTED | P67 | toprail.css:45 border-radius clamp(0px, (100cqw - 20px)/3, 10px) | none | Matches Chrome's formula.
chrome-visual-019 | DONE_UNTESTED | P67 | toprail.css:72 2px wide, top/bottom 6 (16 tall), right -4px (centred in the 6 px gap), radius --r-tick | none | Radius 2 vs Chrome 1.
chrome-visual-020 | DONE | P67 | toprail.css:72-76 hide next to active, hovered, last, and fade 150ms; BrowserStrip.tsx:166 SEPARATORS_HIDE_AT=20 and data-many | frame.test.ts "tab strip metrics follow Chrome..." (asserts data-many rule and SEPARATORS_HIDE_AT = 20) | Fade is 150 ms on neighbour hover, not a continuous hover value.
chrome-visual-021 | DONE_UNTESTED | P67 | toprail.css:~49 .bs-body padding 0 4px 0 8px, gap 8 | none | 8 px in from the body as Chrome.
chrome-visual-022 | DONE_UNTESTED | P67 | toprail.css:34 28px circle, margin-bottom 7 (y=6..34); TopRail.tsx:58-65 right-click menu (new tab in profile, private tab, window) | none | Menu items differ from Chrome's (no paste and go).
chrome-visual-023 | DONE_UNTESTED | none (audit: have) | ghost Button, hover fill var(--tab-hover-bg) | none | Tabs's own colours (decision).
chrome-visual-024 | DONE_UNTESTED | none (audit: have) | BrowserStrip.tsx TabGlyph (Favicon 16px), Favicon.tsx | none | none
chrome-visual-025 | DONE_UNTESTED | none (audit: have) | toprail.css:~51 title nowrap, FADE_TAIL mask at data-fade (BrowserStrip.tsx measures overflow), no ellipsis | none | Font 13 px; Chrome's spec says 12 px "exact token not read".
chrome-visual-026 | PARTIAL | P67 | toprail.css:62 .bs-x 24x24 round, hover fill; BrowserStrip.tsx close Icon size 10; middle-click closes | none | Hit target 24 (Chrome 28) and glyph 10 px (Chrome 16 px).
chrome-visual-027 | DONE_UNTESTED | P67 | toprail.css:66-67 container queries: inactive x hidden under ~108 px, under ~84 px even on hover | none | Pinned never shows it (BrowserStrip.tsx).
chrome-visual-028 | DONE_UNTESTED | P67 | toprail.css:69 below 64 px an inactive tab with an alert shows the alert in place of the favicon; title hides at 72 px (toprail.css:64) | none | Below 32 px only the favicon shows.
chrome-visual-029 | DONE_UNTESTED | P96 | browserstrip.css:132-135 favicon only, centred, no title; BrowserStrip.tsx omits .bs-x for pinned | none | Alert replaces favicon via the 64 px container rule.
chrome-visual-030 | DONE_UNTESTED | P48 | browserstrip.css:83 .bs-spin 2px arc in the favicon box; BrowserStrip.tsx shows it when lv.loading | none (tabLive.test.ts covers crash and alert timing only) | 14 px arc replaces the favicon, not a 10 px favicon inside the arc.
chrome-visual-031 | DONE_UNTESTED | P48 | browserstrip.css:99-100 favicon grows from scale .5 over 250ms | none | Ease-out, not Chrome's ease-in.
chrome-visual-032 | DONE | P48 | attention dot browserstrip.css:26-33; discard ring browserstrip.css:142 (Memory Saver, lv.discarded); crash sad icon browserstrip.css:85 and BrowserStrip.tsx; main/ crash backoff | tabLive.test.ts "crashPlan backs off, gives up after 3 in 30 s, forgives old crashes" | Crash 1 s rise animation not built; icon swaps.
chrome-visual-033 | DONE | P48 | browserstrip.css:86-92 .bs-alerts speaker (click mutes) and recording dot; BrowserStrip.tsx useAlert | tabLive.test.ts "alertPhase holds an ended alert 5 s, fades it for 1 s, then drops it" | Recording dot shows an allowed grant, not live use (P48-full reason 2: no Electron capture event).
chrome-visual-034 | DONE | P48 | browserstrip.css:93-97 fade in 200ms, 1s fade out, pulse twice | tabLive.test.ts "alertPhase holds an ended alert 5 s, fades it for 1 s, then drops it" | none
chrome-visual-035 | DONE_UNTESTED | none (audit: have) | toprail.css:45 pill background, browserstrip.css:~80 transition var(--dur-reveal) | none | 240 ms (--dur-reveal in motion.css:24) vs Chrome 200 ms ease-out/ease-in.
chrome-visual-036 | DONE_UNTESTED | none (audit: have) | toprail.css:23 --bs-bg = --stage-bg, same surface as .stage (stage.css:15) and toolbar | none | Tabs colours, not #FFFFFF/#3C3C3C (decision).
chrome-visual-037 | DONE_UNTESTED | none (audit: have) | styles.css:97,204 --tab-hover-bg 10% white dark, 7% black light | none | Tabs colours.
chrome-visual-038 | DONE | P47 | browserstrip.css:136-137 ring over hover fill; BrowserStrip.tsx selectRange, toggleSelect, menuTargets | browserTabs.test.ts "multi-select: shift ranges in strip order, cmd toggles, menu actions cover the selection" | Ring in accent, not Chrome's 60% header-select fill.
chrome-visual-039 | DONE_UNTESTED | P67 | toprail.css:44 resting tab --text-3, active --text (toprail.css:~78); no colour change on hover | none | Tabs colours.
chrome-visual-040 | DECLINED | none | colours come from Tabs theme tokens (styles.css) | none | DECISIONS.md "Chrome parity means Chrome's layout, metrics and behaviour in Tabs's own colours."
chrome-visual-041 | DONE_UNTESTED | none (audit: have) | toprail.css:~78 active tab has box-shadow none, no outline | none | none
chrome-visual-042 | DONE | P49 | stripMotion.ts:48-50 DRAG_MIN 10, DRAG_STEP 16, DETACH_MAGNET 15; BrowserStrip.tsx:245-256 popOutApp on detach | stripMotion.test.ts "drag: 10 px starts it, 15 px above or below the strip detaches" | The 16 px step is a constant, not asserted. Detach window opens at saved bounds, not under the pointer (P49-full).
chrome-visual-043 | PARTIAL | P49 | motion.css:164-165 @starting-style fade and 8px rise for a new tab; stripMotion.ts:25 playFlip slides the others 160 ms | stripMotion.test.ts "flipDeltas reports only tabs that moved, and ignores new ones" (slide only) | The new tab does not start 18 px wide and grow; it fades in at full width. 160 ms, not 200.
chrome-visual-044 | DONE_UNTESTED | P49 | stripMotion.ts:86 collapseGhost (clone fades and scales 160 ms), :35 holdWidths; BrowserStrip.tsx:258 | none | Ghost fades and scales rather than shrinking its width to nothing.
chrome-visual-045 | DONE | P49 | stripMotion.ts:53-80 dropSlot, shiftSigns, previewShift (live displacement), playFlip on drop | stripMotion.test.ts "dropSlot keeps pinned and unpinned apart; shiftSigns slides the tabs the drop passes" | The dragged tab is the browser's native drag image, not a tile inside the strip (P49-full says so).
chrome-visual-046 | DONE_UNTESTED | none (audit: have) | motion.css:41-45 reduced-motion token overrides; stripMotion.ts playFlip, collapseGhost skip on reduceMotion; browserstrip.css reduced-motion blocks | none | none
chrome-visual-047 | DONE | P95 | browserstrip.css:113-116 .bs-gh 20 tall radius 6, inset 6, group colour fill; BrowserStrip.tsx group chip, collapse on click | tabGroups.test.ts "tab groups: new group, join moves a tab between groups, leaving the last member drops the group, saved and reloaded" | Chip CSS itself not asserted. Overrides the old cut (DECISIONS Q7).
chrome-visual-048 | DONE_UNTESTED | P95 | browserstrip.css:116 .bs-gh[data-untitled] 20x20 | none | none
chrome-visual-049 | DONE_UNTESTED | P95 | browserstrip.css:105-109 nine colours, light and dark sets, values equal the spec | none | none
chrome-visual-050 | DONE_UNTESTED | P95 | browserstrip.css:110-111 .bs-ug::after 2px underline in the group colour | none | Inset 18 and the 2 px poke-out not drawn.
chrome-visual-051 | DONE_UNTESTED | P95 | browserstrip.css:112 .bs-ug .bs-tab.on inset 2px box-shadow in the group colour | none | none
chrome-visual-052 | DONE_UNTESTED | P95 | browserstrip.css:110 .bs-ug margin 0 16px | none | none
chrome-visual-053 | DONE_UNTESTED | P95 | browserstrip.css:117-120 collapsed: other tabs shrink to 0 over --dur-reveal; margin-right 14 | tabGroups.test.ts "tab groups: pure helpers" covers patchGroup collapsed only | Animation is 240 ms (reveal token), Chrome 200 ms.
chrome-visual-054 | DONE_UNTESTED | P95 | GroupBubble.tsx:7 name field, nine swatches, New tab in group, Ungroup, Move group to new window, Close group; browserstrip.css:~125 width 240 | none | none
chrome-visual-055 | PARTIAL | P32 | BrowserStrip.tsx:70 TabCard (title, domain, 16:9 preview, memory); primitives.css:60-61 .ui-tip-card width 256 | hoverCard.test.ts covers delay only | Card radius is the tooltip's --radius-sm 6 (Chrome 16), gap is 8 (Chrome 6), shadow is the overlay shadow. Anchored centred under the tab, not left-aligned.
chrome-visual-056 | PARTIAL | P32 | primitives.css:62-63 title 600 weight clamped to 2 lines, domain one line in --text-3 | none | Padding is 8/12 (Chrome 12 all round); the 4 px title-to-domain gap is not set; title is not 13 px by token.
chrome-visual-057 | DONE | P32 | hoverCard.ts:2 cardDelay; BrowserStrip.tsx Tooltip delay fn; Tooltip.tsx:16-18 CARD_GRACE 500 ms shows the next card at once | hoverCard.test.ts "card delay runs 300 ms at pinned width to 800 ms at standard width, clamped" | Grace is 500 ms (Chrome 300).
chrome-visual-058 | DONE_UNTESTED | P32 | Tooltip.tsx:20,66-76 SLIDE_MS 200 slide from the last card; primitives.css:64 fade-in 160 ms | none | No fade-out on leave; no preview cross-fade.
chrome-visual-059 | DONE_UNTESTED | P69 | addressbar.css:43 .wtb height 46, padding 0 6px, gap 2px | none | none
chrome-visual-060 | DONE_UNTESTED | P69 | WebToolbar.tsx back, forward, reload, home (setting), address, point-at, float, downloads, more, Bot chip | none | No extensions area or profile avatar (rows 069, 070). Tabs adds point-at and Bot hand-off by design.
chrome-visual-061 | DONE_UNTESTED | P69 | addressbar.css:44-45 34x34 hit, 20 px glyph | none | none
chrome-visual-062 | DONE_UNTESTED | P69 | addressbar.css:43 gap 2px, .wtb .ab margin 0 7px (+2 gap = 9) | none | none
chrome-visual-063 | DONE_UNTESTED | P69 | addressbar.css:44-48 radius-full, hover 6% light / 10% dark, press 8% / 16% | none | none
chrome-visual-064 | DONE_UNTESTED | none (audit: have) | addressbar.css:~49 .wtb-back:disabled opacity .35; icon colour inherits --text-3 | none | Tabs colours.
chrome-visual-065 | DONE_UNTESTED | none (audit: have) | addressbar.css:43 background var(--bg), which the Stage rebinds to --stage-bg (stage.css:17) | none | Same surface as the active tab.
chrome-visual-066 | MISSING | none (audit: not_applicable) | searched WebToolbar.tsx and addressbar.css for a divider before the right-hand buttons: none | none | The divider only exists in Chrome beside an extensions area, which Tabs does not have. No package, no decision records it.
chrome-visual-067 | DONE_UNTESTED | P69 | WebToolbar.tsx:75-82 stopHeld 1350 ms hold; addressbar.css:51 ab-swap 300ms; reload glyph is a circular arrow (icons.tsx routines) | none | none
chrome-visual-068 | DONE_UNTESTED | P69 | WebToolbar.tsx:131 .wtb-home, setting showHomeButton (protocol index.ts:752 default false, settings-registry.ts:101) | none | Hidden by default as Chrome.
chrome-visual-069 | MISSING | none (audit: not_applicable) | searched WebToolbar.tsx, addressbar.css, TopRail.tsx for an extensions container or puzzle button: none | none | Tabs has no extension host. Audit says not applicable; no package, no decision.
chrome-visual-070 | MISSING | none (audit: not_applicable) | searched WebToolbar.tsx for a toolbar avatar chip: none (a non-default profile shows a name badge on its tabs, BrowserStrip.tsx .bs-prof) | none | Tabs has web profiles but no Chrome-style toolbar avatar chip. Audit says not applicable.
chrome-visual-071 | DONE_UNTESTED | P69 | WebToolbar.tsx:141 moreV vertical dots; addressbar.css:115-116 update pill (padding 0 4 0 6, gap 2, tinted) | none | none
chrome-visual-072 | DONE_UNTESTED | P69 | icons.tsx arrowLeft/arrowRight with tails, routines circular arrow, tune sliders, moreV, home | none | Look not confirmed.
chrome-visual-073 | DONE_UNTESTED | P53 | WebToolbar.tsx:95 long-press 500 ms and right-click history menu (15 rows) | none | none
chrome-visual-074 | DONE_UNTESTED | P69 | addressbar.css:2 .ab height 34, radius-full, 1px transparent border | none | none
chrome-visual-075 | DONE_UNTESTED | none (audit: have) | addressbar.css:2-3 --surface-hover fill, hover --glass-fill-hover | none | Hover transition is --dur-hover (140 ms in motion.css:8), not 200.
chrome-visual-076 | DONE_UNTESTED | none (audit: have) | addressbar.css:4 .ab.focus surface fill and 3px focus ring; AddressBar.tsx:19 selects all on first focus | none | Ring colour is --focus-ring-color.
chrome-visual-077 | DONE_UNTESTED | none (audit: have) | addressbar.css:15-21 14 px text; idle view shows host in bold, rest dim, scheme hidden (AddressBar.tsx) | none | none
chrome-visual-078 | DONE | P51 | SiteInfo.tsx:30 tune-glyph button opens a bubble with connection, per-site permissions, reset, clear site data; addressbar.css:~65 28px round | siteInfo.test.ts "site info: https secure, plain http labelled, localhost not, other schemes none" | Circle is 28 px (Chrome 24). Look not confirmed.
chrome-visual-079 | PARTIAL | P51 | shared/siteInfo.ts label 'Not secure' for http, addressbar.css .insecure in --bad | siteInfo.test.ts (same test) | Text chip only; no 'Dangerous' state and no error-red fill. Certificate errors stay out on purpose (P51 conflict note, certErrorGuard.test.ts, DECISIONS: electron#55799).
chrome-visual-080 | DONE_UNTESTED | P69 | addressbar.css:6-8 [data-open] padding-left +7 and field margin -1 | none | none
chrome-visual-081 | DONE | P51 | BookmarkStar.tsx:42 star; WebToolbar.tsx:113 zoom chip, popup chip; SiteInfo.tsx BlockedPerms icons; addressbar.css 24px round | bookmarks.test.ts "the star finds a page under any spelling of its address" | No share or install icons (no feature behind them). Closes the gap P51 left to P94.
chrome-visual-082 | DONE_UNTESTED | P69 | addressbar.css:109-112 chips inside the bar, radius 12, 16px icon, padding 4, 12.5px/500 | none | none
chrome-visual-083 | DONE_UNTESTED | P69 | addressbar.css:111 ab-chip-in 600ms | none | Site-info label change 150 ms not built.
chrome-visual-084 | DONE_UNTESTED | P69 | addressbar.css:10 [data-dirty] 1px border; AddressBar.tsx data-dirty | none | none
chrome-visual-085 | DONE_UNTESTED | P69 | addressbar.css:24-25 .ab-drop top -5 left/right -6, radius 16, bar fill drawn inside | none | none
chrome-visual-086 | DONE_UNTESTED | P69 | addressbar.css:27,36 row 40, left 4, 40 px icon column, right pad 7 | none | none
chrome-visual-087 | DONE_UNTESTED | P69 | addressbar.css:27-29 right-cap radius 999, hover fill, 4 px accent bar on keyboard selection | none | none
chrome-visual-088 | DONE | P69 | addressbar.css:30-31 bold typed match, URL in --info, row remove X at :32-33; AddressSuggest.tsx:176 | omniSuggest.test.ts "matchSplit splits around the first case-insensitive match and leaves a miss whole" and "only history rows can be forgotten; bookmarks cannot; unusable addresses are dropped; the list is capped" | Colours are Tabs's own.
chrome-visual-089 | DONE_UNTESTED | P69 | addressbar.css:24 animation ab-fade 82ms | none | none
chrome-visual-090 | DONE_UNTESTED | P69 | addressbar.css:35-36 .ab-acts, .ab-act chips radius 8 padding 4/8; AddressSuggest.tsx:178 "Switch to this tab" | none | none
chrome-visual-091 | DONE | P94 | BookmarksBar.tsx, bookmarksbar.css:2 34 tall bar, Cmd+Shift+B toggle in the View menu | bookmarks.test.ts "the bar shows what fits and keeps room for the chevron when something is left out"; bookmarksMenu.test.ts "only the Bookmarks menu and the View check change" | Built per DECISIONS Q7; the old by-design cut no longer holds.
chrome-visual-092 | DONE_UNTESTED | P94 | bookmarksbar.css:4-8 28 tall button, 16 px icon, 12 px label, max 150 | none | none
chrome-visual-093 | DONE_UNTESTED | P94 | bookmarksbar.css:2-3 padding 0 8 0 6, gap 4 | none | none
chrome-visual-094 | DONE_UNTESTED | P94 | bookmarksbar.css:14 .bmbar-sep 2x16 margin 0 8 | none | none
chrome-visual-095 | DONE_UNTESTED | P94 | bookmarksbar.css:5-6 hover pill, 12 px text | none | Radius 12 (spec says pill radius 14 in the header comment).
chrome-visual-096 | DONE_UNTESTED | P33 | stage.css:122 .web-find absolute top 44 right 12, overlays the page | none (findDodge.test.ts covers the dodge only) | Right edge is the page's, not aligned with the address bar's.
chrome-visual-097 | PARTIAL | P33 | stage.css:122 radius 999 pill, overlay material fill, shadow-2 | none | Shape is a full pill; Chrome is a rounded rect radius 8.
chrome-visual-098 | PARTIAL | P33 | WebTab.tsx:682-688 input, "n/m" count (:685), Previous, Next, Close; Enter next, Shift+Enter previous | none | No vertical separator before the buttons; no-match state is not tinted red.
chrome-visual-099 | DONE | P33 | WebTab.tsx:378 coversMatch flips the bar to the left; stage.css:122-126 120 ms fade and 6 px drop | findDodge.test.ts "find bar dodges a match under it or within 5px, not a far one" | Slide is 6 px with fade, not its own height.
chrome-visual-100 | DONE | P70 | DownloadsButton.tsx:18 button only while running, unseen or within an hour; ring and dot in downloads.css:1-4 | downloads.test.ts "toolbar button: shown while running, unseen or within an hour; gone after; hideIn says when" | none
chrome-visual-101 | DONE | P70 | DownloadsButton.tsx opens for a fresh download and closes after AUTO_CLOSE_MS (downloads.ts:76, 5000); downloads.css 320 wide, list max 450 | downloads.test.ts "the bubble opens only for a running download that began after the toolbar did" | none
chrome-visual-102 | DONE_UNTESTED | P70 | downloads.css rows padding 8/20, 20px icon, 3px bar, 24px buttons, gap 8 | none | none
chrome-visual-103 | DONE_UNTESTED | P35 | InfoBar.tsx:7 generic component; stage.css:118 min-height 56, gap 12, 20 px icon; used by WebTab.tsx:697 | none | Stacks by repetition; no vertical slide-open.
chrome-visual-104 | DONE_UNTESTED | P35 | InfoBar.tsx icon, message, detail, actions, close X at the right | none | none
chrome-visual-105 | DONE_UNTESTED | P35 | stage.css:310 .web-bubble bottom-left, max-width 33%; WebTab.tsx:347-348,721 target from update-target-url, hops right when the pointer enters it | linkBubble.test.ts "linkText drops the slash of a bare origin only" (text only) | Dodge fires on pointer entering the bubble, not within 20 px.
chrome-visual-106 | PARTIAL | P35 | stage.css:310 radius 0 6px 0 0, padding 3px 8px, 1px border, surface fill | none | Radius 6 (Chrome 4), horizontal padding 8 (Chrome 5), border instead of a 1 px shadow. Colours are Tabs's own.
chrome-visual-107 | PARTIAL | P35 | linkBubble.ts:4 SHOW_MS 80, HIDE_MS 250, EXPAND_MS 1600; stage.css:310 max-width transition 120 ms | linkBubble.test.ts "wide and toast timings follow Chrome" | No fade in (120 ms) or fade out (200 ms); the bubble appears and disappears at once.
chrome-visual-108 | PARTIAL | P35 | linkBubble.ts useWebToast 3 s; stage.css:313 inverse pill top-centre; app toasts (toast.tsx) for undo | none | Pill is about 36 tall with no icon or action button (Chrome 48 tall, 20 px icon, 36 tall button); toasts with Undo fall back to the app toast.
chrome-visual-109 | DECLINED | none | theme tokens in styles.css | none | DECISIONS.md "Chrome parity means Chrome's layout, metrics and behaviour in Tabs's own colours."
chrome-visual-110 | DECLINED | none | same | none | same decision line
chrome-visual-111 | DECLINED | none | same | none | same decision line
chrome-visual-112 | DONE_UNTESTED | none (audit: have) | addressbar.css:46-49 hover 6% light, 10% dark; press 8% / 16% | none | none
chrome-visual-113 | DONE_UNTESTED | none (audit: have) | styles.css dark root and [data-theme='light'] blocks define the same token sets (--stage-bg:89/199, --tab-hover-bg:97/204) | none (theme-contrast.test.ts "text and status tokens reach AA (4.5:1)..." covers text contrast only) | Follows the owner's theme setting, not Chrome's rule for incognito.
chrome-visual-114 | DECLINED | none | same | none | same decision line
chrome-visual-115 | PARTIAL | P49 | stripMotion.ts:25,86 slide 160 ms (--dur-snap), toprail.css hover 240 ms, browserstrip.css:99 favicon 250, alert 200 in / 1000 out | tabLive.test.ts "alertPhase holds an ended alert 5 s, fades it for 1 s, then drops it" (alert only) | Open, close, reorder are 160 ms and hover fade 240 ms, not Chrome's 200 ms; no title relayout animation.
chrome-visual-116 | DONE_UNTESTED | P69 | addressbar.css:46 300 ms highlight, :51 300 ms icon swap, :115 250 ms menu chip, :24 82 ms popup, :111 600 ms chip | none | Address hover resolves to --dur-hover 140 ms (motion.css:8), not 200. The 300 ms and 600 ms literals probably trip the known-red "literal durations are <=120ms" test (not verified).
chrome-visual-117 | PARTIAL | none (audit: not_applicable) | motion.css:13 one --ease-out curve; addressbar.css uses the ease-out and ease-in-out keywords | none | Chrome's EASE_OUT, EASE_IN_OUT and FAST_OUT_SLOW_IN curves are not defined as tokens; Tabs uses its own strong ease-out almost everywhere.
chrome-visual-118 | DONE | P32 | hoverCard.ts:2 delay 300 to 800 ms and Tooltip.tsx:20 slide 200 ms; linkBubble.ts:4 80/250/1600; downloads.ts:76 5 s | hoverCard.test.ts "card delay runs 300 ms at pinned width to 800 ms at standard width, clamped"; linkBubble.test.ts "wide and toast timings follow Chrome"; downloads.test.ts "the bubble opens only for a running download that began after the toolbar did" | Status bubble fade 120 in / 200 out not built (row 107).
