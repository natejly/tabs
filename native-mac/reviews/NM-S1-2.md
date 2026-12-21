# NM-S1 review 2 (feat/native-mac-nm-s1, 5836fc0c9)
Verdict: changes.

## Closed items
- Review 1 item 6 (codemod `!important` and `font` shorthand): code read in `git diff a585ab6cd..HEAD -- scripts/nm-s1-sweep.mjs`. `declsOf` strips and re-adds the priority, `put` and `addp` re-append it, `sweepFontShorthand` applies the weight and size rules. Not run by me (see blocking 2).
- Review 1 items 1 and 2: shots now exist in `shots/NM-S1/after-min` (760x480: chat-main, settings-general, stage-details, glass and solid, light and dark), `after-increase-contrast` and `after-reduce-transparency` (chat-main and settings-general, glass). I opened after-min chat-main solid-light and settings-general glass-dark: no clipping, nothing out of its container; the approval card is fully visible at that size.
- Review 1 item 5: NM-007 item 1 is split out explicitly as NM-S1b in the PR body.
- `node scripts/nm-s1-sweep.mjs --check`: 0 files would change on this branch (tree clean afterwards).

## Blocking items
1. **Stale base with a conflict.** `git rev-list --count HEAD..origin/build` = 30. `git merge-tree --write-tree --name-only origin/build HEAD` reports `CONFLICT (content): packages/desktop/src/renderer/src/components/stage.css`. Fix: merge origin/build, resolve stage.css keeping both sides, re-run `node scripts/nm-s1-sweep.mjs` over the 30 new commits' CSS (this is what the codemod is for), commit, then re-run the checks and refresh the shots.
2. **Not verified: typecheck, `pnpm test:scoped --no-e2e`, the sweep test and my codemod probes.** I queued `heavy.sh node --test scripts/nm-s1-sweep.test.mjs` and a probe file (font shorthand with `bold`, `/line-height`, `!important` on size and weight, `opacity` with `!important`, media-query nesting, idempotence). heavy.sh never admitted either in about 10 minutes (pressure level 2), so I stopped them and deleted the probe. The pass rule forbids passing on a check I did not see finish. The next reviewer must run them on the merged head.
3. **Not verified: the failure proof for the round-2 tests.** The PR cites `scratchpad/nms1-proof.log`; I did not re-run it (same heavy.sh stall). Re-check on the merged head: commit, `git checkout a585ab6cd -- scripts/nm-s1-sweep.mjs`, expect the `!important` and `font` tests to fail, restore with `git checkout HEAD --`.
4. **Not verified: the matrix is still incomplete.** `after-min/_failed` holds coding-session in all four variants (timeout; the Stage panel is off screen at 760x480), so there is no small-window coding-session shot. The pass rule says a banner or notice the surface can show must be in the shots; the PR body admits no banner or notice shot exists ("reach step in the capture tool"). Contrast and transparency shots cover only chat-main and settings-general in glass, not solid. Fix: add the banner or notice state, and cover coding-session at the smallest size the app allows (or show that the app minimum really hides it, with the layout rule that does so).
5. **Unproven: six design tests failing "the same way on build".** The PR still says the six design-qa and design-tokens failures also fail on origin/build, but the run on a pure origin/build tree is listed under "Left out". Review 1 asked for it. Fix: run those two files on an origin/build checkout and paste the result.

## Minor
- The "after" full-size shots were taken before the merge of the 30 new build commits and will need a refresh with the merge.
- The PR body says before shots mix NM-A2, NM-D1 and the sweep; `before-r2` holds only a manifest and a `_failed` folder, so there is no cleaner before set. Say which visible differences come from the sweep.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 30; `git merge-tree --write-tree --name-only origin/build HEAD`: conflict in stage.css.
- `node scripts/nm-s1-sweep.mjs --check`: 0 files would change.
- `heavy.sh node --test scripts/nm-s1-sweep.test.mjs` and a probe through heavy.sh: never admitted, killed by PID. Probe file removed; `git status` clean.
- Viewed `after-min/chat-main__solid-light.png` and `after-min/settings-general__glass-dark.png`. The other after shots were not opened.
