# NM-S1 review 5 (feat/native-mac-nm-s1, eda13ce37)
Verdict: pass.

## Closed items
- Base: `git fetch origin`. HEAD is 20 commits behind origin/build (NM-D1 PR #1785, KB-1, BG-DL, BG-E2E merged). `git merge-tree --write-tree --name-only origin/build HEAD` prints a tree sha, no conflict. Only one CSS file changed on build (`openbot.css`, the NM-D1 traffic-light vars). I extracted the merged tree to scratchpad/nms1-r6-merged and ran `node scripts/nm-s1-sweep.mjs --check` there: 0 files would change. The main session must still run `git merge origin/build` and re-run the codemod before the PR (main5 instruction), but nothing blocks it.
- Main5 blocking 1 (pressure notice at 760x480): opened all 10 shots (`after-min-pressure/*` x8, `after-min-pressure-ic/*` x2, via sheets after-min-pressure-01, -02 and the individual files). Glass: notice sits inside the 264 px sidebar. Solid: the notice is a warning pill inside the 76 px rail, nothing leaves the sidebar. Boxes in sheets.md and the manifests agree with what I see.
- Main5 blocking 2 (sheets): all 29 sheets opened by me. Marks match what I saw. Every problem seen is on the main5 Decided-3 list (NM-G1 sidebar list clipped, NM-G2 panel text cut, NM-J1 three-row header, NM-H3 approval edge, NM-E Atlas peek card at the edge) and also in the before shots. Nothing NM-S1 caused is clipped. The six retaken solid shots (palette, confirm-delete-bot, toast) show no clipped notice.
- Main5 blocking 3 (PR body items) is for the main session; the handoff says `prs/NM-S1.md` has them. I did not re-read it.
- Round 5 code (`hostpressure.css`, 7 lines; layout test, 10 lines) matches the diff `4c6386419..HEAD` (2 files only). Scope is clean.
- New layout test fails without the fix: after `git checkout 4c6386419 -- .../hostpressure.css`, `tsx --test src/test/nm-s1-layout.test.ts` gave 3 pass, 1 fail ("on the 76 px icon rail the notice shrinks to a pill"). Restored with `git checkout HEAD -- ...`; `git status --short` is empty. Log: scratchpad/nms1-rv5-proof.log.
- Typecheck: `pnpm -C packages/desktop typecheck` through heavy.sh, 0 `error TS`, finished (scratchpad/nms1-rv5-tc.log).
- `pnpm test:scoped --no-e2e` through heavy.sh, finished (scratchpad/nms1-rv5-scoped.log): other suites 14/14, 6/6, 11/11 pass; desktop 173 tests, 167 pass, 6 fail. The six: mode labels raw orange, focus rule accent/warn/bad, 4px grid, durations <=120ms, composer 48px, status pulses. Reviews 3 and 4 proved the same six fail on an origin/build tree; build has moved since and I did not re-prove it on the new build, but the round 5 diff touches only the pill rule and cannot affect those checks.

## Blocking items
None.

## Minor
- The pill shows only a warning icon and the menu dots. The title and the heaviest-session list are hidden on the solid rail (full text stays in Details). The owner will see less on the solid rail. Check that the PR body says so.
- On the solid rail at 760x480 the pill (about 110 px tall) squeezes the session list: a bot row or the "Launch c..." label is pushed out of sight (compare `after-min/coding-session__solid-light.png` with the pressure one). Same squeeze as the glass list under Search (NM-G1); not NM-S1's.
- Glass notice text wraps oddly ("Room on" then the rooms on the next line, indented). It is in the before shots too.
- The layout test is regexes over CSS text. The real layout proof is the recorded boxes in the capture manifests, not a test.
- `calc()`/`clamp()` font sizes remain on the G-05 allowlist (decided).

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` (20); `git merge-tree --write-tree --name-only origin/build HEAD` (clean); `git archive <merged tree>` to scratchpad, then `node scripts/nm-s1-sweep.mjs --check` (0 files).
- heavy.sh: desktop typecheck (clean); `pnpm test:scoped --no-e2e` (six known failures only); layout test on the parent CSS (1 fail), then restored.
- No probe files created; the worktree is clean.
