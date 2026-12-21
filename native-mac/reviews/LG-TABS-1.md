# LG-TABS review 1 (feat/lg-tabs, b5c342d07ef8d1abada5b1927e2a7bbd91d5e485)
Verdict: changes.

No earlier reviews exist for this package (review 1).

## Base
- git fetch origin; branch is 0 commits behind origin/build; `git merge-tree --write-tree --name-only origin/build HEAD` is clean. Base is fine.

## Diff read
4 files: new `renderer/src/liquid-tabs.css` (70 lines), `main.tsx` import (after liquid-overlay.css), `design-tokens.test.ts` (adds the file to `glassFiles`), new `test/liquidTabs.test.ts` (5 tests). git status was clean at start.

## Closed items (by reading the code)
- LGT-1 inventory: present in the spec, covers browser/stage strip, `.ui-tabs`, `.xl-tabs`, Settings nav out of scope.
- LGT-4 off mode: every selector in the CSS starts `html.glass`; toprail.css, browserstrip.css, primitives.css are untouched by the diff (confirmed with the diff stat), so glass-off cannot change.
- No `backdrop-filter`, `-webkit-app-region`, `container-type`, and no position/size change on `.bs-tab` (the rim `::after` is `inset:0`, `pointer-events:none`).
- Fallbacks present: `glass-solid`, `prefers-reduced-transparency`, `hi-contrast`, `prefers-contrast: more`.

## Blocking items
1. **No shots at all.** `/Users/natejly/Desktop/personal-agent/audit-1219/native-mac/shots/LG-TABS` does not exist (no before, after or PR-BODY.md). PACKAGES-R1 requires before/after shots of the browser with 5 tabs (pinned, loading, audio), every other strip, in glass-light, glass-dark, solid-dark, plus reduce-transparency and increase-contrast, and the review must compare them with the Read tool. This is a UI package; I cannot confirm any of the look claims (raised pill, rim, sheen, contrast over light wallpaper, tab-group lane, `.bs-dot` ring, 28 px new-tab button) from CSS alone. Fix direction: capture with the native-mac tool and write shots/LG-TABS/PR-BODY.md.
2. **Behaviour not proved (LGT-3).** The spec's planned Playwright spec `e2e/pr/feat-lg-tabs.spec.ts` was not written (round 1 says "left out"). Nothing exercises, under `html.glass`: drag to reorder, close active tab, 30-tab overflow, pinned width, `data-live-drag`, `.stage-open` 28 px, computed styles differing between glass and non-glass, opaque active tab under reduced transparency, outline under hi-contrast. The existing e2e specs (feat-tabstrip-chrome, feat-browser-tabs, fix-tab-ownership-strip, feat-bot-browser-tabs, fix-browser-leftovers, feat-omnibox, fix-browser-theme-active-tab) were not run by the fixer either, and the spec says they must still pass. Fix direction: write the e2e spec per the spec's test 4 and run the listed e2e and unit suites.
3. **Unit tests are string-matching only and the off-mode guard is weak.** `liquidTabs.test.ts` test 5 only checks that three files contain no `html.glass`; the spec asked for a byte-identity guard (`liquidTabsOff.test.ts`) over the tab rules in toprail.css, browserstrip.css, primitives.css and styles.css. `styles.css` (`.xl-tab`) is not guarded. Fix direction: add the hash guard against build for the tab selectors.
4. **Not verified: typecheck and desktop unit suite.** I started `pnpm typecheck` and `pnpm test` in packages/desktop through heavy.sh (HEAVY_SLOTS=3). Neither got a slot in over 25 minutes (machine saturated, "cap reached, 6 slots busy" / "pressure not normal"), so I have no result of my own. The fixer reports 36 unrelated failures in the full suite and admits not comparing with a clean build checkout; that comparison must be made. Also not verified: that the new tests fail without the fix (the fixer's own proof moved the CSS file away, which fails 3 of 5; I did not re-run it).
5. **Not verified: the "proof that tests fail without fix" and design-tokens gated/blur-budget tests, by me.** Same reason as 4.

## Minor items (from reading)
- In `hi-contrast` and `prefers-contrast: more`, the rule `html.glass.hi-contrast .ui-tab[aria-selected='true'] { outline: 3px solid var(--text) }` has higher specificity than `html.glass .ui-tab:focus-visible`, so a focused selected tab shows the contrast outline instead of the focus ring (same for `.xl-tab.on`, `.bs-tab.on` when focused). Probably acceptable, but the focus ring should win; add `:focus-visible` variants.
- `.ui-tab` selected rim `::after` sets `inset:0` but relies on the base rule's `left/right` being overridden; fine today, fragile if base changes.
- Active weight 500 and no press scale deviate from the spec text (recorded by the fixer as decided: guards G-07, G-09). Acceptable, but the PR body (not yet written) must mention that the active tab is marked by the pill only.
- Behaviour change the owner will notice (Chrome's top-rounded joined active tab becomes a floating pill, separators removed in glass) is not yet described in any PR body.
- Round 1 text ends with a stray `EOF_NOT_USED` line in the spec file.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 0; `git merge-tree --write-tree --name-only origin/build HEAD` clean.
- `git diff origin/build...HEAD --stat`; read all changed files.
- `HEAVY_SLOTS=3 sh heavy.sh pnpm typecheck` and `... pnpm test` in packages/desktop: never admitted (waited about 25 minutes), killed nothing, no results. No probe files were written; tree untouched.
