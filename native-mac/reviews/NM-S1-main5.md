# NM-S1 main-session note after review 4 (feat/native-mac-nm-s1, 4c6386419)
Verdict: changes.

Written by the main session on 2026-12-21 at about 01:50. NM-S1 used its four reviews in wf_23986568-5f5: reviews 1 to 4 had 7, 5, 3 and 3 blocking items. Review 4 is native-mac/reviews/NM-S1-4.md.

This note decides the open calls and is the brief for round 5. Do the blocking items below and nothing else.

## Decided (not open to review)

1. **The G-06 outline allowlist is accepted** as the spec documents it, with three groups:
   - `:focus` replacement rules;
   - fields inside bordered containers;
   - programmatic-focus containers.

   The spec lists every allowlisted rule by selector, under its group. Fix or remove any rule that fits no group.
   - NM-F1 gives each "field inside a bordered container" a `:focus-within` ring on its container. NATIVE-MAC.md NM-F1 lists this from today.
   - Keyboard-navigation focus stays with NM-F2.
2. **NM-S1b (status colours with -text variants, NM-007 item 1) is a separate package.** It runs after NM-K, at the end of the native-Mac chain, not before NM-S2 as the Round 2 notes said.
   - The native-Mac chain is the program's long pole. A status-token package before NM-S2 would delay all seventeen packages after it.
   - NATIVE-MAC.md has its section now.
3. **Layout problems at 760x480 that the before shots also show are not NM-S1's to fix.** NM-S1 is a value sweep. Each problem goes to a named later package, and that package's NATIVE-MAC.md section now lists it:
   - the sidebar list clipped under the search field and by the footer (the "Juniper" row sits under Library, `after-min/coding-session__glass-dark.png`): NM-G1;
   - the right panel's text cut where the chat pane overlaps it (`after-min/stage-details__solid-dark.png`): NM-G2;
   - the coding-session header in three rows at 760 px, with the chevron alone at the left of row 2: NM-J1;
   - the approval card's bottom edge cut at the end of the transcript (`after-min/chat-main__glass-light.png`, and the same in `before-min/chat-main__glass-light.png`): NM-H3, together with NM-H1's scroll edge;
   - the Atlas peek card at the window's right edge, and the dashed box under it: NM-E, under "popovers stay inside the window". NM-E decides whether an edge-docked card is intended.

   NM-B2 owns none of these.

## Blocking

1. **Show the pressure notice at 760x480, and prove it fits.**
   - Force the notice with test tooling only. In the capture harness, either intercept the request or event that carries host pressure, or set the renderer state from the harness. Do not load the machine, and add no product-code switch for it.
   - Retake coding-session and chat-main at 760x480 with the notice showing, ten shots in all: glass-light, glass-dark, solid-light, solid-dark and Increase Contrast glass-light, for each surface.
   - In the same runs, record the boxes of the notice and of the sidebar (getBoundingClientRect). In every run, the notice must lie inside the sidebar on both sides.
   - Compare with `before-min/stage-details__glass-light.png`, where the notice shows.
2. **Make every after shot checkable, and check them all.**
   - Build contact sheets for every after set: after, after-min, after-increase-contrast, after-reduce-transparency and after-solid-secondary.
     - Each sheet holds four shots in a 2x2 grid, each cell labelled with its file name, and is readable when zoomed.
     - Use the capture harness (a local HTML page of the shots, captured) or a tool already on the machine. Download nothing.
     - Put the sheets in `shots/NM-S1/sheets/`, with `sheets.md` listing each sheet's cells.
   - Open every sheet yourself. Fix anything NM-S1 caused, and retake that shot.
   - In sheets.md, mark each sheet "ok", or name the problem and its owner from Decided 3.
3. **The PR body, `P/audit-1219/prs/NM-S1.md`, must have:**
   - an "Open items owned by later packages" list: each item in Decided 3, with its before and after shot paths and its owner;
   - the dim-to-label mapping (`opacity: .6` becomes `--label-2`), the `calc()` and `clamp()` font sizes left on the G-05 allowlist, and the three G-06 allowlist groups;
   - NM-S1b, named as the follow-up for status colours.

## Also

- **Merge first.** Run `git fetch origin`, then merge origin/build with a merge commit. Never rebase.
  - INT-1224 may land NM-D1 during your round. NM-S1 is stacked on NM-D1, so if build has moved, merge it again before you push.
  - After any merge, re-run the codemod (`node scripts/nm-s1-sweep.mjs`) instead of hand-merging CSS, and check that `--check` reports 0 files.
- **Run, through heavy.sh:**
  - the sweep test, native-mac-guards.test.ts, design-tokens, design-qa and nm-s1-layout.test.ts;
  - the desktop typecheck;
  - `pnpm test:scoped --no-e2e`.

  Name the six design failures that also fail on build.
- Take screenshots of your own test window only. Write files only with the Write and Edit tools.
- Update the handoff note `P/audit-1219/handoff/NM-S1.md`.

## For review 5

- Open every contact sheet and every retaken pressure shot. Check the box numbers. Open the full shot for any cell that looks wrong.
- The items in Decided 3 do not block, as long as the PR body names each one with its owner and shots. Anything NM-S1 changed that looks wrong does block.
- The decisions above are not open to review.
