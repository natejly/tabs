# NM-S1 review 1 (feat/native-mac-nm-s1, a585ab6cd)
Verdict: changes.

## Closed items
- Base: 0 commits behind origin/build; `git merge-tree --write-tree --name-only origin/build HEAD` reports no conflicts. NM-D1 (e1f9851b9) and NM-A2 (394f151c8) are ancestors of HEAD.
- Codemod is reproducible: `node scripts/nm-s1-sweep.mjs --check` reports 0 files would change; tree clean afterwards. `scripts/nm-s1-sweep.test.mjs` 10 pass.
- Typecheck of packages/desktop (node and web tsconfigs): finished with no errors (log has no error TS or ELIFECYCLE).
- `pnpm test:scoped --no-e2e`: 273 tests, 267 pass, 6 fail. Spot-checked against origin/build: the failing tests 56 (`.mode-chip.skip`), 85 (`.composer.composer`) look for selectors that do not exist in origin/build's CSS either; test 87 (`.shimmer`) and test 62 (`.lib-lrow:has(...focus-visible) background: var(--accent-soft)`) match rules that are unchanged text from build; 64 and 65 (`margin-bottom: 6px`, `entry-leave 240ms`) are on lines present in both. I could not run those files on a pure origin/build tree (see minor).

## Blocking items
1. **Not verified: smallest window.** All after shots in `audit-1219/native-mac/shots/NM-S1/after/` are 1600x1000 (3200x2000 px). None is at the smallest window the app allows. A type-scale and weight sweep over 100+ CSS files is exactly what makes clipping at the minimum width visible. Fix: capture chat-main, settings-general, coding-session and stage-details at the minimum window size.
2. **Not verified: Increase Contrast and Reduce Transparency.** There are no shots with either setting, although the sweep rewrites hairline borders, opacity dims and literal colours that `prefers-contrast` rules depend on. Fix: capture at least chat-main and settings-general with both on.
3. **Not verified: incomplete matrix.** palette, confirm-delete-bot and toast exist only in glass (no solid), and there are no banner or notice states. The pending-approval state appears in chat-main, where the approval card's bottom row ("More / Allow for this chat / Not now / Approve") sits flush against the card's bottom edge and looks clipped by the composer area (chat-main__glass-light.png). Fix: add the solid variants and a banner shot, and confirm whether that card edge is clipped.
4. **Visible layout flaw in coding-session shots.** In coding-session__solid-light.png the header shows "Open in VS Code" wrapped with its chevron on a second line and the session title truncated to "TODO add ...". The sweep changed font sizes and weights on this surface, so it must be shown not to cause this by comparing against the matching before shot. Fix: compare with before, and fix or document it.
5. **Scope shortfall.** The package claims NM-007 but the PR body admits NM-007 item 1 (status tokens to system red, green, orange and blue) is left out. The spec section lists NM-007 in full; record it as an explicit split, or do it.
6. **Codemod defect (probe).** Input `.a { opacity: 0.5; color: red !important; }` yields `color: color-mix(in srgb, red !important 50%, transparent);`, which is invalid CSS. The same input shape with `font-size: 14px !important` and `font-weight: 600 !important` is left unswept, and the `font:` shorthand (for example styles.css line 2384, `font: 600 var(--t-11)/14px ...`) keeps a px line-height and a 600 weight outside the guard. Not hit by the current tree (the sweep test is green), but the codemod is meant to be re-run after later merges and will silently produce invalid or unswept CSS. Fix: handle `!important` (strip, convert, re-append), and either handle or explicitly guard the `font` shorthand; add tests for both.
7. **Unverified claim: tests fail without the fix.** The PR cites a failure proof "in the spec", but I did not find a committed proof, and I could not reproduce it (the tool guard blocked a `git checkout` over the renderer dir while the tree was dirty; I restored with `git restore --source=HEAD`, status was clean after). Fix: provide the commit-then-checkout-parent proof output per pkg-common.md.

## Minor
- I could not run design-qa and design-tokens on a pure origin/build tree to confirm the 6 failures are identical on build. Please paste that run.
- The PR body says the "before" shots predate NM-A2 and NM-D1, so before/after differences mix three packages; confirm each visible change is in the rows.
- Probe results: `hsl()` and uppercase 6-digit hex with no mapping stay unconverted (reported by `unmappedColors`, so the sweep test would catch them); `1.1rem` maps to `--t-17`; `outline: 2px solid red` becomes 3px.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 0; `git merge-tree --write-tree --name-only origin/build HEAD` = clean.
- `heavy.sh pnpm -C packages/desktop typecheck`: clean.
- `heavy.sh pnpm test:scoped --no-e2e`: 267/273 pass (6 design tests fail, see above).
- `heavy.sh node --test scripts/zz-probe.test.mjs` (probe file deleted afterwards; git status clean).
- `node scripts/nm-s1-sweep.mjs --check`: 0 files change.
- Viewed chat-main glass-light, settings-general solid-dark and coding-session solid-light. The other 29 after shots were not opened, which is itself a gap in this review, but the missing small-window and contrast shots already block.
