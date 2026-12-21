# Coding surfaces UI review

## C01 Floating Bot avatar tab overlaps the details panel's Shared-with row (major)
Surface: coding-details | Shot: small-light/coding-details.png

At 900x600 a clipped rounded tab holding the Bot avatar sits at x 1705-1800, y 850-990 (1800x1200 image, so 2x) and covers the right edge of the details panel beside the Shared-with chip and 'Hand to...' select. It is cut off by the window edge, so it reads as a rendering bug. Same in small-dark/coding-session-tab, small-dark/coding-sessions-panel and small-light/coding-session-tab; it is absent at 1600x1000.

Fix: Hide the edge tab whenever the details panel or the window is under ~1100 px wide, or reserve a gutter so it never overlaps panel content; give it a full visible shape (not a half-clipped pill).

Reference: Tabs rule: no overlapping chrome; HIG Layout (keep controls from colliding)

## C02 Details panel has no surface in dark: same #202020 as the page (major)
Surface: coding-details | Shot: large-dark/coding-details.png

Sampled pixels: panel background (32,32,32) equals the pane behind it (32,32,32) at (2900,300), (3000,1100) and (1500,500). The light card is #f0eee9 on #fff with a visible rounded edge; the dark one has no edge, no divider between Goal / Mac / main / More, and the 'Throwaway home' chip loses its border. The sections run together.

