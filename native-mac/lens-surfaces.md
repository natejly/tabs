# Native-Mac audit, lens: surfaces and layout

Base: origin/build 7bc2d5f89 (read-only checkout `wt.noindex/nm-shots`). Paths are relative to `packages/desktop/src`; `R` = `renderer/src`. `REFERENCE-HIG.md` did not exist when this was written, so the targets below come from Apple's HIG and from the behaviour of Finder, Messages, Mail, Notes and System Settings. Measured values are in points. This was a code read; no window was captured. Check the pixel values against a screenshot before building.

Context: Liquid Glass (glass on) already rebuilds the sidebar, composer and overlays (`R/liquid-*.css`, `R/ui/glass.css`). Most rows below are therefore either the glass-off path, which is the classic icon rail and flat HTML chrome, or a gap that remains in both modes.

## Summary

| ID | Title | Severity | Effort |
|---|---|---|---|
| S-01 | Inter and Space Grotesk instead of the system font | high | S |
| S-02 | Base text is 15 px; Mac apps use 13 pt | high | M |
| S-03 | All scrollbars hidden; no overlay scrollbars | high | S |
| S-04 | `cursor: pointer` on 186 rules; Mac controls keep the arrow | high | S |
| S-05 | Glass-off sidebar is a 76 px icon rail, not a source list | high | L |
| S-06 | Sidebar width is fixed: no resize, no snap-collapse | medium | M |
| S-07 | Sidebar toggle is Cmd-B only; macOS uses Ctrl-Cmd-S | high | S |
| S-08 | Bot rows highlight on hover; Finder and Messages rows do not | medium | S |
| S-09 | Selection ignores window focus: no grey inactive selection | high | S |
| S-10 | Sidebar has no section headers, no disclosure triangles | medium | M |
| S-11 | Drag to reorder gives no live reorder or insertion line | low | M |
| S-12 | Window row is 40 px with no title or subtitle; toolbar is HTML pills and tabs | medium | L |
| S-13 | Toolbar buttons are 28 px ghost icons with a bare focus ring | medium | S |
| S-14 | Full screen: sidebar toggle and top rail keep non-native metrics | low | S |
| S-15 | Main panel is an inset 16 px card with a 8 px frame | medium | M |
| S-16 | Transcript column 960 px; user bubble 70 percent with 16 radius, glass off | low | S |
| S-17 | Typing indicator is a bubble with ease-in-out bouncing dots | low | S |
| S-18 | Scroll edge effect exists only in glass mode, and is blur-budget limited | medium | M |
| S-19 | Composer: 15 px field, 32 px buttons, not Messages-like when glass is off | medium | M |
| S-20 | Stage (inspector) has an on-hover 2 px divider and no resize cursor on the whole seam | medium | S |
| S-21 | Dividers are 2 px accent bars on hover, not hairlines | medium | S |
| S-22 | Coding views: sessions list rows and hover action tray behave like web cards | low | M |
| S-23 | Browser area tab and omnibox: Chrome layout is right, hover and press feel is not | low | S |
| S-24 | Settings: 80rem x 60rem centred modal with 240 px nav and 32 px nav rows | medium | M |
| S-25 | Command palette: 560 px, 52 px field, 38 px rows, underline focus; Spotlight is bigger and borderless | medium | S |
| S-26 | Quick entry is a card with a blur filter; only the glass path gets vibrancy | low | S |
| S-27 | Toasts: custom Sileo cards in the window | medium | M |
| S-28 | Menus and popovers: 32 px items, 208 px min width, blue accent selection only in glass | medium | S |
| S-29 | Onboarding is a full-window web page with 24 px step bars | low | M |
| S-30 | Empty states use a tinted square icon | low | S |
| S-31 | Press feedback squishes and bounces (scale, springs, 3 s idle loops) | medium | S |
| S-32 | Controls are 32 px bordered web buttons, selects and inputs | high | M |
| S-33 | Focus ring is a 2 px offset outline in --info or --text-2 | medium | S |
| S-34 | Links are underlined ink; macOS shows accent text without underline | low | S |

## Rows

### S-01 Inter and Space Grotesk instead of the system font
- Evidence: `R/styles.css:113` `--font: 'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Text', ...` and `R/styles.css:114` `--font-display: 'Space Grotesk', 'Inter', ...`. `R/styles.css:189-190` ship both as `@font-face` from `R/assets/fonts/*.woff2`. The `-apple-system` stack entry is never reached, because Inter is installed first. `--font-display` has no `var(--font-display)` use in `R/` (only the token and a comment), so it is dead weight.
- Native target: macOS uses SF Pro, with SF Pro Text and Display switched automatically by optical size, and tracking tied to size (HIG Typography: "system font"). In Chromium, `font-family: system-ui, -apple-system` resolves to SF Pro with those automatic optical sizes; a named webfont does not.
- Fix: set `--font: -apple-system, BlinkMacSystemFont, system-ui, sans-serif` and `--mono: ui-monospace, 'SF Mono', Menlo`. Delete the two `@font-face` rules and the `assets/fonts` files. Keep Inter only as a non-Mac fallback behind a `data-platform` check. Remove `--font-display`. Files: `R/styles.css`, `R/assets/fonts/`, any test that pins the stack.
- Severity: high. Effort: S.

