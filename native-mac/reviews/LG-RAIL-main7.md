# LG-RAIL review main 7 (main session, feat/lg-rail, f46f340bd)
Verdict: changes.

Review 6 (LG-RAIL-6.md) was the last of the four reviews in run wf_804a9939-4d0, so the main session judged it. Fix round 7 closes every blocking item below, and review 7 checks them.

## Evidence I looked at myself
- after-r6/glass-minimum-window-window.png:
  - The header says "Bot 20", but none of the four Bot tiles shown has the active plate.
  - A sliver of a fifth tile shows above the warning notice tile.
  - Below the notice is the three-button foot (+, Library, Settings).
- native-mac/tools/capture.mjs, changed 2026-12-21 01:53, already has both options:
  - `--force-pressure`, which answers GET /api/health/pressure with a made-up "Low on memory" notice through page.route and records the boxes in the manifest;
  - `--size 760x480`.

## Blocking
1. **Merge origin/build.** The branch is 24 commits behind. merge-tree shows conflicts in three files: packages/desktop/src/main/index.ts, packages/desktop/src/renderer/src/lib/bus.ts and packages/protocol/src/settings-registry.test.ts.
   - Keep both sides: build's additions, plus this package's `open-update`, `open-waiting` and the removal of the `appearance.sidebar-links` row.
   - Run every check below on the merged tree.
   - Build moves soon, because INT-1225 is landing. If it has moved by the time you finish, merge it again. Never rebase.
2. **The active Bot is hidden at the minimum window when the notice shows** (review 6, blocking 2).
   - **Fix the layout.** The scrolling Bot list must end above the notice tile and the foot. Either the notice and the foot take their own space below the list, or the list gets bottom padding (or scroll-padding) equal to their height.
   - **Scroll the active tile fully into view** when the window opens, when the Bot changes and when the window is resized.
   - **Test it end to end.** In feat-lg-rail.spec.ts at 760x480, with the notice forced, in glass and in solid: assert that the part of the active tile visible inside the list's clipped area is the tile's full height. The present assertion only checks that the tile's box lies inside the list, and that let a sliver pass.
3. **The Update dialog's strings go back through t().** `nothingToUpdateLine()` returns raw English (review 6, minor 1). That is an i18n regression this package caused.
   - Add a unit test that every phase line is translated.
4. **With no status yet, the Update dialog says "Not checked yet."**, not "Everything is up to date." (review 6, minor 2).
   - Claiming "up to date" without any data is the same bug review 5 blocked.
   - Add the case with no status to updateDialogPhases.test.ts.
5. **Native capture-tool shots, before and after.** The reason given in rounds 3 to 6 ("capture.mjs has no flag") is out of date; see the evidence above.
   - Use the same seed for both: "before" from origin/build, "after" from this branch once build is merged in.
   - Shoot chat-main and chat-main-narrow at the default size and at `--size 760x480`, each with and without `--force-pressure`.
   - Shoot every variant: glass light, glass dark, solid light, solid dark, Increase Contrast and Reduce Transparency. Use the variant options listed in capture.mjs's usage header.
   - Make a 2x2 contact sheet of each set, and open every one.
   - List them, with what you saw, in shots/LG-RAIL/after-r7/MANIFEST.md.
   - **heavy.sh may queue for a long time. Wait for your turn: run the capture in the background and check on it. Do not skip these shots.** They are blocking, and the owner sees them before the merge.
6. **Find out which e2e failures already happen on build**, in the specs this branch edits. These steps fail:
   - fix-r4-friction: "Library New folder";
   - fix-r6-waiting-routines: the routine suggestion and Cmd+Shift+N;
   - fix-routines-waiting-r3: "routines" and Details "Nothing running".

   Run build's own version of each spec on a build made from origin/build, with its own PORT, data root and user-data-dir.
   - A step that also fails on build was already broken. List it in the PR body with both logs.
   - A step that passes on build but fails on this branch is this package's to fix.
7. **PR body (prs/LG-RAIL.md).** Add the owner's list of what they will notice:
   - the three-button foot: +, Library and Settings;
   - where Search, More and the bell went;
   - the notice tile;
   - the active Bot scrolling into view;
   - the Update dialog's status line.

   Also say the merge with build was checked hunk by hunk.

## Review 7 also checks
- **Re-read `git diff 7d5d06444 bec281ba7`.** That is fix round 5, where the fixer used `python -c` and `sed -i`, which RULES.md rule 1 forbids. Confirm every change in that diff is meant.
- **Check the merge with build hunk by hunk** in the three conflicted files.

## Decided by the main session
- **The three-button foot stays,** as the owner asked on 12-20: "just have the settings, library and plus". It is in this branch (railFoot3, feat-lg-rail-foot.spec.ts).
- **The glass railMin of 220** in lib/railWidth.ts stays. It is out of scope.
- **No guard change.** The `sed -i` and `python -c` edits were inside the fixer's own worktree, which the guard allows by design. RULES.md rule 1 still applies to everyone: write files only with the Write and Edit tools.
- **Merge order:** LG-RAIL merges after GP-5, which runs in DAG wf_60181f9e-d41. The main session checks this when landing; you do not need to wait for it.
- **After review 7 passes,** the main session sends the owner the before/after pairs before merging.