Fix: Give the dark panel a distinct fill (about #2a2a2a, +8 L) or a 1px rgba(255,255,255,.08) hairline, restore the section dividers and the chip border in dark.

Reference: HIG Materials (separate layers); Tabs REFERENCE light/dark parity

## C03 Details panel is an opaque card, not frosted glass, and ends mid-height (polish)
Surface: coding-details | Shot: large-light/coding-session-tab.png

The right panel is a flat #f0eee9 rounded card (x 1966-2388, y 80-806 of 2420 px) with no blur or translucency, and stops at 53% of the window height, leaving a blank column under it. Owner direction is frosted glass in every theme; T3's right panel runs full height and is a tabbed surface.

Fix: Make the panel a full-height sidebar material (NSVisualEffect sidebar style, translucent with vibrancy) attached to the window edge, not a floating card; keep content layer opaque.

Reference: apple-glass.md section 1 (layering); T3 desktop-shell-11/12

## C04 Details rows are misaligned and inconsistent in weight (minor)
Surface: coding-details | Shot: large-light/coding-session-tab.png

'Goal' and 'No goal' start at x=1994, but 'Set goal' is at x=2002, 8 px (4 px at 1x) in. 'Set goal' is full-black medium text with no button shape, while 'Fork session' and 'Mac' are lighter rows with icons. 'Hand to...' is the only control with a hard 1px black outline; the chip above it has a pale outline. Three styles for the same kind of row.

Fix: Align 'Set goal' to the 1994 text edge, give it an icon or tertiary-button style; use one control style (border rgba(0,0,0,.15), 8px radius) for the select and the chip.

Reference: Tabs ui-rules (one control style); HIG Buttons

## C05 Inactive tab and secondary text contrast is low in dark (minor)
Surface: coding-details | Shot: small-dark/coding-details.png

The inactive 'Coding' tab label is grey (about #8c8c8c) on the tab strip (102,102,102), roughly 2:1. The titlebar strip itself is mid-grey #666 against a #202020 pane, a harsh jump; the unselected tab has no glass or hover affordance.

Fix: Raise inactive label to at least 4.5:1 (about #e6e6e6 at 70% on the strip) or darken the strip to match a dark window material (#2b2b2b with blur).

Reference: WCAG 1.4.3; apple-glass.md Dark Mode (S12)

## C06 Active tab has a heavy black top rule (polish)
Surface: coding-session-tab | Shot: large-light/coding-session-tab.png

The active 'Survey map' tab carries a 2px near-black arc along its top edge (white in dark). Chrome's selected tab has no outline: it is distinguished by fill merging into the toolbar. The black rule is the heaviest stroke in the window.

Fix: Remove the top rule; use a 1px low-contrast outline or just the lighter fill that merges with the content area as in Chrome.

Reference: chrome-visual.spec (selected tab merges with toolbar)

## C07 Empty timeline is one grey sentence with no structure (minor)
Surface: coding-session-tab | Shot: large-light/coding-session-tab.png

Timeline shows only 'Nothing yet. It starts writing here.' at top-left, 15 px grey, with the composer 1100 px below. No icon, no suggestion row, no repo/branch header, and its left edge (x=1108) does not match the title 'Survey map' (x=1114). T3 shows a centred empty thread with context.

Fix: Centre an empty state (icon, one line, 2-3 starter prompts or the working directory), and align its left edge to the title.

Reference: T3 composer-chat inventory (empty thread); Tabs ui-rules empty states

## C08 Header toolbar mixes text buttons and tiny icons with no state (minor)
Surface: coding-session-tab | Shot: large-light/coding-session-tab.png

Right of the title: 'Diff' and 'Files' are text, then a terminal glyph about 16 px and an info glyph about 20 px. Sizes differ, none shows an active/pressed state (terminal is open in coding-terminal-dock but its icon looks identical), and there are no tooltips or shortcut hints visible. Terminal glyph is also far smaller than the info glyph.

Fix: Use one 18 px icon set with labels as tooltips (Diff, Files, Terminal, Details) and an accent fill when the panel is open; show Cmd+J style shortcuts in the tooltip.

Reference: T3 desktop-shell-12 (panel layout toggles with shortcut tooltips)

## C09 Titlebar uses three overlapping rows; Bot pill floats top-right (minor)
Surface: coding-session-tab | Shot: small-light/coding-session-tab.png

At 900 wide the Bot pill 'Throwaway' (x 1465-1700) sits in the tab strip beside a single icon, while the left strip has sidebar toggle, Coding tab, Survey map tab and '+'. The pill is in the same row as tabs but is not a tab; its meaning is unclear and the window controls row is 80px tall for 40px content.

Fix: Move Bot identity into the content header or the sidebar; keep the tab strip for tabs only, 36-40 px high.

Reference: chrome-visual.spec (tab strip contents)

## C10 Composer send button changes colour with the Bot and looks disabled (minor)
Surface: coding-session-tab | Shot: small-light/coding-session-tab.png

The send button is a Bot-tinted disc (pink at (1115,592) 900x600, blue large-light, olive in dark) with a pale arrow. Tint at about 25% alpha gives the arrow roughly 1.6:1 contrast, so it reads as disabled even when it would send; it also borrows the Bot colour in the Claude Code pane.

Fix: Use one accent for send, solid fill with a white arrow when enabled, a neutral 40% grey when empty.

Reference: HIG Buttons; WCAG 1.4.11 non-text contrast

## C11 Chat and coding panes use different dark greys with no divider (polish)
Surface: coding-session-tab | Shot: large-dark/coding-session-tab.png

Left Throwaway pane is (21,21,21), right coding pane (32,32,32); the only separation is the step in colour. The composers are also different widths and sit at identical y, so the pair looks like two apps tiled side by side. In light they are both white.

Fix: Same base fill for both panes plus a 1px hairline split (or glass sidebar for the Bot chat); keep composer widths in sync.

Reference: Tabs REFERENCE light/dark parity

## C12 Terminal dock has no header, tabs, close or split controls (major)
Surface: coding-terminal-dock | Shot: large-light/coding-terminal-dock.png

The terminal is a bare block starting at y=1107 with a 1px top line. No title strip, no new/split/close buttons, no shell name or cwd, so the user cannot close or add a terminal except through the toolbar icon. The first line '/repo/wt' is also repeated at every prompt, which looks like stub output.

Fix: Add a 28-32 px terminal strip with tab names, + / split / close, and drag handle to resize; show the resize grip on the top edge.

Reference: T3 terminal-files inventory (terminal drawer tabs, splits, close); desktop-shell-12 (Cmd+J toggle)

## C13 Terminal text runs larger than UI text and touches the pane edge (minor)
Surface: coding-terminal-dock | Shot: small-dark/coding-terminal-dock.png

Terminal text sits at x=192 (the pane left edge is 168), a 24 px (12 px at 1x) inset against 40 px used by the composer; line pitch is 36 px at 2x i.e. 18px line height, about 14 px mono, above T3's default terminal 12 px. The terminal is also a different black (23,23,23) from the pane (30,30,30), producing an inner box with 16 px margins in dark but a flush full-bleed block in light.

Fix: Inset 16 px to match the composer, use 12-13 px mono, and use one treatment (inner box or full-bleed) for both themes.

Reference: T3 settings-misc-18 (terminal font 12 default)

## C14 Terminal dock steals the timeline and squeezes the composer (minor)
Surface: coding-terminal-dock | Shot: large-dark/coding-terminal-dock.png

With the dock open the timeline shrinks to a 370 px strip (y 135-950) and the composer jumps from y 1345 to y 953, but the terminal is a fixed 50% of height with no visible splitter. The composer floats mid-window between two panes of equal weight.

Fix: Show a draggable splitter with a grip; default dock height 30-35%; keep the composer pinned above the dock.

Reference: T3 desktop-shell-12 (terminal drawer)

## C15 New-session header repeats the machine name and truncates its state (major)
Surface: coding-sessions-panel | Shot: small-dark/coding-sessions-panel.png

Breadcrumb 'No Repo > Nates-MacBook-Pro-645.local >' and the select below say the same machine; the select text is cut at 'Nates-MacBook-Pro-645.local · Mac · onli…' (x 1537 of 1610) so the online state, the only useful part, is lost. The select is right-aligned under the breadcrumb, off the composer's left edge (x=336).

Fix: Show the machine once; shorten the label to 'This Mac' with a status dot; left-align the controls with the composer.

Reference: T3 remote-devices inventory (environment picker); Tabs ui-rules truncation

## C16 Recent list: weak row fill, misaligned labels and unequal action styles (minor)
Surface: coding-sessions-panel | Shot: large-light/coding-sessions-panel.png

The row fill (240,238,233) on white has about 1.1:1 contrast and no border or hover cue. 'Today' starts at x=1274 while 'Recent' and the row start at 1262. 'Search' is grey plain text and 'Import' is black plain text; neither looks clickable. The status dot is grey for 'Done' and meaningless; no repo name or diff stat.

Fix: Align labels to the row edge; make Search a search field (T3 style) and Import a text button of the same weight; use a green/amber/red status dot and add repo plus +/- counts.

Reference: T3 threads-projects inventory (thread rows with status); HIG Search fields

## C17 New-session composer is generic and its disabled send is nearly invisible (minor)
Surface: coding-sessions-panel | Shot: large-light/coding-sessions-panel.png

Placeholder 'Plan, Build, / for skills, @ for context' is fine, but the toolbar offers a bare '+', 'Claude Code >' (not obviously a model/agent picker) and a padlock 'Act on its own' with no model or effort. Send disc (221,219,216) with grey arrow is about 1.3:1. Input is 2px thick dark outline in light (focus ring while idle).

Fix: Show agent, model and effort as chips; drop the idle dark focus ring; give the disabled send a visible but dim fill.

Reference: T3 composer-chat inventory (provider/model picker, runtime mode)

## C18 Distance from the target: flat opaque surfaces, no glass, no sidebar material (polish)
Surface: coding-sessions-panel | Shot: large-dark/coding-sessions-panel.png

Across all four coding surfaces every pane is an opaque fill; the Bot rail, tab strip and details panel use plain greys (#666 strip in dark, #f6f6f2 in light) with no translucency or vibrancy. The window reads as a web page, not a macOS 26 window.

Fix: Apply sidebar and titlebar materials (NSVisualEffectView) to the rail, tab strip and details panel; keep timeline, diff and terminal opaque as the content layer.

Reference: apple-glass.md section 1 and Toolbars/Sidebars; owner direction

## C19 Rail avatar list is cut off at the top (minor)
Surface: coding-details | Shot: large-dark/coding-details.png

The first avatar in the left rail is clipped by the tab strip (a sliver at y 55-62 in light, partly hidden in small shots at y 80-120); the rail scrolls under the titlebar with no fade, so shapes look cropped. The rail also uses ~90 px columns for 56 px items.

Fix: Add a top inset or a scroll-edge fade under the titlebar; keep first item fully visible at scroll 0.

Reference: HIG Sidebars (scroll edge); Tabs REFERENCE spacing

## C20 Details panel takes 31% width at 900 px and hides the diff/files (minor)
Surface: coding-details | Shot: small-dark/coding-details.png

At 900x600 the panel (x 1200-1760 of 1800) leaves a 1000 px (500 px at 1x) timeline; the chat pane disappears entirely, and the panel has no close control or collapse state visible.

Fix: Make details an overlay popover below ~1000 px (as T3 does) with a visible close button.

Reference: T3 desktop-shell-12 (inline or popover details)

## C21 Diff, Files and terminal never open as a right-panel tab (major)
Surface: coding-session-tab | Shot: small-dark/coding-details.png

Diff and Files are only toolbar words; there is no tab strip for Diff, Files, Terminal, Browser in the pane, and no sign of the Diff/Files surfaces in any shot, so the timeline cannot show a changes view next to the chat as T3 does.

Fix: Add a right-panel tab strip (Diff, Files, Terminal, Browser) with + menu; remember open tabs per session.

Reference: T3 desktop-shell-11, git-review inventory, terminal-files inventory

## Keep
- Rounded composer with plus, mode, model and effort in one row
- Details rows with consistent leading icons and chevrons
- Characterful Bot avatars in the rail
- Single-line status text 'Done . r1 . main . 3m ago' on session rows
- Light-mode section dividers and card radius in the details panel
- Block cursor and monospace terminal text legible in both themes