### S-02 Base text is 15 px; Mac apps use 13 pt
- Evidence: `R/openbot.css:9` `body { font-size: var(--fs-3); } /* the 15px base */` (`--fs-3` is 15px, `R/styles.css:107`). Pixel sizes in CSS: 15 uses of 14px, 14 of 15px, 5 of 17px, 3 of 16px and others (counted with `grep -rhoE font-size` over `R/**/*.css`). Settings rows are 14 (`--set-row-title: 14px`, `R/styles.css:127`). `.btn` is `--fs-2` = 13px, so buttons are smaller than the body text, the reverse of a Mac app.
- Native target: body, list and control text is 13 pt (System Settings, Mail list, Finder). Secondary text is 11 pt, section headers are 11 pt semibold or 13 pt semibold, window titles 13 pt semibold (HIG Typography, macOS built-in text styles: Body 13, Callout 12, Footnote 10, Headline 13 bold, Title 3 15).
- Fix: one scale 11, 12, 13, 15, 17, 22, 28 with 13 as the default for chrome, lists, sidebar, settings and composer; keep 15 for long-form transcript prose only (Notes uses a 14 to 15 body). Change `body` to 13/16 and let `.transcript` and markdown reading surfaces set 15. Move the 14 px Settings row titles and 14 px toast text to 13. Files: `R/openbot.css`, `R/styles.css` (tokens, `--set-row-title`, toast description), `R/components/*.css`.
- Severity: high. Effort: M.

### S-03 All scrollbars hidden; no overlay scrollbars
- Evidence: `R/styles.css:215` `* { scrollbar-width: none; }` and `R/styles.css:216` `::-webkit-scrollbar { display: none; width: 0; height: 0; }`. Only `.codeblock pre` re-enables a thin bar (`R/styles.css:928`). 11 further hides in `toprail.css:37,40`, `browserstrip.css:3-4`, `rail-sites.css:17`, `styles.css:545-546,2992`.
- Native target: macOS draws overlay scrollbars that appear while scrolling and fade after, or stay when a mouse is attached or "Always show scroll bars" is on (System Settings, Appearance). A list with no indicator at all, and no way to see position, is a web-app tell, and a mouse user cannot drag a scroller.
- Fix: remove the global hide. Let Chromium draw its native overlay bar on Mac (it follows the system setting). Keep `scrollbar-width: none` only for the tab strip and chip rows that scroll horizontally and have an edge fade. Files: `R/styles.css:215-216` and the row-level hides that are not horizontal strips.
- Severity: high. Effort: S.

### S-04 `cursor: pointer` on 186 rules; Mac controls keep the arrow
- Evidence: `grep -rho 'cursor: *pointer' R --include=*.css` gives 186 hits in 24 files; the largest: `styles.css` 103, `components/stage.css` 12, `widgets/widgets.css` 13, `browserstrip.css` 6, `claude-code/tab/tab.css` 7, `onboarding/firstrun.css` 4, `entries/approval-fidelity.css` 4, `modelpicker.css` 4, `genui.css` 4, `workitem.css` 4. Global: `R/styles.css:209` `button { cursor: pointer; }`. Glass rows already use `cursor: default` (`R/liquid-sidebar.css:25`).
- Native target: buttons, rows, tabs, menu items and sidebar items show the arrow. The pointing hand appears only over links in text and over web-style links in Safari (HIG Pointing devices; AppKit `NSCursor.pointingHand` is for links).
- Fix: delete the global `button { cursor: pointer }`, add `button, [role=button], [role=tab], [role=menuitem], label, summary, select { cursor: default }`, then remove the 186 declarations. Keep the pointer for real hyperlinks (`a[href]`) inside Markdown and the browser pane. A ratchet test that fails on `cursor: pointer` outside `a`, like `uiRatchet.test.ts`, keeps it from coming back. Files: all 24 CSS files above.
- Severity: high. Effort: S.

### S-05 Glass-off sidebar is a 76 px icon rail, not a source list
- Evidence: `R/styles.css:125` `--rail-w: 76px`; `R/styles.css:543-550` `.rail {... align-items: center}`, `.rail-tile { width: 48px; height: 48px; ... }`; `R/components/Sidebar.tsx:480` `style={glass ? undefined : { width: RAIL_MIN }}`. Names are a tooltip (`.rail-label` only when `names` is on).
- Native target: a Mac sidebar is a source list: icon plus text row, 28 pt rows (Finder medium), section headers, 200 to 320 pt wide and resizable. A 76 px strip of 48 px tiles is the Slack, Discord or VS Code activity-bar pattern. The Messages-style rows already exist in glass mode.
- Fix: make the glass row layout (`liquid-sidebar.css` rows) the structure for both modes, and let `html.glass` add only the material (tint, accent fill, capsule search). In glass-off use a compact source-list row (28 pt, 16 px avatar or glyph, 13 pt name, count on the right) and the system sidebar vibrancy. The `rail-tile` path can stay only for the narrow-window collapsed state. Files: `R/styles.css`, `R/openbot.css`, `R/glass.css`, `R/liquid-sidebar.css`, `R/components/Sidebar.tsx`, `R/components/rail-bots.css`.
- Severity: high. Effort: L.

