# LG-TABS review 3 (feat/lg-tabs, f8d33ce74fe00fe2a5bb39db3e78c28fac239d6a)
Verdict: changes.

## Claims and earlier blockers
Review 2 blockers: typecheck not run, e2e not run, shots miss the smallest window and other strips, added tests not proved failing. Round 3 added a Reduce Transparency keyline, a 760x480 spec and shots, and a hardened drag step.

## Blocking items
1. **Stale base and a merge conflict.** `git rev-list --count HEAD..origin/build` is 34 (review 2 saw 0). `git merge-tree --write-tree --name-only origin/build HEAD` exits 1: "CONFLICT (content): Merge conflict in packages/desktop/src/test/design-tokens.test.ts". Cause: the `glassFiles` array line. Build's line is `['ui/glass.css', 'liquid-sidebar.css', 'liquid-chat.css', 'liquid-overlay.css']`; the package appends `'liquid-tabs.css'`, and another change on build touches that same region. main.tsx auto-merges. Fix direction: `git fetch origin && git merge origin/build`, keep every name in `glassFiles` from both sides, then re-run typecheck, `pnpm test:scoped --no-e2e` and the glass tests on the merged tree. Several liquid-*.css files have landed on build since review 2, so check that the package's recipe still agrees with theirs. The spec says to reuse LG-RAIL's recipe if it landed.
2. **Not verified: typecheck.** `HEAVY_SLOTS=3 heavy.sh pnpm -C packages/desktop exec tsc --noEmit -p tsconfig.web.json` was never admitted in about 12 minutes ("stagger", "pressure not normal (level 2)"); log at /private/tmp/claude-501/lgt3-tc.log. I did not see it finish, so I do not pass on it. Re-run it on the merged tree.
3. **Not verified: e2e specs (new and existing) and the "fails without the fix" proofs for the e2e.** I did not get a Playwright slot. LGT-3 (drag, close, overflow, pinned width under glass) rests on `feat-lg-tabs.spec.ts`, which I did not run. The fixer says six existing strip specs fail on this machine with and without the CSS, so there is no independent proof there. Re-run on the merged tree.
4. **Focus ring is lost under the Reduce Transparency class (by specificity; not run in a browser).** `html.glass.glass-solid .top-rail .bs-tab.on { outline: 1px solid var(--border-strong) }` has the same specificity (5 class-level parts) as `html.glass .top-rail .bs-tab:focus-within:has(:focus-visible)`. The glass-solid rule comes later, so it wins. A keyboard-focused selected tab then shows a 1 px keyline instead of the 3 px ring. The same tie applies to `html.glass.glass-solid .ui-tab[aria-selected='true']` against `html.glass .ui-tab:focus-visible`, and to `.xl-tab.on`. The contrast modes were given explicit focus-over-outline rules in round 2, but glass-solid was not. Repro: the `glass-solid` class on `html`, Tab onto the selected tab, read the computed `outline-width`. Expected 3px in the focus colour; likely 1px. The media-query variant is not affected, because there the selector has lower specificity than the focus rule. Fix direction: add a glass-solid focus rule after the keyline rule, as the contrast modes have, and add a unit and e2e assertion for it. Please confirm by a computed-style check.

## Closed items
- Review 2 minor (selected tab in Reduce Transparency barely distinguishable): a `--border-strong` keyline now exists in both the glass-solid and media paths. In `after-r3/lg-tabs-small/small-dark-reduce-transparency.png` the selected tab has a visible outline. The shot shows another tab with a similar fill, which is hover under the pointer and can read as a second selected tab.
- Smallest window (760x480): `after-r3/lg-tabs-small/` has 6 shots (light and dark; glass, Reduce Transparency, Increase Contrast). I opened `small-dark-reduce-transparency.png` and `small-light-glass.png`. The strip, pinned tab, new-tab circle and chevron are inside the strip with no clipping. Pinned tabs are icon-only, so titles are not checked. I did not open the other four small shots or the large and overflow shots, so "every after screenshot checked" is not met by me.
- Base content: diff vs build is the CSS file, one import, one test list line, two unit tests, three e2e specs. No scope creep. The CSS was read in full: every selector starts `html.glass`, no blur, no app-region, no container-type.
- Scoped suite: see commands.

## Other not-verified shot coverage (carried over)
Terminal tabs, Bot editor sections, sheet tabs, Office sheet tabs, tab groups, loading and audio tabs, banners, and solid-light have no shots. The package lists these as left out. The `.ui-tab` and `.xl-tab` rules rest on CSS unit tests only. The review brief says missing banner and notice states are blocking ("not verified"). The strip in the small shot shows a hover tooltip over the omnibox. That popover is pre-existing, not this package.

## Minor items
- `margin-bottom: 7px` on the active pill is off the 4px grid. It is masked today because the "4px grid" test already fails on build, and it will show once that is fixed.
- The PR body and the spec say Terminal, Bot editor and sheet strips are covered only by CSS tests. State that in the PR.

## Commands run
- `git fetch origin`; `git status --short` is clean; `git rev-list --count HEAD..origin/build` = 34; `git merge-tree --write-tree --name-only origin/build HEAD`: conflict in design-tokens.test.ts, exit 1.
- `HEAVY_SLOTS=3 heavy.sh pnpm test:scoped --no-e2e` (finished, /private/tmp/claude-501/lgt3-scoped.log): 63 tests, 59 pass, 4 fail. The failures are the same four design-tokens ones: 4px grid, durations, composer, status shimmer. None names liquid-tabs.css. This run is on the stale, unmerged tree.
- `HEAVY_SLOTS=3 heavy.sh pnpm -C packages/desktop exec tsc --noEmit -p tsconfig.web.json`: never admitted, no result.
- No probe files were written. No commits, no pushes. A background typecheck job of mine may still be queued in heavy.sh; it only reads.
