# NM-S1 review 3 (feat/native-mac-nm-s1, efe4c8b11)
Verdict: changes.

## Closed items
- Review 2 blocking 1 (stale base): `git fetch origin`; HEAD..origin/build = 0; `git merge-tree --write-tree --name-only origin/build HEAD` prints a tree sha and no conflict.
- Review 2 blocking 2 (checks not seen): all run by me through heavy.sh and seen to finish.
  - `node --test scripts/nm-s1-sweep.test.mjs`: 11 pass, 0 fail.
  - `pnpm -C packages/desktop typecheck`: 0 `error TS`, exit clean.
  - `pnpm test:scoped --no-e2e`: desktop 169 tests, 163 pass, 6 fail (the six below); every other suite in the run passes.
- Review 2 blocking 3 (failure proof): committed tree, `git checkout a585ab6cd -- scripts/nm-s1-sweep.mjs`, test run: 9 pass, 2 fail (`!important is set aside...`, `the font shorthand gets the weight and size rules`). Restored with `git checkout HEAD --`; `git status` empty.
- Review 2 blocking 5 (six design failures): on an origin/build tree (113 modified files checked out from build, then restored, status empty afterwards) design-qa + design-tokens give 39 tests, 33 pass, 6 fail. They are the same six names as on the branch (mode labels raw orange; focus rule uses accent; 4px grid; durations; composer; status pulses). So the six are not caused by this package.
- Codemod idempotence: `node scripts/nm-s1-sweep.mjs --check` reports 0 files would change.
- Codemod probes (data only, passed to `sweepCss`; probe file deleted): `font: bold 14px/1.4 ...` -> `400 var(--t-13)/1.4`; `font: 700 13px` on a title selector -> `600`; `!important` kept on size, weight and on a replaced opacity; `0 0 0 1px rgba(0,0,0,.2)` -> hairline plus color-mix; `.btn` 500 -> 400; keyframe opacity kept; opacity inside a media query and inside a `content:"a{b}"` pseudo rule handled; letter-spacing and uppercase deleted. All idempotent.

## Blocking items
1. **Clipped and overlapping UI in the package's own after shots (coding-session).** The brief makes this blocking even when the sweep did not cause it, since the shots show it.
   - `after-min/coding-session__solid-light.png` (760x480): the "Machine overloaded" pill is cut off at the window's left edge ("ine overloaded"); the session header wraps, with "Open in VS Code" stacked over "Mac >" and overlapping.
   - `after-increase-contrast/coding-session__glass-light.png`: the session title collapses to a single "!" glyph at the left, and the header controls run into the right-hand panel and are clipped (the last icon is cut at the panel edge).
   - The handoff and PR body call the pill "for NM-B2" and the header "also in the before shots". The rule does not exempt that. Fix direction: either fix the header and pill layout in this package (min-width on the title, `flex-wrap` or overflow handling, the pill's left offset in the solid sidebar), or get the owner or DECISIONS.md to record the carry-over as a named open item in the PR body with the before shot beside it. I could not find such a record.
2. **Not all after shots were opened.** There are about 130 after PNGs. I opened five (after-min coding-session solid-light, settings-labs-banner glass-dark, stage-details glass-light; contrast coding-session glass-light; reduce-transparency settings-labs-banner solid-light). Items 1 came from these. The rest are unchecked by me, so the next reviewer should open the remainder once item 1 is fixed and the shots are retaken.
3. **Settings sheet over the traffic lights at 760x480** (`after-min/settings-labs-banner__glass-dark.png`): the search field sits against the window top and the traffic lights overlap its left end. Likely not caused by the sweep, but it is visible on the package's surface at the smallest size. Fix: confirm it matches the before shot at that size, or fix the top inset of the sheet.

## Minor
- Codemod leaves `calc(var(--t-13) + 1px)` and `clamp(11px, 2vw, 14px)` font sizes unconverted, which G-05 would count. Document them as allowlisted or handle them.
- Codemod output drops the space before `}` on rewritten one-line rules (cosmetic).
- Dim to label mapping changes meaning for text with `opacity: .6` -> `--label-2`; by design in the rows, but call it out in the PR body.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 0; `git merge-tree --write-tree --name-only origin/build HEAD`: clean.
- heavy.sh: sweep test (11 pass), desktop typecheck (clean), `pnpm test:scoped --no-e2e` (6 known failures). Logs: scratchpad `r3-sweep.log`, `r3-tc.log`, `r3-scoped.log`, `r3-base-design.log` under /private/tmp/claude-501/s/466517303421/scratchpad/.
- Failure proof and build-tree design run as above; `git status --short` empty at the end; probe file `scripts/zz-probe-r3.test.mjs` removed.