### S-06 Sidebar width is fixed: no resize, no snap-collapse
- Evidence: `R/ui/glass.css:20` `--g-sidebar-w: 304px` and `R/ui/glass.css:112` `@media (max-width: 1100px) { html.glass { --g-sidebar-w: 264px; } }`. `R/components/Sidebar.tsx:121` removes the saved `boathouse.railWidth` key, so width persistence was deleted. No `col-resize` exists for the rail (the `col-resize` hits are `.splitter`, `.stage-divider`, `.cd-grip`, `.fv-grip`).
- Native target: NSSplitView sidebars resize by dragging the seam, with min about 200 pt and max about 400 pt in Mail and Finder (Messages is about 250 to 300), double-click on the seam toggles, drag below the minimum collapses with a snap. The width is remembered per window.
- Fix: add a 6 px hit area on the rail edge with `col-resize`, store the width in `localStorage` as a number, clamp 200 to 380, snap closed under 160 px, and on release animate to the end state in 200 ms. Replace the media query with the saved width. Files: `R/components/Sidebar.tsx`, `R/lib/railHidden.ts`, `R/ui/glass.css`, `R/liquid-sidebar.css`.
- Severity: medium. Effort: M.

### S-07 Sidebar toggle is Cmd-B only; macOS uses Ctrl-Cmd-S
- Evidence: `shared/appChords.ts` has `sidebar: 'Mod+B', hidesidebar: 'Mod+\\'`; `main/index.ts:267` `label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+B', registerAccelerator: false`. No `Ctrl+Mod+S`. The Tip text in `R/App.tsx:55` reads `Hide sidebar · ⌘B`.
- Native target: View > Show/Hide Sidebar is Ctrl-Cmd-S in Finder, Mail, Notes, Messages, Photos, Music and Xcode's navigator toggle is Cmd-0. Cmd-B is Bold (Notes, Mail), so it also collides in editors.
- Fix: add `Ctrl+Mod+S` to `appChords.ts` as the primary `sidebar` chord (needs a `Ctrl+Mod` form in the parser at line 29-45 because today a chord is Mod or Ctrl, not both). Keep Mod+B as a secondary alias only while the focus is not in a text field. Rename the menu label to Show Sidebar or Hide Sidebar following state, and update the Tip. Files: `shared/appChords.ts`, `main/index.ts`, `R/App.tsx`, `R/components/KeyNav.tsx`, `R/lib/railHidden.ts`.
- Severity: high. Effort: S.

### S-08 Bot rows highlight on hover; Finder and Messages rows do not
- Evidence: `R/liquid-sidebar.css:31` `html.glass .rail-row:hover:not(.active) { background: var(--material-control); }` and `R/openbot.css:20` `.rail-tile:hover:not(.active), .rail-row:hover:not(.active) { background: color-mix(in srgb, var(--text) 6%, transparent); }`; `R/styles.css:551` `.rail-tile:hover { background: var(--surface-2); ... }`.
- Native target: source-list and Messages conversation rows have no hover state at all; only the pressed row darkens (Finder sidebar, Mail mailbox list, Messages list). The row changes only on click, drag target, or selection.
- Fix: remove the three hover rules for `.rail-row` and `.rail-tile`, keep `:active` (a 12 percent darken) and drag-over. Hover reveal controls (the close and action buttons) stay, but only for those buttons, not the row fill. Files: `R/liquid-sidebar.css`, `R/openbot.css`, `R/styles.css`, `R/glass.css:61`.
- Severity: medium. Effort: S.

### S-09 Selection ignores window focus: no grey inactive selection
- Evidence: `R/liquid-sidebar.css:42` `html.glass .rail-row.active { background: var(--glass-accent); color: var(--glass-on-accent); }` with no key-window variant. `html.blurred` is used only to pause animation (`R/styles.css:2399`) and drop blur (`R/ui/glass.css:217`); no `.blurred .rail-row.active`, `.palette-list`, `.set-nav [role=tab][aria-selected]` or menu selection rule exists (`grep -rn blurred R` gives 3 hits).
- Native target: the selected row in a source list or table is accent blue only while the window is key. In an inactive window it is a neutral grey (`unemphasizedSelectedContentBackgroundColor`, about 14 percent label colour), and text becomes primary again (HIG Color, "selection"; any Mac app, switch windows).
- Fix: `html.blurred .rail-row.active { background: color-mix(in srgb, var(--text) 14%, transparent); color: var(--text); }` plus the secondary text colours; do the same for Settings nav, palette selection, Sessions rows and tab selection. Main already sends `desktop:a11y` on focus; add the window focus state to the same channel if `html.blurred` is only set on page visibility. Files: `R/liquid-sidebar.css`, `R/openbot.css`, `R/styles.css`, `R/components/stage.css`.
- Severity: high. Effort: S.

### S-10 Sidebar has no section headers or disclosure
- Evidence: `R/components/Sidebar.tsx:496-520` renders `role="group"` blocks for Pinned, Crews, Bots and Pinned sites with `aria-label` only. `R/liquid-sidebar.css:21` `html.glass .rail-section > .rail-label { display: none; }` hides the heading; there is no collapse control.
- Native target: Finder and Mail sidebars have 11 pt semibold secondary-colour section headers ("Favorites", "iCloud") that show a disclosure chevron on hover and collapse the section (HIG Sidebars; Messages has "Pinned" only when set, and none otherwise).
- Fix: render a header row for Pinned, Crews and Bots when more than one group is non-empty: 11 pt semibold `--text-3`, 24 pt tall, 8 pt left inset aligned with the avatar, chevron that appears on hover and rotates 90 degrees in 150 ms; store the collapsed state. Files: `R/components/Sidebar.tsx`, `R/liquid-sidebar.css`, `R/components/rail-bots.css`.
- Severity: medium. Effort: M.

