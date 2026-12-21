# LG-TABS after-r5 shot manifest (head 37c1c533b, merged tree = origin/build, which had no new commits)

Variants per surface: glass (light and dark: file suffix `-light` / `-dark`), reduce-transparency (glass-solid class), increase-contrast (hi-contrast class), solid (glass off, `solid-light` / `solid-dark`).
All Playwright shots are strip clips of the real app (large window); `native/` are real window captures. Probes (computed skin of the selected tab per variant) are in `lg-tabs-surfaces/manifest.jsonl`.

| folder | surfaces | variants | made by |
|---|---|---|---|
| lg-tabs-surfaces/ | browser-loading-audio (pinned, audio, loading, selected), browser-focus (keyboard focus on the selected tab), tab-group, group-bubble (notice over the strip), bot-editor-sections, office-sheet-tabs, sheet-tabs-probe (injected identical markup; see spec), terminal-tabs | glass, reduce-transparency, increase-contrast, solid, each in light and dark | e2e/pr/feat-lg-tabs-surfaces.spec.ts |
| lg-tabs/ | browser glass and 30-tab overflow | glass, light and dark | e2e/pr/feat-lg-tabs.spec.ts |
| lg-tabs-small/ | 760x480 window, pinned, overflow | glass, reduce-transparency, increase-contrast, light and dark | e2e/pr/feat-lg-tabs-small.spec.ts |
| tabstrip-chrome/ | strip chips | light and dark | e2e/pr/feat-tabstrip-chrome.spec.ts (the spec fails in this environment, see the spec file; the shot is from before its failing assertion) |
| native/ | browser, browser-narrow, browser-tab-menu, stage-details | glass-light, glass-dark, solid-light, solid-dark (browser-narrow and browser-tab-menu: glass only) | native-mac/tools/capture.mjs (port 46112) |

Not shot, and why: split pair `.bs-group` (no short route to a split in the harness; CSS unit test only); `.sheet-tabs` real SheetView (needs a file with two or more sheets that does not open in the Office editor; probe of identical markup instead). Loading tab in glass-light: the spinner had ended by the shot; the dark shots show it.
