# GP-5 main-session note after four reviews (feat/gp-5-prs-in-coding, 831baade6)
Verdict: changes.

The main session wrote this note on 2026-12-21 at about 03:55, after reviews 1–4 in wf_60181f9e-d41.

Review 4 (qa/reviews/GP-5-4.md) found nothing broken in the code. Every blocking item was a claim nobody had checked: heavy.sh was under memory pressure, so no e2e run and no shots were done. Round 5 does that work. **Wait for heavy.sh and do not skip any of it.** A missing run counts as blocking again.

Decided:
- **The smallest window is 760x480** (packages/desktop/src/main/window.ts:143–144 on build: `minWidth: 760`, `minHeight: 480`). 900x600 is not the minimum.
- **GP-5 lands after NM-S1.** NM-S1 (eda13ce37) is in the INT-1226 merge batch, and it changes the same coding-session header in tab.css.
  - GP-5's round 4 makes the header's first row wrap and keeps `.ct-actions` in one piece. NM-S1 adds its own header block at the end of the file.
  - The 01:57 rule applies: whichever of the two lands second shows coding-session shots of the merged result. Here that is GP-5.
- **LG-RAIL merges after GP-5.** Nothing in this round changes that.

## Blocking

1. **Merge origin/build (05f2bb194), then NM-S1's head eda13ce37.**
   - Use merge commits, never a rebase.
   - `git merge-tree` finds no conflict between GP-5 and either one, or between GP-5 and LG-TABS 09e706da2.
   - Carrying NM-S1's commits until it lands is expected, as with other stacked packages.
   - If NM-S1's branch head moves before GP-5 passes, merge the new head too.
2. **Read the merged tab.css as a whole, and check the cascade.**
   - NM-S1's header block comes later in the file, so it can override GP-5's `.ct-actions` and `.ct-head > .ct-row:first-child` rules.
   - In the running app, read the computed `flex-wrap`, `flex` and `row-gap` of those elements, and say which rule wins.
   - If NM-S1's block undoes GP-5's fix, make the smallest change that keeps both.
   - Name every changed hunk in the handoff note.
3. **Run the spec, and prove it fails without the fix.**
   - Run e2e/pr/feat-gp-5-prs-in-coding.spec.ts on the merged head, through heavy.sh, in small-dark, large-dark, small-light and large-light. Record the pass counts and log paths.
   - Then prove that the round-4 geometry assertion fails: revert round 4's tab.css hunk in a scratch copy (never committed), and run the spec once with small-dark.
4. **Shots on the merged head, only of the agent's own test window.**
   - Use the e2e harness or native-mac/tools/capture.mjs.
   - **What to show:** the coding-session header and the coding pane.
   - **Sizes:** large and 760x480.
   - **Variants:** Liquid Glass on and off, Increase Contrast, Reduce Transparency, and light and dark.
   - **The widest header:** a session with a PrChip, the branch chip and a long state chip.
     - Seed it through the fixtures.
     - Inject markup only where the harness cannot reach the state, and give the reason for each.
   - Put the shots in audit-1219/shots/gp-5/after-r5/, with a MANIFEST.md and contact sheets.
   - Open every shot with Read before you list it.
   - At 760x480, the title, chips and action group must not overlap, and must not be cut off without an ellipsis.
5. **The PR body** (audit-1219/prs/GP-5.md):
   - there are no before shots, because the parent had neither control;
   - which shots are real and which are probes;
   - the merged header is GP-5's wrap rule combined with NM-S1's header block;
   - the transcript timestamp drawn over the "Config dir" line in the small shot predates GP-5: name it as a follow-up.

## Also

- Add the two missing palette cases to gpPalette.test.ts: pane Sessions, and a hidden Stage. Review 4 listed both as minor; they are cheap.
- Run `pnpm test:scoped --no-e2e`, the desktop typecheck (node and web), and native-mac-guards.test.ts on the merged head.
- Update the handoff note `P/audit-1219/handoff/GP-5.md`.
- Write files only with the Write and Edit tools.

## For review 5

- Run the spec yourself on the head, with small-dark at least. Also run the reverted-hunk proof, or read its log and check the hunk it reverted.
- Check the merges hunk by hunk, and the computed styles from item 2.
- Open every after-r5 shot.