### S-11 Drag to reorder gives no live reorder or insertion line
- Evidence: `R/components/Sidebar.tsx:70-71` uses HTML5 `draggable`, `onDragStart`, `onDragOver`, `onDrop` and a `startDrag(e, id)` ghost; the state is `over?.zone` and `rail-pins.over` only. `main-drag` and `html.dnd` (`R/styles.css:227-230`) work around the OS swallowing dragover.
- Native target: Finder and Mail sidebars show a thin accent insertion line (or a rounded rectangle when dropping into a group) and neighbouring rows part to make room; the drag image is the row itself at about 85 percent opacity.
- Fix: draw a 2 px accent line with a 6 px round cap at the insertion index, and set the drag image to the row snapshot. Keep zone logic. Files: `R/components/Sidebar.tsx`, `R/components/rail-bots.css`, `R/liquid-sidebar.css`.
- Severity: low. Effort: M.

### S-12 Window row is 40 px with no title or subtitle; the toolbar is HTML pills and tabs
- Evidence: `main/frame.ts:17` `TOP_RAIL_H = 40`; `R/components/toprail.css:2` `.top-rail { height: 40px; -webkit-app-region: drag }`; the chat name is a pill (`.tr-chat .chat-id { height: 28px; border: 0; background: var(--bg); border-radius ... }`, `toprail.css:19`). `main/window.ts` uses `titleBarStyle: 'hiddenInset'` (frame.ts:30) and no `setRepresentedFilename` or title.
- Native target: a unified toolbar is 52 pt tall (about 38 pt compact) with the traffic lights vertically centred, a window title (13 pt semibold) and an optional subtitle (11 pt secondary) next to or under it, and buttons grouped as 28 to 32 pt round or capsule items with 12 pt gaps (HIG Toolbars; Mail, Notes, Finder). Messages puts the name centred as a title.
- Fix: set `BrowserWindow.title` to the Bot name and subtitle (via `win.setTitle` and the document title) so Mission Control, Window menu and Cmd-` list the real names. Make the row height 52 (compact option 38) and keep the lights on its centre (`TRAFFIC_Y` follows `TOP_RAIL_H`); lay the chat pill out as a centred title plus subtitle (status, model) in text, not a button, with a 12 pt gap to the action group. Files: `main/frame.ts`, `main/window.ts`, `R/components/toprail.css`, `R/components/TopRail.tsx`, `R/ui/glass.css` (`--g-h-bar`).
- Severity: medium. Effort: L.

### S-13 Toolbar buttons are 28 px ghost icons with a bare focus ring
- Evidence: `R/components/toprail.css:31` `.tr-right .ui-btn { width: 28px; height: 28px; padding: 0 }`; `.ui-btn.sm { height: 28px }` (`R/ui/primitives.css:35`); glass round buttons are 30 px (`--g-round: 30px`, `R/ui/glass.css:27`).
- Native target: toolbar items are 28 pt (macOS 11 to 15, rounded rect on hover and press) or 34 to 36 pt round glass buttons in macOS 26, 8 pt apart, with a tooltip after a 1 s dwell and no persistent border, and grouped controls as a segmented capsule (HIG Toolbars).
- Fix: pick one: `--g-round` 34 in glass, 28 rounded-rect with 6 pt radius otherwise, and group related actions (Stage, files, terminal) into one capsule with hairline dividers rather than separate buttons. Files: `R/ui/glass.css`, `R/ui/primitives.css`, `R/components/toprail.css`.
- Severity: medium. Effort: S.

### S-14 Full screen: sidebar toggle and top rail keep non-native metrics
- Evidence: `R/lib/railHidden.ts:49` derives `data-fs` from `innerWidth === screen.width` as well as the main process `desktop:fullscreen` event (`main/window.ts:118-121`); `R/components/toprail.css:13` `.native-fs .top-rail ... .tr-chat .chat-id { display: none }` hides the chat pill in full screen; `R/styles.css:544` `html[data-mac]:not([data-fs]) .rail-div`.
- Native target: in full screen the toolbar slides in under the menu bar on reveal and keeps its height; the title stays; the sidebar keeps its width.
- Fix: use only the main-process event (drop the size comparison, which also fires on a screen-sized non-fullscreen window), leave the chat title visible in full screen, and remove the 76 px lead gap that was reserved for the lights. Files: `R/lib/railHidden.ts`, `R/components/toprail.css`, `R/styles.css`.
- Severity: low. Effort: S.

### S-15 Main panel is an inset 16 px card with an 8 px frame
- Evidence: `R/openbot.css:14-17` `.main { margin: 0 var(--s-2) var(--s-2); border-radius: var(--radius-panel); background: var(--bg); overflow: hidden; }` with `--radius-panel: 16px` (`R/styles.css:98`). Glass mode flattens it (`R/liquid-sidebar.css:11` `border-top-left-radius: 0`, hairline shadow).
- Native target: macOS 11 to 15 content fills the window edge to edge with a sidebar beside it and no rounded outer card; in macOS 26 the content area has concentric rounded corners tied to the window radius (about 10 to 16 pt) and a floating sidebar. A centre card with an 8 px gap on three sides is the Linear and Arc look.
- Fix: for glass off, drop the margin and the 16 px radius (square bottom corners, the OS rounds the window), keep the 1 px separator on the sidebar side; for glass on keep what exists. Files: `R/openbot.css`, `R/styles.css`, `R/liquid-sidebar.css`.
- Severity: medium. Effort: M.

### S-16 Transcript column 960 px; user bubble 70 percent with 16 radius, glass off
- Evidence: `R/styles.css:129` `--col-w: 960px`, `R/styles.css:635` `.transcript-col > :not(...) { max-width: var(--col-w) }`, `R/styles.css:2182` `.bubbles .bub > div { max-width: min(70%, var(--col-w)) }`, `--radius-bubble: 16px` (`R/styles.css:97`). Glass: `--gr-bubble` and 8 px by 16 px padding (`R/liquid-chat.css:56`).
- Native target: Messages bubbles are max about 75 percent of the column, radius about 18 pt, padding 7 by 12, with the tail only on the last bubble of a run, and system 13 to 15 pt text. Prose in Notes and Mail sits in a column of about 640 to 720 pt.
- Fix: cap the reading column at 720 for prose, keep code and tables to the 960 limit via the existing wide-block exception; set glass-off bubble radius 18 and padding 7 12; keep 15 pt inside the transcript only. Files: `R/styles.css`, `R/components/chat-fidelity.css`.
- Severity: low. Effort: S.

### S-17 Typing indicator is a bubble with ease-in-out bouncing dots
- Evidence: `R/styles.css:2375-2377` `.typing-bubble i { width: 6px; height: 6px; ... animation: typing-dot 1.2s ease-in-out infinite; }` with a 150 ms stagger.
- Native target: Messages shows three 8 pt grey dots in a bubble with the tail, that pulse in opacity and size in sequence (not hop), then the bubble shrinks away in about 250 ms.
- Fix: animate `opacity .3 to 1` and `scale .8 to 1` with a 1.2 s linear-ish loop, 8 px dots, and add the bubble tail; remove the vertical movement. Files: `R/styles.css`.
- Severity: low. Effort: S.

### S-18 Scroll edge effect exists only in glass mode
- Evidence: `R/liquid-chat.css:4-8` defines `.g-edge` strips under `html.glass:not(.glass-solid)`; glass-off uses the solid backing and fade (`R/styles.css:622,631`). Blur budget is 3 layers (spec section 0.4), so split-view panes that are not focused fall back (`html.glass .chat:not([data-focused]) .g-edge { display: none }`).
- Native target: in macOS 26 (Safari, Messages, Notes) a soft or hard scroll-edge effect sits under floating bars at every scroll view; in 11 to 15 a toolbar draws a hairline that appears only after the content scrolls under it.
- Fix: in glass-off, show a 1 px separator under the header only when `scrollTop > 0` (use `animation-timeline: scroll()` as `R/styles.css:2266` already does) and remove the 168 px bottom padding fade. Files: `R/styles.css`, `R/components/chat-fidelity.css`.
- Severity: medium. Effort: M.

### S-19 Composer is not Messages-like when glass is off
- Evidence: `R/components/composer-shell.css` and `.cshell` with a 15 px textarea; glass sets the capsule (`R/liquid-chat.css:30`, 15px/22px field). Buttons are 32 px (`R/styles.css:327`), the model, effort and context chips are always visible in glass-off (`.cshell-meta` shown only in glass focus rules, `R/liquid-chat.css:42`).
- Native target: Messages: a single-line capsule 30 to 36 pt that grows to about 6 lines, a round + at the left and a round send at the right, a 1 px separator, the send button hidden until there is text.
- Fix: share the glass layout between both modes (capsule with 1 px border instead of the glass rim) so glass is only the material. Show send only with text or while running (Stop). Files: `R/components/composer-shell.css`, `R/components/Composer.tsx`, `R/liquid-chat.css`.
- Severity: medium. Effort: M.

### S-20 Stage (inspector) has an on-hover divider and no clear toggle
- Evidence: `R/components/stage.css:9` `.stage-divider { width: var(--s-2); margin: 0 -4px; cursor: col-resize }`; `:10` `::after { width: 2px; background: var(--text-3); opacity: 0 }`; `:13-14` shows it at .6 opacity on hover. Toggle is Cmd-I (`appChords.ts` `stage: 'Mod+I'`) and an icon in the top rail. `R/components/Stage.tsx:194` clamps with `SIDE_MIN` and a ratio.
- Native target: an inspector (Xcode utility area, Keynote Format pane, Pages) sits at the right, 260 to 300 pt wide, with a hairline separator and a 6 to 8 pt hit zone that shows `col-resize` only at the seam, toggled by Cmd-Opt-0 in Xcode or a toolbar button that stays highlighted while open (Mail's Cmd-Shift-... style).
- Fix: replace the invisible divider with a 1 px `--separator` hairline and an 8 px transparent grab area; remember the width in points, not a ratio; keep Cmd-I but also add a View menu item with a checkmark state. Files: `R/components/stage.css`, `R/components/Stage.tsx`, `main/index.ts` (menu).
- Severity: medium. Effort: S.

### S-21 Dividers are 2 px accent bars on hover, not hairlines
- Evidence: `R/styles.css:1000-1008` `.splitter::after { background: transparent }`, `.splitter:hover::after, .splitter:active::after { background: var(--accent) }` with a 2 px width; `R/components/stage.css:10`, `R/plugins/claude-code/diff.css:64` `.cd-grip { width: 5px; cursor: col-resize }`, `R/plugins/claude-code/tab/view.css:90` `.fv-grip`.
- Native target: split views draw a 1 px divider (`separatorColor`, about 10 percent label in light and 15 percent in dark) at all times, with the resize cursor in a 6 to 8 pt zone around it; the divider does not change colour on hover.
- Fix: four dividers, one style: `--sep-w: 1px`, always visible except against a vibrancy sidebar, 8 px hit area, no accent on hover (accent only on keyboard focus). Files: `R/styles.css`, `R/components/stage.css`, `R/plugins/claude-code/diff.css`, `R/plugins/claude-code/tab/view.css`.
- Severity: medium. Effort: S.

### S-22 Coding views: session rows and hover trays behave like web cards
- Evidence: `R/plugins/claude-code/sessions/sessions.css:15-17` `.ss-acts` is an absolutely positioned tray at `opacity: 0`, shown on `:hover`/`:focus-within`, hiding the pin icon; rows are `height: auto; padding-block: var(--s-2)` buttons. `claude-code/tab/details.css:24` `.dp-row:active { transform: scale(0.97) }`.
- Native target: Xcode's navigator, Nova and Finder list rows are 20 to 24 pt, selected with the accent, with actions in the context menu and a trailing badge only; hover trays belong to Mail's swipe actions and Notes.
- Fix: rows 24 pt (diff file list, sessions, files), no scale on press, hover tray replaced by context-menu items plus keyboard shortcuts (Return to open, Cmd-Delete to remove). Files: `R/plugins/claude-code/sessions/sessions.css`, `R/plugins/claude-code/tab/view.css`, `details.css`, `Files.tsx`.
- Severity: low. Effort: M.

### S-23 Browser area: Chrome layout is right, hover and press feel is not
- Evidence: `R/components/toprail.css` tab strip: `.top-rail .bs-tab { flex: 0 1 240px; height: 28px; border-radius: 8px }`, `.bs-x { width: 24px }`; `R/components/browserstrip.css` has 6 `cursor: pointer`; omnibox `R/components/addressbar.css:70` lines with 2 `cursor: pointer` and a focus ring.
- Native target: Chrome on macOS: tab strip 34 to 41 pt, tab close 16 pt, address bar 28 to 34 pt with a 1 px focus ring in the accent, arrow cursors on tabs and toolbar, I-beam in the omnibox. Safari uses macOS materials; the decision keeps Chrome's metrics only.
- Fix: arrow cursor on chrome controls (S-04), focus ring on the omnibox as a 3 pt accent ring at 50 percent (S-33), tab hover without a pill border. Metrics stay. Files: `R/components/browserstrip.css`, `R/components/addressbar.css`, `R/components/toprail.css`.
- Severity: low. Effort: S.

### S-24 Settings: 80rem by 60rem centred modal, 240 px nav, 32 px nav rows
- Evidence: `R/styles.css:1423-1424` `.settings-modal { width: min(80rem, 100%); height: min(60rem, 100%); border-radius: var(--radius-lg); border: 1px solid var(--border); }`, `.settings-scrim { padding: var(--s-8) }`; `R/styles.css:127` `--set-nav-w: 240px; --set-content-w: 896px; --set-row-title: 14px`; `R/styles.css:1437` `.set-nav [role='tab'] { height: 32px; ... }`.
- Native target: System Settings (macOS 13+) is a window with a 215 pt sidebar of 28 pt icon rows (coloured rounded-square glyphs), and grouped inset list sections with 10 pt radius, 13 pt row titles, label left and control right, secondary text under, separators inset from the label. Preferences windows have a fixed width (about 668 pt) and a variable height, not a 1280 by 960 modal.
- Fix: keep T3's route and structure (decision), restyle: modal size min(900, 90 percent) by min(640, 90 percent), nav 215 px with 28 px rows and 20 px coloured icon squares (6 px radius), content sections as inset grouped lists with 10 px radius, 13 pt titles, rows 44 px with hairline separators. Files: `R/styles.css`, `R/pages/Settings*.tsx` (row layout), `R/ui/primitives.css`.
- Severity: medium. Effort: M.

### S-25 Command palette: 560 px, 52 px field, 38 px rows, underline focus
- Evidence: `R/styles.css:575-588` `.palette { width: min(560px, 100%); max-height: min(70vh, 480px); border: 1px solid var(--border-strong); border-radius: var(--radius-xl) }`, `.palette-input input { height: 52px; font-size: var(--fs-3) }`, `.palette-input:focus-within { box-shadow: inset 0 -2px 0 var(--text-2) }`, `.palette-list li { height: 38px }`, selected `li.sel { background: var(--surface-hover) }` (glass: accent fill, `R/liquid-overlay.css:19`).
- Native target: Spotlight is a 680 pt wide borderless glass panel; the field is 28 to 36 pt with a 22 pt query text and a magnifier, no underline or ring, results grouped by headed sections at 11 pt secondary, rows 36 pt with a 28 pt icon, selection in accent with rounded 8 pt corners, Return opens and Cmd-Return reveals.
- Fix: width 680, 22 pt field text, no bottom border or focus underline (Spotlight shows none), section headers, 36 px rows with icon tiles, selection with accent (both themes). Move vibrancy to a native sibling window if the blur budget is the limit. Files: `R/styles.css`, `R/liquid-overlay.css`, `R/components/Palette.tsx`.
- Severity: medium. Effort: S.

### S-26 Quick entry is a card with a blur filter; only glass mode gets vibrancy
- Evidence: `R/styles.css:1790` `.quick-card { border: 1px solid var(--border-strong); border-radius: var(--radius-bubble); background: color-mix(in srgb, var(--surface) 92%, transparent); -webkit-backdrop-filter: blur(24px) saturate(1.4) }`; `main/quick-entry.ts:24-30` glass: `vibrancy: 'popover', roundedCorners: true, hasShadow: true`; non-glass: `transparent: true, hasShadow: false` with a CSS blur that shows nothing (the window has no backdrop to blur).
- Native target: Spotlight and the Notes quick note use a native vibrancy panel with the OS corner and shadow.
- Fix: use the glass-branch window options for both modes (`vibrancy: 'popover'`, `roundedCorners`, OS shadow) and delete the CSS blur and the 1 px border. Files: `main/quick-entry.ts`, `R/styles.css`.
- Severity: low. Effort: S.

### S-27 Toasts: custom Sileo cards in the window
- Evidence: `R/lib/toast.tsx:4` `import { sileo, Toaster } from 'sileo'`; `R/styles.css:486-499` repositions to `bottom: var(--toast-lift)`, width 380 px, 20 px padding, 14 px description; `R/lib/toast.tsx:12` `clearComposers()` before each; `R/liquid-overlay.css:44` toast rim and shadow. Native notification helper exists (`main/notify.ts`).
- Native target: macOS has no in-window toasts. Transient state goes to a banner notification (UNUserNotification, via `Notification` in Electron) when the window is inactive, and to inline status (a sheet's footer, a row's badge, the toolbar's progress and subtitle like Xcode's activity viewer) when active. Errors that need action are sheets or alerts.
- Fix: route success and info to inline status (toolbar subtitle or a 2 s fading label near the control) and to a system notification when the window is not key; keep a visual toast only for errors and make it a 340 px, 13 pt, non-sliding card that does not bounce. Files: `R/lib/toast.tsx`, `R/lib/toastText.ts`, `main/notify.ts`, `R/styles.css`.
- Severity: medium. Effort: M.

### S-28 Menus and popovers: 32 px items, 208 px minimum, accent selection only in glass
- Evidence: `R/ui/primitives.css:71` `.ui-pop { min-width: 208px; padding: var(--s-2); border-radius: var(--radius-lg); border: 1px solid var(--overlay-border) }`; `:73` `.ui-menu-item { height: 32px; font-size: var(--t-13); border-radius: var(--radius-sm) }`; `:74` hover `var(--ui-hv)` (a grey), accent fill only under `html.glass` (`R/liquid-overlay.css:5`). 31 `onContextMenu` handlers in `R/` open these HTML menus (`grep -rn onContextMenu R --include=*.tsx`); native `Menu.popup` is used only for web pages (`main/webMenu.ts:113`).
- Native target: context and pop-up menus have 22 pt rows, 13 pt text, 4 pt padding, 5 to 6 pt row corner, accent blue (or `selectedContentBackgroundColor`) on hover with white text, system shadow, and open at the pointer with no animation except a 100 ms fade (HIG Menus). Context menus are NSMenu, not web drawn.
- Fix: for the 31 handlers, send items to a main-side `Menu.popup` via one IPC (`window.desktop.popupMenu(items)` returning the picked id); keep the HTML pop only for popovers with form content. For the remaining HTML menus: 24 px rows, 13 pt, 6 px radius, accent hover with white text in both modes. Files: `R/ui.tsx`, `R/ui/primitives.css`, `preload/*`, `main/ipc.ts`, 31 call sites in `R/components/*` and `R/plugins/*`.
- Severity: medium. Effort: M.

### S-29 Onboarding is a full-window web page with 24 px step bars
- Evidence: `R/components/onboarding/firstrun.css:2` `.setup-shell { position: fixed; inset: 0; z-index: 70; ... }`, `:12` `.setup-dots span { width: 24px; height: 4px; border-radius: 4px }`, `:7` `.setup-top { padding: 0 24px 0 88px }`, rows 12 px radius cards.
- Native target: first-run flows (Setup Assistant, Mail Add Account, Music welcome) are a centred sheet or window with a 64 to 128 pt icon, 28 pt title, 13 pt body, a primary default button at the bottom right and Back at the left, no step bars.
- Fix: restyle to a centred 480 pt sheet with Continue (default) and Back, a text step counter ("Step 2 of 4") in 11 pt secondary instead of the bars. Files: `R/components/onboarding/firstrun.css`, `R/components/onboarding/*.tsx`.
- Severity: low. Effort: M.

### S-30 Empty states use a tinted square icon
- Evidence: `R/styles.css:475-478` `.empty-icon { width: 44px; height: 44px; font-size: 22px; border-radius: var(--radius-lg); background: var(--surface-2) }`, `.empty-title { font-size: var(--fs-3); font-weight: 600 }`, `.empty-desc { max-width: 44ch }`.
- Native target: Mail, Notes and Finder show a 20 to 22 pt title in secondary label colour (no icon tile), such as "No Mailbox Selected" or "No Items", with an optional 13 pt hint; Reminders and Music use a large SF Symbol with no background.
- Fix: drop the tile fill, make the icon 32 px in `--text-3`, title 17 pt regular, description 13 pt `--text-3`. Files: `R/styles.css`.
- Severity: low. Effort: S.

### S-31 Press feedback squishes and bounces
- Evidence: `R/ui/glass.css:155` `.g-round:active { scale: .94 }`, `R/glass.css:63` `.rail-tile:active { scale: 0.94 }`, `:74` `.btn:active { scale: 0.97 }`, `R/plugins/claude-code/tab/details.css:24` `transform: scale(0.97)`, `R/components/rail-bots.css:9` `.crew-ava` `scale(1.08, .88)`, `R/plugins/avatar/avatar.css:5` `translateY(2px) scale(1.1, .86)`; bounce: `--spring-bouncy` (4.6 percent overshoot) used at `rail-bots.css:7`, `avatar.css:3`, `rail-sites.css:9`, `R/motion.css:109,124`; `avatar.css:6-7` `cubic-bezier(.3, 1.2, .5, 1)` over .62 s; 70 `@keyframes` in `R/styles.css`, including idle loops (`pb-bob`, `hop`, `breathe`, `pb-squish`) at multi-second periods.
- Native target: AppKit buttons darken on press with no scale; sidebar rows darken; transitions are 150 to 250 ms ease-in-out (`CAMediaTimingFunction.easeInEaseOut`) with no overshoot; springs appear only for sheet and pop-over appear and window zoom, and Dock-style bounce for notifications. Idle loops belong to progress indicators.
- Fix: remove `scale` on press (use a 10 percent darken), set `--spring: var(--ease-out)`, cap `--dur-spring` at 250 ms, keep the character animations (`pb-*`, avatar) only on the working or waiting state and cap the idle `breathe`. Files: `R/motion.css`, `R/glass.css`, `R/ui/glass.css`, `R/openbot.css`, `R/components/rail-bots.css`, `R/plugins/avatar/avatar.css`, `claude-code/tab/details.css`.
- Severity: medium. Effort: S.

### S-32 Controls are 32 px bordered web buttons, selects and inputs
- Evidence: `R/styles.css:324-333` `.btn { height: 32px; border: 1px solid var(--control-border); background: var(--surface-2); font-size: var(--fs-2); font-weight: 500 }`; `.ui-btn { height: 32px }` (`R/ui/primitives.css:31`); `R/styles.css:352-366` inputs and selects with custom borders and a 2 px `--info` focus; `.btn.primary` is ink or accent solid (`R/openbot.css:44-46`). No native checkbox, switch or radio sizes were found in a search for `role='switch'` styling.
- Native target: push button 22 pt (regular, 13 pt text, 6 pt radius, white fill and a 1 px bottom hairline, accent fill for the default button) or 28 pt capsule in macOS 26; checkbox 14 pt, radio 14 pt, switch 38 by 22 pt, popup button 22 pt with up and down chevrons, text field 22 pt with a rounded bezel (HIG Buttons, Toggles, Pop-up buttons).
- Fix: add a `--control-h: 24px` (22 on native look) for `.btn`, `.ui-btn`, `.input`, `.select`; popup selects get the double-chevron and 6 pt radius; build switch, checkbox and radio on `accent-color` or a 38 by 22 switch. Primary button uses the system accent (`systemPreferences.getAccentColor`) with white text, not ink. Files: `R/styles.css`, `R/ui/primitives.css`, `R/openbot.css`, `R/glass.css`, `R/pages/*`.
- Severity: high. Effort: M.

### S-33 Focus ring is a 2 px offset outline in --info or --text-2
- Evidence: `R/styles.css:213` `:focus-visible { outline: 2px solid var(--text-2); outline-offset: 2px; }`; `R/openbot.css:25-26` `input:focus-visible ... outline: 2px solid var(--info); outline-offset: -1px`; 103 `outline: 2px` declarations (`grep -rho 'outline: *2px' R`); `R/liquid-sidebar.css:26` `outline: 2px solid var(--info)`.
- Native target: the focus ring is a 3 pt ring in the accent colour at about 50 percent, hugging the control's bezel with a 0 offset, appearing for keyboard focus and always on text fields (HIG Focus and selection). Sidebar rows show a selection, not a ring.
- Fix: define `--focus-ring: 0 0 0 3px color-mix(in srgb, var(--accent-sys) 50%, transparent)`, apply with `box-shadow` instead of `outline` on controls and text fields; drop the ring on `rail-row` and `palette` rows. Files: `R/styles.css`, `R/openbot.css`, `R/liquid-sidebar.css`, `R/liquid-overlay.css`.
- Severity: medium. Effort: S.

### S-34 Links are underlined ink; macOS shows accent text
- Evidence: `R/openbot.css:25-27` `a:not([class]) { text-decoration: underline; text-decoration-color: color-mix(...) }`; `R/styles.css:206-207` `a { color: var(--accent); text-decoration: none; }`, `a:hover { text-decoration: underline; }`.
- Native target: links in Mail, Notes and Messages are accent-coloured with an underline only while pressed or on hover in some views; chrome links (Learn more) are accent without underline and with the pointing hand.
- Fix: make body links the system accent, underline on hover only. Files: `R/openbot.css`, `R/styles.css`.
- Severity: low. Effort: S.
