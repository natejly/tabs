# LG-TABS: Apple glass styling for tab strips

## What changed and why
With Liquid Glass on (`html.glass`) every tab strip has the Apple look, as decided in DECISIONS.md "Rail and tabs (owner, 2026-12-20)" item 4. New `renderer/src/liquid-tabs.css`: every selector starts `html.glass`, tokens only, no blur, no app-region, no container-type. Findings: LGT-1 (inventory in the spec), LGT-2 (glass look), LGT-3 (Chrome behaviour kept), LGT-4 (glass off unchanged; Reduce Transparency and Increase Contrast apply).

## Commit note
Commits 73817b3c2 and e43a32410 both carry the title "LG-TABS round 2: off-mode hash guard, e2e spec, focus ring over contrast outline" but are different changes. 73817b3c2 is the first: it adds feat-lg-tabs.spec.ts, the focus-ring CSS and the hash guard. e43a32410 is the later one: it only edits feat-lg-tabs.spec.ts and fix-browser-theme-active-tab.spec.ts (the second half of round 2). It is not a duplicate.

## Round 6 (INT-1226 finding)
The Terminal test in feat-lg-tabs-surfaces.spec.ts failed in small (900px) windows: at that width Split (⌘I) puts the chat over the Stage as a drawer (stage.css `.cs-chat.over`), which covers the New tab rows and takes the click on `ntp-start-coding` ("element is not stable" was the New tab opening; the click then failed on "subtree intercepts pointer events"). Not caused by liquid-tabs.css. The test now uses Full (⌘O) first. Test-only change; no CSS changed, so no new shots.

## What the owner will notice (glass on only)
- The selected browser or stage tab is a raised glass pill (control material, rim, sheen, keyline), also inside your own tab groups (the group's colour ring stays). Weight stays 500 and the height equals its neighbours.
- No separators; inactive tabs are text on glass with a hover wash. Close, audio and new-tab buttons are glass circles. Glass tabs sit on the 4px grid (8px off the strip bottom).
- Bot editor sections, Terminal tabs, Office sheet tabs and sheet tabs get the same pill, without blur.
- Reduce Transparency: opaque pill with a 1px keyline, no sheen. Increase Contrast: 3px outline. A keyboard-focused selected tab shows the 3px focus ring in every mode.
- Glass off: no change.

## Glass-off guard (round 5)
Holds by construction, not by hash: (a) every selector in liquid-tabs.css starts `html.glass`, also inside `@media` (`liquidTabsOff.test.ts`, proved to fail when `.top-rail .bs-tab { ... }` is added unscoped); (b) liquid-tabs.css is imported once (main.tsx only); (c) this diff changes no tab rule in toprail.css, browserstrip.css, primitives.css or styles.css (reviewed once; later packages may change those files freely).

## Tests
- `test/liquidTabs.test.ts` (7), `test/liquidTabsOff.test.ts` (3): 12 of 12 pass. The new tab-group test fails on the round-4 CSS.
- `e2e/pr/feat-lg-tabs-surfaces.spec.ts` (new, large-dark and large-light, 10 of 10): each surface in glass, Reduce Transparency, Increase Contrast and glass off, with a computed-style probe per variant.
- `e2e/pr/feat-lg-tabs.spec.ts`, `feat-lg-tabs-small.spec.ts`: pass in both themes (behaviour: drag, close, overflow, pinned width, 760x480).
- `e2e/pr/fix-browser-theme-active-tab.spec.ts`: glass branch asserts the pill; a new test forces glass off and asserts the old opaque, taller, heavier selected tab. 8 of 8.
- `feat-tabstrip-chrome` and five other existing strip specs fail in this environment with or without the glass CSS (rounds 2 and 3).
- `pnpm test:scoped --no-e2e`: 62 of 66 pass; the 4 failures are build's known design-tokens failures. Typecheck passes.

## Variants shot and surfaces
Shots: `audit-1219/native-mac/shots/LG-TABS/after-r5/` (see `MANIFEST.md` there); before: `shots/LG-TABS/before/` (native captures of browser, browser-narrow, browser-tab-menu, stage-details, from build).
Before and after pairs: `before/browser__glass-light.png` with `after-r5/native/browser__glass-light.png`, the same for glass-dark and solid-dark (solid unchanged), `stage-details`, `browser-narrow`, `browser-tab-menu`. Surfaces with no before shot (new this round) are shown glass against glass off in the same folder, for example `lg-tabs-surfaces/tab-group__glass-dark-*.png` against `tab-group__solid-dark.png`.
Variants: glass-light, glass-dark, solid-light, solid-dark, Reduce Transparency and Increase Contrast, in light and dark, plus keyboard focus (all variants) on the browser strip.
Covered by a computed-style probe only: `.sheet-tabs` (SheetView draws tabs only for a file with two or more sheets, and every .xlsx opens in the Office editor); the probe injects the identical `ui/Tabs` markup, which the Bot editor and Terminal strips also use (real shots). The split pair `.bs-group` is covered by CSS unit tests only.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
