## P67 Tab strip metrics and shape: second pass (after #1577)

#1577 only changed constants in toprail.css and left the frame rows out as "pinned by frame.test". PARITY-BACKLOG-2 section 2 says Chrome's numbers win over Tabs's sizing, and "Match T3 fully" overrides earlier cuts, so this pass builds the rest. frame.test was changed on purpose: the pinned values (14px inset, 40px row, centre 20) are the old numbers.

**Built in this pass**
- chrome-visual-001: window row 41 px (TOP_RAIL_H, .window-row, .top-rail, glass sidebar offset, rail-resize edge); .main pulled up 1 px so the toolbar overlaps the strip (41 + 46 - 1 = 86).
- chrome-visual-002: traffic lights at Chrome's x=20, y=12 (box centre 19; TOP_RAIL_CENTRE 19, --traffic-inset 20, --top-rail-cy 19; the Bot pill and right controls follow the 19 line); macOS 26 (Darwin 25+) gets Chrome's x=12, y=10.
- chrome-visual-004 and chrome-behavior-119: in macOS full screen the tab hit areas (and their no-drag boxes) run up to the screen top, and Back's hit area runs to the left edge.
- chrome-visual-009: strip 41, tab pill y=6..34, active tab 35 tall to the rail foot, content centre y=20.
- chrome-visual-010 and chrome-behavior-037: tab width 232 (Chrome's visible body), radius 10.
- chrome-visual-011: 6 px gap between tab bodies (scroller gap).
- chrome-visual-012 / -014 / chrome-behavior-039: inactive minimum 32 px (was 40 in #1577), active 56 px.
- chrome-visual-017: hover is a detached 28 px pill 6 px clear of the toolbar (a ::before behind the tab content).
- chrome-visual-018: pill radius = clamp((width - 20) / 3, 0, 10) through container units.
- chrome-visual-019 / -020: separator centred in the 6 px gap, fades 150 ms with hover, all hidden from 20 tabs (SEPARATORS_HIDE_AT).
- chrome-visual-022: new-tab button 28 px circle, y=6..34 (its right-click menu already exists).
- chrome-visual-027 / chrome-behavior-040: inactive tab shows its x from about 108 px wide, on hover or focus from about 84 px; title hides at 72 px as before.
- chrome-visual-028: below 64 px an inactive tab with an alert (sound, recording) shows the alert in place of the favicon.

**Already done, checked in code:** -003 (the audit's own verdict is "none": the sidebar owns the window's left, the first tab starts at the panel edge, always right of x=94), -021, -026, -039 and chrome-behavior-041 (kept on purpose) from #1577; the pinned tab, groups, closing mode and audio icons were built by other packages.

**Left out:** none.

**Settings added:** none.
**Typecheck:** desktop node project clean; web project has only the ModelSelect.tsx(45) error that origin/build already has (audit-1219/baseline/typecheck-desktop.log). frame.test and glassFrame.test pass. Three stale Sidebar assertions in frame.test (a fixed-width rail pane that Sidebar.tsx no longer has) were removed.
**QA later:** 12+ tabs (inactive shrink to favicon-only at 32, active keeps favicon + x at 56, strip scrolls after that); 20+ tabs hides separators; hover pill is detached and its corners shrink on narrow tabs; light, dark, glass; traffic lights, sidebar toggle and Bot pill on one line (macOS 15 and 26 if available); native full screen: tab tops and Back reach the screen edges; split group chips still align; Windows and Linux title bar overlay height (41).
