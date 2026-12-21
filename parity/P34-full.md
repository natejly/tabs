# P34 Zoom steps, indicator and persistence (full pass)

## Built
- chrome-behavior-019 / -086: zoom keys and levels step through Chrome's list (25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500) (shared/webZoom.ts, used by main/webZoom.ts).
- chrome-behavior-087: per-host zoom kept in web-zoom.json (data root), restored on navigation and dom-ready; the default level forgets the host; Bot tabs are never saved.
- chrome-behavior-088: percent chip in the toolbar (menu: Zoom in, Zoom out, Reset), shown only when the page differs from the default.
- chrome-behavior-089: Ctrl/Cmd+wheel through `zoom-changed`, trackpad pinch via setVisualZoomLevelLimits(1, 3).
- browser-preview-11: menu items (View > Actual Size / Zoom In / Zoom Out replace Electron's app-zoom roles; page menu Zoom in/out/Actual size) and the default zoom setting.

## Settings
- `browserZoom` (percent, default 100), Settings > Browser "Default page zoom" select (registry id general.browser-zoom).

## Left out
None.

## QA later
- Cmd+= / Cmd+- / Cmd+0 with a page focused and with the address bar focused; chip appears and Reset works.
- Zoom a site, quit, relaunch, reopen: level kept. Change the default in Settings: sites at the old default follow, zoomed sites keep theirs.
- Ctrl+wheel and trackpad pinch on a real page (Electron, unverified here).
- App UI no longer zooms with Cmd+=; the View menu items act on the front Browser tab only.
- Known failing tests also failing on origin/build: settingsRegistry, settingsFreeze, settingsPages.
