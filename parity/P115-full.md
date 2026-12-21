# P115 Sidebar: drag to resize and collapse, footer links, panel animation (full pass)

Branch feat/parity-p115 (no earlier PR existed). No T3 code was copied verbatim, so no new MIT notice.

## Rows built
- desktop-shell-20 (collapsible, resizable sidebar): drag handle on the sidebar edge (RailResizer, 220-480 px with Liquid Glass, 76-240 classic, width remembered per mode per computer); dragging 48 px past the minimum hides the sidebar; a thin handle at the window edge (RailEdge) brings it back by click or drag; double-click or Home resets, arrows step 16 px (Shift 64); Cmd+B toggle already existed (appChords sidebar/hidesidebar); title bar content shifts with the live width (--rail-live-w drives the window row and tab strip clearance, so the lights and toggle keep their room); under 720 px the sidebar becomes a sheet over the chat with a scrim, starts closed and closes on a pick.
- threads-projects-51 (sidebar chrome): footer links Pull requests, Issues and Usage next to Library and Settings, hideable per computer (right-click a link, or Settings > Appearance > Sidebar links); dropping files from Finder on a Bot or crew row opens its chat and attaches them to its composer.
- desktop-shell-21 (panel animation setting): Appearance "Panel animations", 0-400 ms, default 200. Drives --dur-panel and --dur-exit through --panel-ms. Reduced motion still wins (the reduced-motion block overrides the tokens).

## Rows left out
- threads-projects-51, Issues footer link: reason 4, P79 (Issues page) has no merged feat/parity-p79 PR. The link is built and appears as soon as a tab kind `issues` is registered (tabKindOf('issues')); its hide switch is already in Settings.

## Settings added
- panelAnimation (registry appearance.panel-animation): 0-400 integer, default 200, server validated and normalised.
- appearance.sidebar-links (per computer, localStorage): Pull requests, Issues, Usage switches, all shown by default.

## QA later
- Drag the sidebar edge in both Liquid Glass modes; drag far left to hide; use the left-edge handle to reopen; Cmd+B.
- Shrink the window under 720 px: sheet, scrim, closes on pick, comes back when widened.
- Drop a file from Finder on a Bot row and on a crew row (composer chip appears; also when the chat was not mounted yet).
- Panel animations at 0 and 400; macOS Reduce Motion still disables.
- Pull requests link needs a selected Bot; Usage opens Settings > Models usage.
- Not run: Electron, e2e, screenshots (QA skip).
