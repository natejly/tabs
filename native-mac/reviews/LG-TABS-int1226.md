# LG-TABS integration note (feat/lg-tabs, 09e706da2)
Verdict: changes.

The main session wrote this note on 2026-12-21 at about 06:14, after INT-1226 (P/audit-1219/recovery/INT-1226.md).

## What INT-1226 found

As an integration matter, LG-TABS is safe:
- no existing test or spec regresses;
- i18n.test.ts gives 7/0 and native-mac-guards.test.ts 27/0, each on three runs;
- feat-lg-tabs and feat-lg-tabs-small pass.

**But one of the five tests in its own new spec fails every time.** The spec is e2e/pr/feat-lg-tabs-surfaces.spec.ts.
- The failing test is "Terminal tabs in the coding session view".
- The error is a `locator.click` timeout on `getByTestId('ntp-start-coding')`, with "element is not stable".
- It failed twice on the merged tree, and once on LG-TABS's own head 09e706da2 in a scratch tree, all with small-dark.
- The logs are /private/tmp/claude-501/i26-e2e-*-feat-lg-tabs-surfaces.log, with results in P/wt.noindex/qa-tmp/attr-e2e1226.result.
- Review 5 did not re-run the e2e specs.

A package does not land while its own new test fails.

## Blocking

1. **Merge origin/build 64e5c75a4.** Run `git fetch origin`, then merge with a merge commit. Never rebase.
2. **Find out why `ntp-start-coding` is not stable.**
   - Playwright calls an element unstable when its box changes between animation frames.
   - **Find out:**
     - whether the button keeps moving for good, or only for a while;
     - whether LG-TABS causes it.
   - **To measure:**
     - In the test window, read the box of the button and its ancestors over about 2 seconds: poll `boundingBox()`, or list `getAnimations()`. Do it with Liquid Glass on and off.
     - Run the same steps on build 64e5c75a4: copy the spec into a scratch detached worktree of build, and never commit there.
   - **If LG-TABS's CSS makes it move**, fix the CSS. An endless transition or animation, or a layout loop, means the user sees the movement and pays the CPU cost. Reduce Motion must stop all motion.
   - **If the movement is a short entrance animation that build has too**, make the test wait until the element and its ancestors have no running animations. Do not use `force: true` or a fixed sleep.
   - Write the cause, with the measurements, in the handoff note.
3. **Run every LG-TABS spec** (feat-lg-tabs, feat-lg-tabs-small and feat-lg-tabs-surfaces) in small-dark and large-dark.
   - Run feat-lg-tabs-surfaces three times in each project. Record every pass and fail.
   - Also run fix-browser-theme-active-tab, which LG-TABS round 2 changed.
4. **If the CSS changed**, take after shots of the changed surface: Liquid Glass on and off, Reduce Motion, light and dark, at large and 760x480. Add them to native-mac/shots/LG-TABS/ with a MANIFEST.md entry.

## Also

- The commits 73817b3c2 and e43a32410 have the same title but different content (different files and patch ids). Give the later one its own line in the PR body (P/audit-1219/prs/LG-TABS.md), so a reader does not take it for a duplicate. Do not rewrite history.
- Update the handoff note P/audit-1219/handoff/LG-TABS.md.
- Write files only with the Write and Edit tools.

## For review 6

- Run feat-lg-tabs-surfaces yourself, three times with small-dark.
- Read the cause analysis and check its measurements.
- If CSS changed, open the after shots.
