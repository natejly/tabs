# chrome-visual independent check (build 68a506a21, git objects only)

Format: id | agree | status | evidence. Status changes are marked CHANGED.

chrome-visual-001 | no | DONE_UNTESTED | CHANGED. frame.test.ts asserts TOP_RAIL_H 41 and the .top-rail height only. 46px .wtb and the -1px .main margin (openbot.css) exist but no test asserts them (row note admits it).
chrome-visual-003 | yes | PARTIAL | toprail.css:23-27 pads the strip by --tr-clear only; first tab at panel edge, not Chrome x=94. DECISIONS.md has no line on it.
chrome-visual-004 | yes | DONE_UNTESTED | toprail.css:119-121 (+10px up), addressbar.css:106-108 (Back +6px left). No test.
chrome-visual-005 | yes | DONE | design-tokens.test.ts:116 'radius scale ...' exists; --window-r 21 asserted at :55.
chrome-visual-006 | yes | PARTIAL | stripHit.test.ts 'a tab cut by either edge...' exists; no 42px reserved handle after the + button in toprail.css.
chrome-visual-007 | yes | DECLINED | DECISIONS.md:10 "Chrome parity means Chrome's layout, metrics and behaviour in Tabs's own colours."
chrome-visual-008 | yes | DONE_UNTESTED | addressbar.css:43 .wtb border-bottom 1px solid var(--border).
chrome-visual-010 | yes | DONE | toprail.css:44 flex 0 1 232px, min 32; test frame.test.ts:48 regex-asserts 232/32/56/gap 6/data-many/SEPARATORS_HIDE_AT 20.
chrome-visual-014 | yes | DONE | Same CSS and test; equal flex-basis gives equal shrink; .on min-width 56 asserted.
chrome-visual-015 | yes | DONE_UNTESTED | stripMotion.ts:35 holdWidths, :43 releaseWidths; BrowserStrip onMouseLeave on .bs root. No +40/+60 slop; no test.
chrome-visual-016 | yes | DONE_UNTESTED | toprail.css:78-83 radial-gradient flares --bs-r 10 (spec 12). No test.
chrome-visual-017 | yes | DONE_UNTESTED | toprail.css:45 ::before pill, 28px tab. No test.
chrome-visual-018 | yes | DONE_UNTESTED | toprail.css:45 clamp(0px,(100cqw-20px)/3,10px).
chrome-visual-019 | yes | DONE_UNTESTED | toprail.css:72 2px wide, top/bottom 6 of a 28px tab = 16 tall, right -4px in the 6px gap; radius --r-tick.
chrome-visual-021 | yes | DONE_UNTESTED | toprail.css:48 padding 0 4px 0 8px, gap 8.
chrome-visual-022 | yes | DONE_UNTESTED | toprail.css:34 28px, margin-bottom 7 in 41px rail = y 6..34; TopRail.tsx:65 onContextMenu with plusItems.
chrome-visual-023 | yes | DONE_UNTESTED | ghost Button, --tab-hover-bg.
chrome-visual-024 | yes | DONE_UNTESTED | .bs-ico 16px (browserstrip.css:12).
chrome-visual-025 | yes | DONE_UNTESTED | toprail.css:49-52 nowrap, text-overflow clip, data-fade mask set in BrowserStrip.tsx:147. Font 13px vs spec 12px.
chrome-visual-026 | yes | PARTIAL | toprail.css:62 .bs-x 24x24 (comment at :61 says 16px circle; code does not); Icon size 10 (BrowserStrip.tsx:155). Spec hit 28, glyph 16.
chrome-visual-027 | yes | DONE_UNTESTED | toprail.css:66-67 container queries 107/83px; pinned tabs render no .bs-x (BrowserStrip.tsx:155).
chrome-visual-028 | yes | DONE_UNTESTED | toprail.css:64,69.
chrome-visual-029 | yes | DONE_UNTESTED | browserstrip.css:132-134; BrowserStrip.tsx:155 omits .bs-x for pinned. Active pinned tab with an alert does not swap (only inactive <=64px).
chrome-visual-030 | yes | DONE_UNTESTED | browserstrip.css:83 .bs-spin 14px 2px arc replaces favicon.
chrome-visual-031 | yes | DONE_UNTESTED | browserstrip.css:99-100 250ms scale .5; ease-out not ease-in; plays on every favicon mount.
chrome-visual-034 | yes | DONE | browserstrip.css:93-97 200ms in, 1s ease-in out; tabLive.test.ts:13 'alertPhase holds ...' covers phase logic (CSS not asserted).
chrome-visual-035 | no | PARTIAL | CHANGED. The hover pill is a ::before created on :hover (toprail.css:45) with no transition and no @starting-style (grep: none for it), so it appears instantly for ordinary tabs. The 240ms transition (browserstrip.css:79, motion.css:164) is on the tab's own transparent background. Only tabs inside a split .bs-group (toprail.css:46,95) get a fade.
chrome-visual-036 | yes | DONE_UNTESTED | toprail.css:23 --bs-bg = --stage-bg; stage.css:15 .stage same.
chrome-visual-037 | yes | DONE_UNTESTED | styles.css:97,204 --tab-hover-bg.
chrome-visual-039 | yes | DONE_UNTESTED | toprail.css:44 color --text-3, :78 .on --text; no hover colour rule.
chrome-visual-040 | yes | DECLINED | DECISIONS.md:10 same line (colours stay Tabs's own).
chrome-visual-041 | yes | DONE_UNTESTED | toprail.css:78 box-shadow none on active; only :88 focus-visible outline.
chrome-visual-043 | yes | PARTIAL | motion.css:164-165 @starting-style opacity 0 + translate 8px; no 18px grow; stripMotion.ts:27 160ms.
chrome-visual-044 | yes | DONE_UNTESTED | stripMotion.ts:86-93 ghost fade+scale .85 160ms, not a width shrink.
chrome-visual-046 | yes | DONE_UNTESTED | stripMotion.ts:26,87 reduceMotion/keyDriven skips; motion.css:41-45; browserstrip.css:101-102,121.
chrome-visual-047 | no | DONE_UNTESTED | CHANGED label. Chip CSS matches (browserstrip.css:113: 20 tall, radius 6, padding 0 6, tg-ink) but tabGroups.test.ts covers the data model only; no chip/collapse UI test. Behaviour is present (BrowserStrip.tsx:313 onClick collapse).
chrome-visual-048 | yes | DONE_UNTESTED | browserstrip.css:114 data-untitled 20x20 (radius 6 inherited).
chrome-visual-049 | yes | DONE_UNTESTED | browserstrip.css:105-106 all 18 hex values compared to spec line 82: identical. GROUP_COLORS has nine (tabGroups.ts:7).
chrome-visual-050 | yes | DONE_UNTESTED | browserstrip.css:111 2px underline on .bs-ug, radius --r-tick; no 18px inset or 2px poke-out.
chrome-visual-051 | no | PARTIAL | CHANGED. Only the 2px inset ring is drawn (browserstrip.css:112). The active-tab look (height 35, joined to page, flares) is keyed on `.bs-list > .bs-tab.on` (toprail.css:78,81-83), and a tab in a group is a child of .bs-ug (BrowserStrip.tsx:312), so it does not match. A grouped active tab is a 28px pill, not joined to the panel.
chrome-visual-052 | yes | DONE_UNTESTED | browserstrip.css:110 margin 0 16px (plus the 6px scroller gap, so about 22 in practice).
chrome-visual-053 | yes | DONE_UNTESTED | browserstrip.css:115-120; tabGroups.test.ts:20 only patchGroup collapsed. Underline does not shrink to chip; the front tab stays.
chrome-visual-054 | yes | DONE_UNTESTED | GroupBubble.tsx name input, nine swatches, New tab in group, Ungroup, Move to new window, Close group; browserstrip.css:122 240px.
chrome-visual-055 | yes | PARTIAL | primitives.css:60 width 256; radius is .ui-tip --radius-sm; hoverCard.test.ts:5 delay only.
chrome-visual-056 | yes | PARTIAL | primitives.css:60 padding s-2 s-3 (8/12), title 600 clamp 2, sub nowrap.
chrome-visual-058 | yes | DONE_UNTESTED | Tooltip.tsx:20 SLIDE_MS 200; primitives.css:64 ui-card-in 160ms; no fade-out.
chrome-visual-059 | yes | DONE_UNTESTED | addressbar.css:43 height 46, padding 0 6px, gap 2px.
chrome-visual-060 | yes | DONE_UNTESTED | WebToolbar.tsx:126-141 back, forward, reload, home, address, point-at, float, downloads, more, Bot chip.
chrome-visual-061 | yes | DONE_UNTESTED | addressbar.css:44-45 34x34, svg 20px.
chrome-visual-062 | yes | DONE_UNTESTED | addressbar.css:43 gap 2px; :56 .ab margin 0 7px.
chrome-visual-063 | yes | DONE_UNTESTED | addressbar.css:44,47-50 10/16 dark, 6/8 light.
chrome-visual-064 | yes | DONE_UNTESTED | addressbar.css:55 disabled .35.
chrome-visual-065 | yes | DONE_UNTESTED | addressbar.css:43 background var(--bg); stage.css:17 rebinds --bg in dark only, light --stage-bg = --bg (styles.css:199).
chrome-visual-066 | yes | MISSING | Searched WebToolbar.tsx and addressbar.css: no divider. Spec says the divider sits after the extensions area, which Tabs lacks. No package or decision covers it.
chrome-visual-067 | yes | DONE_UNTESTED | WebToolbar.tsx:75-82,129 stopHeld 1350ms, key remount; addressbar.css:51 ab-swap 300ms; icons.tsx:11 routines is a circular arrow path.
chrome-visual-068 | yes | DONE_UNTESTED | WebToolbar.tsx:131 gated on showHomeButton === true; protocol index.ts:752 false; settings-registry.ts:101.
chrome-visual-069 | yes | MISSING | No "extension" text in WebToolbar.tsx, TopRail.tsx or addressbar.css; no loadExtension in main.
chrome-visual-070 | yes | MISSING | No toolbar profile chip (grep profileChip, wtb-prof, ProfileButton: none).
chrome-visual-071 | yes | DONE_UNTESTED | WebToolbar.tsx:141 moreV; addressbar.css:115 update pill.
chrome-visual-072 | yes | DONE_UNTESTED | icons exist; look unverified.
chrome-visual-073 | yes | DONE_UNTESTED | WebToolbar.tsx:96 500ms hold; :99 contextmenu.
chrome-visual-074 | yes | DONE_UNTESTED | addressbar.css:2 height 34, radius-full, transparent border.
chrome-visual-075 | yes | DONE_UNTESTED | addressbar.css:2-3 transition var(--dur-hover,200ms); motion.css:8 --dur-hover is 140ms.
chrome-visual-076 | yes | DONE_UNTESTED | addressbar.css:4 3px ring; AddressBar.tsx:87 onFocus el.select().
chrome-visual-077 | yes | DONE_UNTESTED | addressbar.css:14,17-18 14px; host is weight 500 (not bold) in .ab-shown strong.
chrome-visual-079 | yes | PARTIAL | siteInfo.ts:13 'Not secure'; no Dangerous state. Test siteInfo.test.ts:5 'site info: https secure, plain http labelled...' (the row's "same test" is vague but the test exists).
chrome-visual-080 | yes | DONE_UNTESTED | addressbar.css:6-7.
chrome-visual-082 | yes | DONE_UNTESTED | addressbar.css:111-112.
chrome-visual-083 | yes | DONE_UNTESTED | addressbar.css:111,113 600ms max-width/opacity.
chrome-visual-084 | yes | DONE_UNTESTED | AddressBar.tsx:76 data-dirty when unfocused, text differs from page; addressbar.css:10.
chrome-visual-085 | yes | DONE_UNTESTED | addressbar.css:24 top -5, left/right -6, radius 16.
chrome-visual-086 | yes | DONE_UNTESTED | addressbar.css:27,38 height 40, icon column 40.
chrome-visual-087 | yes | DONE_UNTESTED | addressbar.css:27-29.
chrome-visual-088 | yes | DONE | addressbar.css:30-33; omniSuggest.test.ts:92 matchSplit and :77 forget rules exist (styling untested but logic covered).
chrome-visual-089 | yes | DONE_UNTESTED | addressbar.css:24 ab-fade 82ms.
chrome-visual-090 | yes | DONE_UNTESTED | addressbar.css:35-37; AddressSuggest.tsx:178 Switch to this tab.
chrome-visual-092 | yes | DONE_UNTESTED | bookmarksbar.css:4,8 28 tall, 16px icon, 12px font.
chrome-visual-093 | yes | DONE_UNTESTED | bookmarksbar.css:2-3.
chrome-visual-094 | yes | DONE_UNTESTED | bookmarksbar.css:11.
chrome-visual-095 | yes | DONE_UNTESTED | bookmarksbar.css:4-5 radius 12 (file header comment says 14).
chrome-visual-096 | yes | DONE_UNTESTED | stage.css:122 top 44 right 12 absolute; findDodge.test.ts:6 dodge only.
chrome-visual-097 | yes | PARTIAL | stage.css:122 radius 999.
chrome-visual-098 | yes | PARTIAL | WebTab.tsx:682 find bar; no separator or no-match tint in stage.css.
chrome-visual-101 | yes | DONE | downloads.css:26-27 320/450; downloads.ts:76 AUTO_CLOSE_MS 5000; downloads.test.ts:152 covers the auto-open rule (sizes and close delay not asserted).
chrome-visual-102 | yes | DONE_UNTESTED | downloads.css:28-31.
chrome-visual-103 | yes | DONE_UNTESTED | stage.css:118 min-height 56 gap 12; WebTab.tsx:697; no slide animation.
chrome-visual-104 | yes | DONE_UNTESTED | InfoBar.tsx icon 20, message, detail, actions, close at far right.
chrome-visual-105 | yes | DONE_UNTESTED | stage.css:310 max-width 33%; WebTab.tsx:721 toggles dodge on onMouseEnter; linkBubble.test.ts:5 text only.
chrome-visual-106 | yes | PARTIAL | stage.css:310 radius 0 6px 0 0, padding 3px 8px, border.
chrome-visual-107 | yes | PARTIAL | linkBubble.ts:4 80/250/1600; test linkBubble.test.ts:11 exists; no fade in stage.css (only max-width transition).
chrome-visual-108 | yes | PARTIAL | linkBubble.ts:24 3s; stage.css:313 pill 8px 16px padding, no icon/action; undo goes to app toast.
chrome-visual-109 | yes | DECLINED | DECISIONS.md:10.
chrome-visual-110 | yes | DECLINED | DECISIONS.md:10.
chrome-visual-111 | yes | DECLINED | DECISIONS.md:10.
chrome-visual-112 | yes | DONE_UNTESTED | addressbar.css:47-50 (toolbar buttons only).
chrome-visual-113 | yes | DONE_UNTESTED | styles.css dark root and [data-theme='light'] both define tab/stage tokens.
chrome-visual-114 | yes | DECLINED | DECISIONS.md:10.
chrome-visual-115 | yes | PARTIAL | stripMotion.ts 160ms; --dur-reveal 240ms; favicon 250; alert 200/1000; no title animation.
chrome-visual-116 | yes | DONE_UNTESTED | addressbar.css:46,51,111,115 durations as stated. Correction to the note: design-tokens.test.ts:1-45 reads styles.css only, so addressbar.css literals do not trip the known-red 'literal durations' test.
chrome-visual-117 | yes | PARTIAL | motion.css:13 one --ease-out; addressbar.css keyword curves; Chrome curves not tokenised.
