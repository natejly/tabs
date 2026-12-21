# P70 Downloads bubble, row and page (full)

Branch feat/parity-p70, built from origin/build (no earlier PR existed).

## Rows built
- chrome-visual-100: toolbar button shows only while a download runs, is unseen, or finished within the last hour; it leaves by itself (timer). Ring and dot kept.
- chrome-visual-101: bubble opens for 5 s on a new download (stays while hovered or pressed), 320 px wide, list scrolls past 450 px, header "Recent downloads" with "Show all".
- chrome-visual-102: row metrics (padding 8/20, 20 px icon, 8 px gap, 3 px bar, 24 px buttons); extracted to DownloadRowView, shared by bubble and page.
- chrome-behavior-090: icon pop animation (500 ms) plus the auto-open bubble.
- chrome-behavior-091: Pause/Resume (DownloadItem pause/resume), Cancel, Open, Show in Finder; menu: Open, Always open files of this type, Show in Finder, Cancel, Remove from list. "Always open" only for types on the existing open allowlist; opens after the quarantine mark.
- chrome-behavior-093: Downloads page as the `downloads` tab kind (search, grouped by day, Clear all, Open folder), chord Mod+Shift+J (appChords.ts `downloads`), History menu item "Downloads".
- chrome-behavior-094: "Ask where to save each file" (native Save panel via setSaveDialogOptions); a file saved elsewhere is opened/revealed against the folder the owner picked (entry.asked), never a path from the renderer.

## Left out
None.

## Settings
Settings > General > Browser > Downloads (registry id general.browser-downloads, scope mac): "Ask where to save each file" default off; list of auto-open types (default empty) with Remove. Device-local, kept in userData/download-prefs.json by main, since main reads it synchronously in will-download (same pattern as autofill).

## QA should check
- Real download: icon pops, bubble opens 5 s, hover keeps it, button vanishes an hour after the last download, reappears on the next.
- Pause/resume on a large file; Always open for a PDF; Ask-where-to-save with a non-Downloads folder, then Open, Show in Finder; Cancel in the Save panel lists nothing.
- Cmd+Shift+J from chat, from a web tab; in a coding tab it still opens the terminal view.
- Liquid Glass on: bubble and page use ui primitives only.

## Tests
src/test/downloads.test.ts: prefs, asked-folder resolution, button visibility, auto-open rule, page search/grouping. Test 11 ("Bot tab download is still cancelled") already fails on build (stale after Bot downloads landed), not touched.
Typecheck: desktop and protocol, only the existing ModelSelect.tsx(45) error.
