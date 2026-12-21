# P90 Browser screen recording (owner and Bot): full pass

Rows built: browser-preview-35 (owner recording), browser-preview-46 (Bot recording). Rows left out: none.

## Built
- browser-preview-35: the owner records a Browser tab. "Record screen" / "Stop recording" in the tab menu, and Shift-click "Capture screenshot" records instead. MP4 (H.264) when Chromium can write it, else WebM, 30 or 60 fps (setting). Optional overlays (setting, off by default): pressed keys as chips (never from a password field, checked in main when the key lands) and a ripple at mouse presses. The finished file goes to browser-artifacts (retention follows "Keep page captures for"), its path is copied, and the toast offers "Attach to chat" (composer-add-files) or Reveal. Stops itself at 50 MiB (saved, flagged truncated) and when the page disappears.
- browser-preview-46: Bot actions `recording_start` / `recording_stop` on boathouse_browser. Start/stop go server -> relay -> main (Boathouse.recStart/recStop) -> the renderer recorder; stop returns the local path, size and seconds. A cursor is drawn on the video gliding to each click target (from the existing act events). Own tabs only (refused on a handed owner tab), judged like screenshot.
- Capture path: main captures JPEG frames (capturePage) of any webview of the main window; the renderer encodes with MediaRecorder. No ffmpeg dependency.

## Settings added
- browserRecordingFps: 30 | 60, default 30 (select).
- browserRecordingOverlays: boolean, default false (switch). Both on the Browser settings page.

## Left out
None.

## QA should check (live, unverified)
- MP4 actually written by Electron 45 MediaRecorder (else WebM fallback); the file plays.
- Frame rate on a heavy page (frames come from capturePage in a loop, so 60 fps is a ceiling, not a promise).
- Overlays: key chips, ripple position at non-100% zoom, nothing drawn from a password field.
- Bot recording on a hidden (off-screen) Bot tab; recording_stop after navigation; cursor glide timing.
- Shift-click on the menu item records (uses window.event.shiftKey).
- Pre-existing: PrDetail.tsx parse error and ModelSelect/cli-chat typecheck errors are on origin/build, not from this branch.
