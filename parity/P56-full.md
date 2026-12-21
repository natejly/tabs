## P56 Device toolbar and capture (rest, after #1583)

**Rows built in this pass**
- browser-preview-13: 6 more presets (17 total, as T3), typed width and height inputs (240-3840 x 240-2160), aspect-ratio lock, arrow-key resize on the grip (10 px, 50 with Shift), default device from Settings for new tabs.
- browser-preview-12: default appearance setting applied to a new tab on its first dom-ready (the tab menu override from #1583 stays).
- browser-preview-34: toast now has Reveal, Copy path and Attach to chat (puts the PNG on the Bot's composer); path is no longer copied silently.
- browser-preview-55: retention is a setting (1 to 365 days, default 30) passed to each capture.

**Left out**
- browser-preview-13 "other clients see the same size": reason 2, Tabs has no second client that renders an owner web tab (clients/ holds only the macOS helper and the retired extension), so there is nothing to show the size to; the Bot's own `resize` action is unchanged.

**Settings added (Settings > General > Browser, registry rows general.browser-device / browser-appearance / browser-artifacts-days)**
- browserDevice: "fill" (preset name otherwise)
- browserAppearance: "system"
- browserArtifactsAfterDays: 30

**Tests:** devicebar.test.ts (presets, nudge, aspect lock); registry count assertions in settings-registry.test.ts raised on purpose (+3 rows; the count was already stale by 1 and 3 on build).

**QA later (live, Electron)**
- Typed W/H, lock, grip arrows; default device opens the bar on a new tab.
- Default appearance on a new tab; no clash with a handed-over tab's relay debugger.
- Toast buttons: Copy path, Attach to chat lands an image in the Bot composer, Reveal.
- Retention prunes old PNGs after the setting is lowered.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
