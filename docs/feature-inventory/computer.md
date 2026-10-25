# Computer / box / screen inventory (QA 2026-10-25)

| Status | PR# | Feature | How verified |
|---|---|---|---|
| ✅ | 182 | Computer tab opens on Screen, Terminal one click away | e2e/pr/computer-default-screen.spec.ts (large-dark, small-light) |
| ❌ | 186 | Screen legibility (quality 9, crisp canvas, zoom) | NOT in build: origin/screen-legibility (0b05fe4a) unmerged; its spec uses a nonexistent `app` fixture and `bot-row` testid |
| ✅ | 130/152 | Fullscreen permitted + exitable (Esc / Exit button) | e2e/pr/box-screen-qa.spec.ts; desktop screen.test.ts (escapeTarget) |
| ✅ | 147 | Library fullscreen viewer | e2e/pr/library-fullscreen.spec.ts |
| ✅ | 152/154 | Bot's computer card polls /box; reset/stop surface reason | box-screen-qa.spec.ts; server plugins/computer/*.test.ts (134 pass, 0 fail) |
| ✅ | 145/152 | Apple-container provision/wake/chown, image pin, recreate by ID | apple-container.test.ts, image-pin.test.ts, computer.test.ts |
| ✅ | 161/166 | Headed Chromium, browser liveness | box-chromium.test.ts, browser-up.test.ts |
| ✅ | 134 | Zero-terminal setup (runtime start/install) | setup.test.ts; desktop computer-settings.test.ts |
| ✅ | 169/181 | One screen per Bot | screen.test.ts, screenLink.test.ts |
| ⚠️ | 161/189 | Real container, node-pty live TUI, box dock | needs real runtime/Electron pty; not touched (shared state) |
| ⚠️ | 114 | Tailscale serve toggle | needs real tailscale |
