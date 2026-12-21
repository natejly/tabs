# NM-S1 review 4 (feat/native-mac-nm-s1, 4c6386419)
Verdict: changes.

## Closed items
- Base: `git fetch origin`; `HEAD..origin/build` = 0; `git merge-tree --write-tree --name-only origin/build HEAD` prints a tree sha, no conflict.
- Review 3 blocking 1 (coding-session header): `after-min/coding-session__solid-light.png`, `__glass-dark`, `__glass-light` and `after-increase-contrast/coding-session__glass-light`, `__solid-dark` opened. Title is whole, controls sit inside the pane, nothing is stacked or clipped. Fixed.
- Review 3 blocking 3 (settings sheet under traffic lights): `after-min/settings-labs-banner__glass-dark.png` and `settings-general__solid-light.png`: search field starts below the lights. Fixed.
- Sweep checks, all run by me and seen to finish:
  - `node --test scripts/nm-s1-sweep.test.mjs`: 11 pass, 0 fail.
  - `node scripts/nm-s1-sweep.mjs --check`: 0 files would change.
  - `pnpm -C packages/desktop typecheck` (heavy.sh): 0 `error TS`, exit clean.
  - `pnpm test:scoped --no-e2e` (heavy.sh): desktop 166 pass, 6 fail (the same six design tests as review 3: mode labels raw orange, focus rule accent, 4px grid, durations, composer, status pulses; review 3 proved they fail identically on an origin/build tree). All other suites pass (14, 6, 11 pass, 0 fail).
- Layout test `packages/desktop/src/test/nm-s1-layout.test.ts` is three regexes over the CSS text. Round 4 diff is 4 files (hostpressure.css, tab.css, styles.css, the test), nothing else. I did not re-run its failure proof (checking out the parent over three CSS files); the handoff records 0 pass, 2 fail at 77e95d053~1 in `shots/NM-S1/logs/nms1-r4-proof.log`.

## Blocking items
1. **Not verified: the pressure pill and notice at the smallest window.** The pill fix (`.hp` align-self stretch) is covered only by a string test. None of the retaken 760x480 shots show a "Machine overloaded" notice in the sidebar (the handoff says host load was normal). Review 3 found this exact surface clipped at the left edge, and the brief requires shots with every banner the surface can show. Repro: open `after-min/*` and look for the pill; it is absent. Fix direction: force the notice (fake host pressure or a fixture) and retake coding-session and chat-main at 760x480, glass and solid, light and dark, plus Increase Contrast. Compare with `before-min/stage-details__glass-light.png`, where the notice is visible.
2. **Not verified: not every after shot was opened.** There are about 130 after PNGs. I opened 13: after-min coding-session (solid-light, glass-dark, glass-light), stage-details (glass-light, solid-dark), chat-main glass-light, settings-labs-banner glass-dark, settings-general solid-light; contrast coding-session (glass-light, solid-dark), settings-general glass-dark; reduce-transparency coding-session glass-light, settings-labs-banner solid-light. The other shots (the 1600x1000 `after` set was not retaken since round 3) are unchecked, and the remaining after-min, contrast and reduce-transparency ones need a full pass by the next reviewer.
3. **Clipped UI visible in the package's own 760x480 shots.** The rule makes these blocking even though they are in the before shots too (`before-min/stage-details__glass-light.png`, `chat-main__glass-light.png`):
   - A floating Atlas peek card is cut off by the window's right edge (x about 1425 to 1504 of 1520) in coding-session, chat-main and stage-details, and a dashed placeholder box runs under it.
   - `after-min/chat-main__glass-light.png`: the approval card's bottom edge and radius are cut off just under the buttons.
   - `after-min/stage-details__solid-dark.png`: the right panel text is cut on its left ("ot show up") where the chat pane overlaps it.
   - `after-min/coding-session__glass-dark.png`: the "Juniper" sidebar row is clipped under the Library item and the previous row under the search field; the session header uses three rows with the chevron stranded at the left of row 2.
   Fix direction: for each, either fix in this package or record it in the PR body as a named open item owned by a later package (NM-B2 or an NM stage package) with the before shot beside it. Today `prs/NM-S1.md` and the handoff do not list them.

## Minor
- `calc(var(--t-13) + 1px)` and `clamp()` font sizes stay unconverted (not taken in round 4; G-05 allowlist note only).
- The layout test checks CSS text, not layout; it cannot catch a regression in the rendered pill or header.
- Dim-to-label mapping (`opacity: .6` to `--label-2`) is still not called out in the PR body.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build`; `git merge-tree --write-tree --name-only origin/build HEAD`; `git diff origin/build...HEAD --stat`; `git diff 4cd1a362a..HEAD --stat`.
- heavy.sh (waited about 25 minutes for a slot): desktop typecheck and `pnpm test:scoped --no-e2e`. Logs: `/private/tmp/claude-501/s/466517303421/scratchpad/nms1-r5-tc.log`, `nms1-r5-scoped.log`.
- Probes: none beyond the above; no probe files were created and `git status` in the worktree is unchanged (clean).
