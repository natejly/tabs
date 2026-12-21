# Known platform limits (NM-061)

One entry per "reason 2" item: Electron 45 (Chromium 156) or macOS has no public API for it. A PR that leaves a part out under reason 2 links the entry here (`LIMITS.md#L-nn`) and adds a new entry if none fits. Each entry names the API, the workaround tried, and the result. Entries marked spike are confirmed by a spike in the owning package; if the spike succeeds the entry is deleted.

## L-01 Inner scrollers do not rubber-band
- Rows: NM-012 (and any scroller inside a page).
- API: none. Chromium's elastic overscroll applies to the root frame only; there is no CSS or Electron switch for inner scroll containers.
- Workaround tried: `overscroll-behavior` (controls chaining, not elasticity); a JS spring (rejected: fights native scrolling, breaks momentum).
- Result: inner scrollers stop dead at the end. Accepted.

## L-02 SF Symbols are not available to web content
- Rows: NM-025, any icon row.
- API: `nativeImage.createMenuSymbol` and `createFromNamedImage` produce images for native `Menu` items only. A DOM page cannot draw an SF Symbol and the font is not redistributable.
- Workaround: the bundled icon set drawn to the SF metrics; `Menu` items use the symbols.
- Result: icons in the DOM are look-alikes.

## L-03 System Text Replacement and smart quotes in plain Chromium fields
- Rows: NM-018 (REDTEAM RT-I2).
- API: the Substitutions roles act on the first-responder NSTextView; a Chromium text field is not one.
- Workaround: a delegated `input` handler on fields marked `data-text-replace` (composer and opt-in prose fields) applies the user's replacements; other fields get nothing.
- Result: smart quotes and replacements outside opt-in fields are not available. NM-C reads `NSUserDictionaryReplacementItems` with `systemPreferences.getUserDefault` (spike: the key is readable, `nmc-spikes.json` `defaults`).

## L-04 Spelling and Grammar panel and AutoFill menu roles; Transformations in the menu bar
- Rows: NM-016, NM-018 (REDTEAM RT-I1).
- API: `MenuItemConstructorOptions.role` in Electron 45.3.4 (`electron.d.ts:23422`) has no spelling-panel, transformation or autofill role, and a Chromium field is not an NSTextView, so a first-responder action does nothing.
- Workaround tried (NM-C spike, `shots/NM-C/after/nmc-spikes.json`, `insertTextUndo`): `webContents.insertText` over a selected range in a textarea replaces it and one `undo()` restores the original text, so undo grouping holds. Make Upper Case, Make Lower Case and Capitalize are therefore built in the context menu of the app's editable fields (the selection comes from `params.selectionText`, at most 1000 characters). The menu-bar Edit menu has no selection text, so it has no Transformations.
- Result: absent for good: the Spelling and Grammar panel, Show Spelling and Grammar, Correct Spelling Automatically, AutoFill, and Transformations in the menu bar. Hand-made Check Spelling While Typing, Substitutions, Speech and Emoji & Symbols are built.

## L-05 Traffic-light pitch
- Rows: NM-020 (REDTEAM RT-I3).
- API: `trafficLightPosition` and `setWindowButtonPosition` set the origin only; the 23 pt pitch between the buttons is fixed by AppKit.
- Workaround: record the measured pitch; place the origin so the first button sits at the HIG position.
- Result: pitch is whatever the OS draws. NM-D1 measured it on macOS 27.3 (`shots/NM-D1/before/chat-main__glass-light.png`, circles 14 pt at x 12 / 35 / 58): 23 pt, as the HIG says, so nothing is lost; `main/frame.ts` records it as `TRAFFIC_PITCH_26` and publishes the cluster width (60) to the page.

## L-06 Legacy scrollers ("Show scroll bars: Always")
- Rows: NM-012 (REDTEAM RT-I5). Spike in NM-S2.
- API: an argument-domain default may not flip `NSScroller.preferredScrollerStyle` for the test process.
- Workaround: layout-only acceptance (no reliance on overlay width).
- Result: if the spike fails the capture is device-untested; keep this entry.
- Spike (NM-S2, 2026-12-21, macOS 27.3, the repo's Electron): a throwaway window with an `overflow: scroll` div measured `offsetWidth - clientWidth` with no argument and with `-AppleShowScrollBars Always`: 0 in both. The argument does not flip the scroller style, so the legacy 17 pt scroller is device-untested; NM-S2's acceptance is layout only (`scrollbar-gutter: auto` panes keep their width).

## L-07 System Settings switch and slider drawing
- Rows: NM-009, NM-032.
- API: none for drawing AppKit controls into a page. `tools/hig-measure/ctl.swift` reports `fittingSize` and, with `cacheDisplay`, the drawn pixel size, not the drawing.
- Workaround: the HIG sizes plus the AppKit sizes; the look is compared by eye on the owner's Mac.
- Result: pixel-level likeness beyond the reported sizes is device-untested.

## L-08 Writing Tools outside `Menu.popup({frame})`
- Rows: NM-018.
- API: Writing Tools attaches to NSTextView and to `Menu.popup` with a frame; not to Chromium fields.
- Result: absent in page fields.

## L-09 The open `<select>` popup and native menus in a window capture
- Rows: NM-025, NM-031 (REDTEAM RT-I4).
- API: `screencapture -l <window id>` captures the window only; menus and popups are separate windows.
- Workaround: closed-control shots, template dumps (`capture.mjs --menu-dump`), DOM fallbacks.
- Result: open native menus are device-untested.

## L-10 Native window states that a headless capture cannot hold
- Rows: NM-005, NM-019, NM-021.
- API: the capture tool never focuses the app (`BOATHOUSE_NO_FOCUS=1`) and cannot synthesize a real title-bar double click or a trackpad swipe.
- Workaround: `--force-key=true|false` (`html[data-force-key]`), `--first-frame`, `--system-appearance` (a spike; recorded in the manifest as `_system-appearance`), synthetic events where they work.
- Result: key-window rendering and real gestures are device-untested.

## L-11 Window-menu items the system injects (Show Tab Bar, window list, Help search)
- Rows: NM-016 (REDTEAM RT-W2, RT-W3).
- API: AppKit adds the window list, Show Tab Bar and Merge All Windows to the Window and View menus, and the search field to Help, after `Menu.setApplicationMenu`; `Menu.getApplicationMenu()` does not contain them, and the run rules forbid capturing the menu bar.
- Workaround tried: `systemPreferences.setUserDefault('NSWindowAllowsAutomaticTabbing', 'boolean', false)` before the first window (read back false); the application menu never uses the `windowMenu` role.
- Result: whether Show Tab Bar is gone is device-untested.

## L-12 A hidden main window is not listed in the Window menu or Mission Control
- Rows: NM-019 item 6.
- API: `BrowserWindow.hide()` is `orderOut:`; AppKit lists only visible or minimized windows in the `window` role's list and in Mission Control, and Electron has no public API to list an ordered-out window.
- Workaround tried: `win.minimize()` instead of `hide()` would list it (and park it in the Dock), but then Cmd+W and the red button behave like the yellow one, which no Mac app does, and a minimized window keeps the Dock tile that hide-to-tray avoids. The capture cannot show Mission Control or the menu bar (run rules), so the choice is made from the AppKit rule, not a screenshot. The window comes back from the Dock icon (`activate`) and the tray.
- Result: kept `hide`; the closed window is reachable from the Dock and the tray, not from the Window menu. Device-untested.

