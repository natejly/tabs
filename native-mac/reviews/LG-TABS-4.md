# LG-TABS review 4 (feat/lg-tabs, 4d302b16ab851e265c91357d49ab75ff3570ba18)
Verdict: changes.

## Claims and earlier blockers
Review 3 blockers: stale base/conflict, typecheck not verified, e2e not verified, focus ring lost under glass-solid. Round 4 merged build, added a glass-solid focus rule, refreshed a hash.

## Closed items
- Base: `git rev-list --count HEAD..origin/build` = 0 after fetch; `git merge-tree --write-tree` exits clean (prints a tree sha only).
- Typecheck: `tsc --noEmit -p tsconfig.web.json` through heavy.sh, exit 0 (/private/tmp/claude-501/lgt4-tc.log).
- Focus ring under glass-solid: my own probe spec (computed style, Tab onto the selected tab, large-dark and large-light) read outline-width 3px with the focus colour in glass, glass-solid, hi-contrast and both. Probe deleted; tree clean.
- e2e on the merged tree (large-dark and large-light): feat-lg-tabs, feat-lg-tabs-small, fix-browser-theme-active-tab, plus my probe: 12 of 12 pass (/private/tmp/claude-501/lgt4-e2e.log). Drag, close, 30-tab overflow and pinned width in glass pass.
- Unit tests fail without the fix: with liquid-tabs.css from f8d33ce74, liquidTabs + liquidTabsOff give 9 pass, 1 fail ("Reduce Transparency class: the focus ring comes after the keyline..."); on HEAD 10 of 10 pass; tree restored.
- `pnpm test:scoped --no-e2e` (finished): 64 tests, 60 pass, 4 fail: 4px grid (`margin-bottom: 6px`), durations, composer, status shimmer. None is in liquid-tabs.css (the grid failure names a 6px value; the same four fail on build per review 3). Both liquid-tabs tests pass.
- Scope: diff vs build is the CSS, one import, one test-list name, two unit tests, three e2e specs. No scope creep. Glass off is guarded by liquidTabsOff.
- Opened all 11 after-r3 shots (large dark/light glass and overflow, six 760x480 shots, tabstrip-chrome). No clipping at the strip edge, nothing runs into a neighbour, the selected tab is visible in Reduce Transparency and Increase Contrast. In the small shots a tooltip/popover from the new-tab button overlaps the strip and omnibox (pre-existing popover, not this package).

## Blocking items
1. **Not verified: other tab strips and states have no shots.** Terminal tabs, Bot editor sections, sheet and Office sheet tabs, tab groups, loading and audio tabs, any banner, and solid-light have no screenshots at any size. The `.ui-tab`, `.xl-tab` and group rules rest on string-level CSS unit tests only. The brief makes missing strips, banners and notice states blocking. Fix direction: capture them (or a Playwright clip of each surface) in glass-light/dark and Reduce Transparency, or have the owner explicitly accept CSS-only coverage in the PR body and the spec.
2. **Not verified: no shots on the merged tree.** All shots predate round 4 and the 34-commit merge (after-r3). The focus ring state, the only CSS change, is not pictured. Fix direction: re-run the small spec (it rewrites the shots) and add a keyboard-focus shot on the selected tab in Reduce Transparency.

## Minor items
- `margin-bottom: 7px` on the active pill is off the 4px grid. It is hidden today because the grid test already fails on build.
- The four design-tokens failures exist on build; they are not this package's.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 0; `git merge-tree --write-tree --name-only origin/build HEAD`: clean.
- heavy.sh tsc web: exit 0. heavy.sh `pnpm test:scoped --no-e2e`: 64/60/4 as above (lgt4-scoped.log).
- heavy.sh `npx playwright test --project=large-dark --project=large-light` for the four specs: 12 pass.
- heavy.sh `npx tsx --test liquidTabs liquidTabsOff` on old CSS (1 fail) and HEAD (10 pass).
- git status clean after cleanup; no commits or pushes.
