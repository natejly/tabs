## NM-A2: key-window state, system time format, Reduce Transparency and Increase Contrast

Rows: NM-005, NM-059, NM-060. Shots: `audit-1219/native-mac/shots/NM-A2/before` (unfocused, as origin/build ships) and `shots/NM-A2/after/{key,inactive,reduce-transparency,increase-contrast}` (probe JSON `nma2-probe__<variant>.json` in each).

### Rows built
- **NM-005.** `html.inactive` (App.tsx, `lib/windowState.ts`) follows main's BrowserWindow focus/blur (`desktop:windowKey`, sent from `main/systemPrefs.ts`, so a focused `<webview>` does not grey the window) and the capture hook `html[data-force-key]`. Tokens `--sel-fg`, `--sel-fg-inactive`, `--ctl-accent`, `--ctl-accent-off`, `--sel-text-bg-inactive`. Key: selection is `--sel-bg` with white text; inactive: `--sel-bg-inactive` grey with normal text, `--accent` goes grey (default buttons, checked controls, switches), no focus ring, no backdrop blur, grey `::selection`, caret dims. Selected rows moved to `--sel-*`: `.rail-row.active` (solid and glass), settings nav tab, palette row (solid and glass), `.doc-list li.on/.selected`, `.ftree-row.on`, `.lib-row[aria-current]`, `.wf-file`, `.fd-list`, session card, pane row. Evidence: before/chat-main__glass-light.png (blue row while unfocused) vs after/inactive/chat-main__glass-light.png (grey), after/key/chat-main__glass-dark.png (blue); probe: active row bg `rgb(220,220,220)` inactive, `rgb(0,113,237)` key; after/inactive/settings-general__glass-dark.png.
- **NM-059.** `main/systemPrefs.ts` publishes `hour12` (`AppleICUForce24HourTime`/`AppleICUForce12HourTime`) and `app.getPreferredSystemLanguages()[0]` on `desktop:systemLook`. `lib/timeFormat.ts` (the existing helper that owns the Time format setting) now follows them under "System", with `clock`, `dayText`, `localZone`; `lib/format.ts` gains `formatDay` (Messages style); `railTime` (sidebar rows) no longer hard-codes 12-hour. 28 renderer files moved off raw `toLocale*String`/`DateTimeFormat`. Guard G-23 is at zero (a parser or lookup says `nm-time-ok`; `timeFormat.ts` joins the allowed helper files).
- **NM-060.** One `prefers-reduced-transparency` block in `ui/glass.css` (opaque `--glass-*`/`--material-*`, `backdrop-filter: none` for every blurring selector, mirrored for `html.glass-solid`); the per-file rules in glass.css, toprail.css, steerplan.css and liquid-overlay.css are gone. Increase Contrast sets `--border`, `--border-strong`, `--sys-separator`, glass keylines to the full label colour (media query and `html.hi-contrast`). G-24 now counts blurs not listed in the block and is at zero. Evidence: after/reduce-transparency probe `mediaRT: true`, `backdropFilters: []` (key run lists two `.g-edge` blurs); after/increase-contrast probe `--border: #000000d8`.

### Left out
- Region first weekday (calendar week start): the row's target text names only the 12/24-hour default and system languages; no change made.
- Tab selection stays Chrome-style (browser area keeps Chrome metrics). The icon-rail tile keeps its Bot tint while key and goes grey when inactive (design call, NM-G1 rebuilds the sidebar).

### Spikes
- `Emulation.setEmulatedMedia` for `prefers-reduced-transparency` and `prefers-contrast`: works (probe `mediaRT`/`mediaContrast` true, blurs none).
- Renderer focus events with a focused guest: not needed, state comes from BrowserWindow events in main. Not verified on device with a real click (the capture never takes focus).
- `AppleICUForce24HourTime` readable as boolean: yes (false on this Mac, unset), the 24-hour-on case is unit-tested only.

### Settings added
None.

### Tests
New: `timeFormat.test.ts`, `selectedRows.test.ts`. Updated on purpose: `railTime.test.ts` (ICU narrow space), `design-tokens.test.ts` "glass is gated" skips the NM-060 block. Guard baselines lowered (G-23 and G-24 to zero). Typecheck clean (desktop, protocol). Full desktop suite: 19 of the files I compared fail identically on clean origin/build (design-tokens 4, uiRatchet 3, design-qa 2, settings/chords etc.). `pnpm ui:ref` run. `capture.mjs` gained `--a2-probe`.

Round 2: merged origin/build, desktop typecheck clean, suite 2689 of 2721 pass; the 32 failures are build-drift (stage.css font counts, uiRatchet, appChords registry, locale keys, unresolved imports) in lines this branch does not touch. After shots re-captured from the merged build in `shots/NM-A2/after/{key,inactive,reduce-transparency,increase-contrast}`.

Round 3: formatTime12 (schedule and quiet-hours times) now follows the region default like every other clock; a system 12/24-hour or region change re-renders the app so times on screen update live (via a subscribed store in lib/timeFormat.ts). Also a behaviour change: calendar day labels (calgrid) now follow the locale instead of fixed en-US.

### QA should check
Switch the Mac window between key and inactive (click another app): sidebar row, settings nav, palette, switches turn grey; click into a Browser tab webview and confirm the sidebar stays blue. Flip System Settings > Date & Time 24-hour and see sidebar times change. Turn on Reduce Transparency and Increase Contrast live.

Native-Mac track; design review and the full QA round run before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
