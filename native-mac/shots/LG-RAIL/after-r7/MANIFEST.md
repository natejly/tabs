# LG-RAIL round 7: native capture-tool shots, before and after

Tool: native-mac/tools/capture.mjs (real window captures, `screencapture -l`), `--only chat-main,chat-main-narrow`.

- **Before:** origin/build `bbd7b0f67` (worktree wt.noindex/lg-rail-before, built with tools/build.sh). Shots in `../before-r7/`.
- **After:** feat/lg-rail with origin/build `bbd7b0f67` merged in (merge commit `b3517e401`) plus the round 7 fix commit. Shots in `../after-r7/`.
- Ports: before 46112 (site 46162), after 46114 (site 46164). Data roots: fresh `nm-capture-*` folders. Never port 4000.
- Seed: the tool's own seed (six Bots, a crew, the Atlas transcript with a pending approval). The tool picks each Bot's avatar at random per data root, so the faces and colours differ between runs and between before and after; the structure and the Bot count do not.
- Folder per run: `<size>-<notice>-<kind>`: size `default` (1600x1000 tool default) or `760x480` (`--size 760x480`); notice `plain` or `notice` (`--force-pressure`, a made-up "Low on memory" answer for /api/health/pressure); kind `variants` (glass-light, glass-dark, solid-light, solid-dark), `contrast` (glass-dark, `--increase-contrast`), `transparency` (glass-dark, `--reduce-transparency`). 12 runs per side, all exit 0.
- Contact sheets (2x2, made with Playwright from the PNGs): `<side>-r7/sheets/<side>-<size>-<notice>-<set>.png`, set = `chat-main`, `chat-main-narrow`, `a11y` (Increase Contrast and Reduce Transparency, both surfaces). 12 per side. I opened all 24 with the Read tool.
- The tool shoots `chat-main-narrow` (the 900x600 surface) only in glass-light and glass-dark, so the solid cells of those sheets say "not captured"; that is the tool, not a failure. `_failed/` folders hold only a console.log.

## What I saw (after)

- 760x480 with the notice, glass-light, glass-dark, solid-light, solid-dark (`after-760x480-notice-chat-main`): the Bot list ends above the warning notice tile and the three-button foot (+, Library, Settings). The active Bot (Atlas, with the count badge and the selected plate) is fully inside the list in all four. The next Bot shows as a clipped tile under it (normal scrolling), and nothing overlaps the notice or the foot. In solid the crew tile keeps its "Launch c..." caption (classic, unchanged).
- 760x480 with the notice, narrow (`...-chat-main-narrow`): active Bot fully visible above the notice tile in glass-light and glass-dark.
- 760x480 plain: active Bot fully visible, a sliver of the next tile above the + button (list scroll), no overlap with the foot.
- Increase Contrast (glass-dark): rail tiles and the foot buttons keep their keylines; the active plate is visible. Reduce Transparency (glass-dark): opaque rail, active plate visible, foot intact. Both at 760x480 with and without the notice and at the default size.
- Default size, plain and with the notice: narrow Bot rail with its own icons, crew tile at the top, active Atlas plate with its count, notice tile above + / Library / Settings, no names, no times, in glass and solid.

## What I saw (before, origin/build)

- Glass: the Messages-style rows (Search field, Bot rows with preview and time, wide notice card, Library, Settings, Pull requests, Issues, Usage links, bell); at 760x480 with the notice the Usage row is cut off and the active Atlas row is a sliver under the Search box (`before-760x480-notice-chat-main`, glass-light and glass-dark).
- Solid: the classic rail with Search, Library, Settings, PR, Issues, Usage and the bell; with the notice the 200 px card spills out of the 76 px rail (`before-760x480-notice-chat-main`, solid-light and solid-dark).
- `before-default-plain-chat-main` glass-dark shows the rail empty: build's own first paint, caught mid-start; the other captures of that surface are fine.

## Sheets

| Set | Before | After |
|---|---|---|
| default plain chat-main | sheets/before-default-plain-chat-main.png | sheets/after-default-plain-chat-main.png |
| default plain chat-main-narrow | sheets/before-default-plain-chat-main-narrow.png | sheets/after-default-plain-chat-main-narrow.png |
| default plain a11y | sheets/before-default-plain-a11y.png | sheets/after-default-plain-a11y.png |
| default notice chat-main | sheets/before-default-notice-chat-main.png | sheets/after-default-notice-chat-main.png |
| default notice chat-main-narrow | sheets/before-default-notice-chat-main-narrow.png | sheets/after-default-notice-chat-main-narrow.png |
| default notice a11y | sheets/before-default-notice-a11y.png | sheets/after-default-notice-a11y.png |
| 760x480 plain chat-main | sheets/before-760x480-plain-chat-main.png | sheets/after-760x480-plain-chat-main.png |
| 760x480 plain chat-main-narrow | sheets/before-760x480-plain-chat-main-narrow.png | sheets/after-760x480-plain-chat-main-narrow.png |
| 760x480 plain a11y | sheets/before-760x480-plain-a11y.png | sheets/after-760x480-plain-a11y.png |
| 760x480 notice chat-main | sheets/before-760x480-notice-chat-main.png | sheets/after-760x480-notice-chat-main.png |
| 760x480 notice chat-main-narrow | sheets/before-760x480-notice-chat-main-narrow.png | sheets/after-760x480-notice-chat-main-narrow.png |
| 760x480 notice a11y | sheets/before-760x480-notice-a11y.png | sheets/after-760x480-notice-a11y.png |

(Sheets live in `before-r7/sheets/` and `after-r7/sheets/`; the sheet script is not in the repo.)
