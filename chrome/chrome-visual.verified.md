# Chrome visual: verified table

Checked = I read the cited Tabs code myself (Y) or relied on the mapper's evidence (N). Corrections: 027 have to partial, 030 missing to partial, 039 have to partial; 081 gap reworded (zoom exists, no indicator).

| id | name | status | importance | checked | gap / note |
|---|---|---|---|---|---|
| chrome-visual-001 | Top chrome stack | partial | core | Y | Strip 40 + toolbar 48 = 88 px vs Chrome 86; toolbar not drawn 1 px up into strip; no bookmarks or infobar rows. |
| chrome-visual-002 | Traffic lights box | partial | core | Y | Lights x=14,y=13 vs Chrome x=20,y=11 (macOS 15); 1-6 px off. |
| chrome-visual-003 | Strip inset beside traffic lights | partial | core | Y | First tab starts at the Stage panel edge, not a fixed x after the lights; sidebar owns window left. |
| chrome-visual-004 | Full screen strip | partial | useful | N | No evidence tab hit areas reach the screen top or Back reaches left edge in native full screen. |
| chrome-visual-005 | Window corner radius | have | niche | Y |  |
| chrome-visual-006 | Trailing drag area | not_applicable | useful | N |  |
| chrome-visual-007 | Frame colour | not_applicable | core | N |  |
| chrome-visual-008 | Chrome/page separator | have | useful | Y |  |
| chrome-visual-009 | Strip and tab height | partial | core | Y | Resting body 28 px matches; active 35; strip 40 vs 41. |
| chrome-visual-010 | Standard tab width | partial | core | Y | 200 px on main vs Chrome 232; raised to 240 only in open PR #1519 (not present). |
| chrome-visual-011 | Tab overlap | partial | core | Y | Zero gap between tab bodies, flare overlays neighbour; Chrome keeps ~6 px between bodies. |
| chrome-visual-012 | Minimum tab widths | partial | core | Y | Every tab stops at 128 px (toprail.css overrides the 64 px in browserstrip.css) then the strip scrolls; Chrome shrinks inactive to 32, active to 56. |
| chrome-visual-013 | Pinned tab width | partial | core | N | No 64 px pinned tab in the strip. |
| chrome-visual-014 | Width distribution | partial | core | N | Equal share capped at 200 down to 128; no active-holds-56 rule. |
| chrome-visual-015 | Closing mode (no resize under the mouse) | missing | core | Y | No hold of tab widths after a mouse close; tabs re-flow under the pointer (visible with scrolling strip or capped tabs). |
| chrome-visual-016 | Active tab shape | have | core | Y |  |
| chrome-visual-017 | Hover / selected tab shape | partial | core | N | Hover reaches the panel with flares like an active tab; Chrome hover is a detached 28 px pill. |
| chrome-visual-018 | Corner radius on narrow tabs | missing | niche | N | Fixed radius; moot at 128 px min. |
| chrome-visual-019 | Tab separators | partial | core | Y | 1x16 square bar on the body edge vs Chrome 2x16 rounded in a 6 px gap. |
| chrome-visual-020 | Separator hide rules | partial | core | Y | Same neighbours hidden; instant not faded; no 20-tab declutter. |
| chrome-visual-021 | Tab content insets | partial | core | Y | Left 12 vs Chrome 8; within 4 px. |
| chrome-visual-022 | New-tab button | partial | core | Y | 32 px ghost icon vs 28 px circle; no right-click menu. |
| chrome-visual-023 | New-tab button colours | have | useful | N |  |
| chrome-visual-024 | Favicon | have | core | Y |  |
| chrome-visual-025 | Tab title | have | core | Y |  |
| chrome-visual-026 | Close button | partial | core | Y | 16 px target (12 px glyph) vs Chrome 28 px hit area. |
| chrome-visual-027 | Close button visibility | partial | core | Y | Inactive tabs hide the X at every width until hover (toprail.css line 55); Chrome shows it on inactive tabs wide enough (declutter only hides it when narrow). Active always shown matches. Downgraded from have. |
| chrome-visual-028 | Narrow tab content priority | partial | useful | N | Favicon-only layout exists but 128 px floor means only in split columns; no alert-first priority. |
| chrome-visual-029 | Pinned tab contents | partial | useful | N | Icon-only pinned presentation exists in the sidebar, not the strip. |
| chrome-visual-030 | Loading throbber | partial | core | Y | Corrected from missing: WebTab.tsx draws a page-level 2 px sweep bar (.web-load, stage.css 111-114) under the toolbar while loading. No per-tab spinner or loading state in the strip, so a background tab's load is invisible and favicon does not swap. |
| chrome-visual-031 | Favicon load-in | missing | niche | N | No grow animation. |
| chrome-visual-032 | Attention dot, discard ring, crash | partial | niche | N | Corner dot exists (Bot states, unread). No discard ring or crashed-tab state. |
| chrome-visual-033 | Audio and alert indicators | missing | core | Y | No audible/mute/recording indicator or Mute site (searched setAudioMuted, audible, media-started: none). |
| chrome-visual-034 | Alert indicator timing | missing | niche | N | No indicators. |
| chrome-visual-035 | Tab hover fade | have | core | Y |  |
| chrome-visual-036 | Active tab colour | have | core | Y |  |
| chrome-visual-037 | Inactive and hovered tab colour | have | core | Y |  |
| chrome-visual-038 | Multi-selected tab colour | missing | useful | N | No shift/cmd multi-select. |
| chrome-visual-039 | Tab text and icon colours | partial | core | Y | Hover switches resting --text-3 to --text; Chrome does not change text colour on hover. Downgraded from have. |
| chrome-visual-040 | Theme derivation | not_applicable | useful | N |  |
| chrome-visual-041 | Tab stroke | have | niche | Y |  |
| chrome-visual-042 | Tab drag thresholds | partial | useful | N | Native HTML5 DnD threshold; no detach to a window. |
| chrome-visual-043 | Tab open animation | partial | core | Y | Only background-opened tabs rise in (data-fresh); foreground opens are instant. |
| chrome-visual-044 | Tab close animation | missing | core | Y | Chip unmounts at once, neighbours jump. |
| chrome-visual-045 | Tab reorder animation | partial | core | N | Drop line only; no sliding neighbours. |
| chrome-visual-046 | Reduced motion | have | useful | Y |  |
| chrome-visual-047 | Group header chip | missing | core | N | No named, coloured, collapsible tab groups (searched tabGroup, group chip, Add to group: none). |
| chrome-visual-048 | Untitled group chip | missing | useful | N | No named, coloured, collapsible tab groups (searched tabGroup, group chip, Add to group: none). |
| chrome-visual-049 | Group colours | missing | core | N | No named, coloured, collapsible tab groups (searched tabGroup, group chip, Add to group: none). |
| chrome-visual-050 | Group underline | missing | core | N | No named, coloured, collapsible tab groups (searched tabGroup, group chip, Add to group: none). |
| chrome-visual-051 | Active tab in a group | missing | useful | N | No named, coloured, collapsible tab groups (searched tabGroup, group chip, Add to group: none). |
| chrome-visual-052 | Group spacing | missing | useful | N | No named, coloured, collapsible tab groups (searched tabGroup, group chip, Add to group: none). |
| chrome-visual-053 | Collapsed group | missing | useful | N | No named, coloured, collapsible tab groups (searched tabGroup, group chip, Add to group: none). |
| chrome-visual-054 | Group editor bubble | missing | useful | N | No named, coloured, collapsible tab groups (searched tabGroup, group chip, Add to group: none). |
| chrome-visual-055 | Hover card shape | missing | core | Y | Only a native title tooltip (BrowserStrip.tsx tip); no card with title, domain, preview. |
| chrome-visual-056 | Hover card text | missing | useful | N | No card text. |
| chrome-visual-057 | Hover card show delay | missing | core | N | Native tooltip delay. |
| chrome-visual-058 | Hover card slide and fade | missing | useful | N | None. |
| chrome-visual-059 | Toolbar height and margins | partial | core | Y | 48 vs 46 px; 12 px side padding vs 6; gap 4 vs 2. |
| chrome-visual-060 | Toolbar order | partial | core | N | Close order; no Home, extensions, avatar; adds point-at and Bot hand-off. |
| chrome-visual-061 | Toolbar button size | partial | core | Y | 32 px target, 16 px glyph vs Chrome 34/20. |
| chrome-visual-062 | Toolbar spacing | partial | core | N | Gap 4 vs 2. |
| chrome-visual-063 | Toolbar hover and press | partial | core | N | Rounded-square hover vs full circle. |
| chrome-visual-064 | Toolbar icon colours | have | core | Y |  |
| chrome-visual-065 | Toolbar background | have | core | Y |  |
| chrome-visual-066 | Toolbar divider | not_applicable | useful | N |  |
| chrome-visual-067 | Reload / Stop button | partial | core | Y | Swaps instantly; reload glyph is 'routines' icon, not circular arrow. |
| chrome-visual-068 | Home button | missing | niche | N | No Home button or homepage setting. |
| chrome-visual-069 | Extensions area | not_applicable | useful | N |  |
| chrome-visual-070 | Profile avatar | not_applicable | core | N |  |
| chrome-visual-071 | Menu button | partial | core | N | Horizontal dots vs vertical; no update pill. |
| chrome-visual-072 | Toolbar glyphs | partial | useful | Y | Chevrons for back/forward, 'routines' for reload; no tune glyph. |
| chrome-visual-073 | Long-press Back/Forward | missing | useful | Y | Only goBack/goForward (main/webMenu.ts); no history list or goToIndex. |
| chrome-visual-074 | Address bar shape | partial | core | Y | 36 vs 34 px, 1 px strong border at rest vs none. |
| chrome-visual-075 | Address bar background | have | core | Y |  |
| chrome-visual-076 | Address bar focus state | have | core | Y |  |
| chrome-visual-077 | Address bar text | have | core | Y |  |
| chrome-visual-078 | Site-info icon | partial | core | Y | Bare lock/info glyph (a span, AddressBar.tsx line 37) with no click: no site-information bubble or permission review. |
| chrome-visual-079 | Security label | partial | useful | N | http shows info glyph only; no Not secure label. |
| chrome-visual-080 | Editing state indent | partial | useful | N | Icon swaps to search; no indent. |
| chrome-visual-081 | Page-action icons | missing | core | Y | No bookmark star, share or zoom chip in the bar. Page zoom itself works (main/web.ts zoomedLevel, Cmd +/-/0) but with no indicator. |
| chrome-visual-082 | Address bar chips | partial | useful | N | Popup-blocked is a toolbar button beside the bar. |
| chrome-visual-083 | Chip animation | missing | niche | N | Appears instantly. |
| chrome-visual-084 | Uncommitted text border | missing | niche | N | None. |
| chrome-visual-085 | Suggestion popup frame | partial | core | N | Separate panel under the pill. |
| chrome-visual-086 | Suggestion row metrics | partial | core | Y | 36 vs 40 px rows; 16 vs 40 px icon column. |
| chrome-visual-087 | Suggestion row selection and hover | partial | core | N | No right-cap shape or accent bar. |
| chrome-visual-088 | Suggestion row text | partial | core | N | URLs grey, no bold match, no hover X to remove. |
| chrome-visual-089 | Suggestion popup open | partial | useful | N | No fade. |
| chrome-visual-090 | Suggestion action chips | partial | niche | N | Tab rows only, no secondary chips. |
| chrome-visual-091 | Bookmarks bar | missing | core | Y | No bar and no native bookmarking; imported Chrome bookmarks only feed suggestions and New tab page. |
| chrome-visual-092 | Bookmark button | missing | core | N | Nothing to compare. |
| chrome-visual-093 | Bookmarks bar spacing | missing | useful | N | Nothing to compare. |
| chrome-visual-094 | Bookmarks bar separator | missing | niche | N | Nothing to compare. |
| chrome-visual-095 | Bookmark hover and text | missing | useful | N | Nothing to compare. |
| chrome-visual-096 | Find bar position | partial | core | Y | In-flow full-width row under the toolbar, not floating top-right. |
| chrome-visual-097 | Find bar shape | partial | core | Y | Square strip, no radius or shadow. |
| chrome-visual-098 | Find bar contents | partial | core | Y | No prev/next buttons (WebTab.tsx 465-470); Enter/Shift+Enter work; 'n of m'. |
| chrome-visual-099 | Find bar animation and dodge | missing | useful | N | None. |
| chrome-visual-100 | Download toolbar button | partial | core | Y | Always visible; Chrome hides it when idle. |
| chrome-visual-101 | Download bubble | partial | useful | Y | No auto-open on new download. |
| chrome-visual-102 | Download row | partial | useful | N | Pixel metrics not compared. |
| chrome-visual-103 | Infobar | missing | useful | Y | No generic infobar; .web-offer cards nearest. |
| chrome-visual-104 | Infobar contents | partial | useful | N | Different layout. |
| chrome-visual-105 | Status bubble position | missing | core | Y | No update-target-url handling anywhere; link destination not shown on hover. |
| chrome-visual-106 | Status bubble look | missing | useful | N | None. |
| chrome-visual-107 | Status bubble timing | missing | useful | N | None. |
| chrome-visual-108 | Toast | partial | niche | N | App toast style, not Chrome's. |
| chrome-visual-109 | Baseline palette | not_applicable | useful | N |  |
| chrome-visual-110 | Light colour roles | not_applicable | core | N |  |
| chrome-visual-111 | Dark colour roles | not_applicable | core | N |  |
| chrome-visual-112 | State layers | have | useful | Y |  |
| chrome-visual-113 | Light/dark switching | have | core | Y |  |
| chrome-visual-114 | 2026 dark neutrals variant | not_applicable | niche | N |  |
| chrome-visual-115 | Tab strip timings | partial | core | N | Hover 240 ms ok; open/close/reorder absent. |
| chrome-visual-116 | Toolbar and address bar timings | partial | useful | N | Instant swaps and popup. |
| chrome-visual-117 | Animation curves | not_applicable | useful | N |  |
| chrome-visual-118 | Hover card and bubble timings | missing | useful | N | Surfaces missing. |
