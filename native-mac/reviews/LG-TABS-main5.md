# LG-TABS main-session note for fix round 5 (feat/lg-tabs, 4d302b16a)
Verdict: changes.

Written by the main session at 2026-12-20, about 23:45, after LG-TABS reached its review limit. Reviews 1 to 4 ran in wf_6a5697f8-53c and had 4, 4, 5 and 2 blocking items.

**Review 4 found no defect.** These all hold:
- the typecheck;
- the unit tests, which were proven to fail without the fix;
- e2e on the merged tree (12 of 12);
- the focus ring.

Review 4's two blocking items are missing evidence.

**The main session looked at shots/LG-TABS/after/browser__glass-light.png and browser__glass-dark.png.** The selected tab reads as a glass pill, nothing clips, and the strip keeps Chrome's layout.

This round closes the evidence gap. It also fixes one test that would break other packages.

## Blocking

1. **Shots for the other strips and states (review 4, blocking item 1).**
   - Add a Playwright spec, e2e/pr/feat-lg-tabs-surfaces.spec.ts. It opens each surface and shoots its strip:
     - terminal tabs;
     - Bot editor sections;
     - sheet tabs, and Office sheet tabs;
     - a tab group;
     - a loading tab, and an audio-playing tab;
     - one banner or notice state over the strip.
   - Shoot each surface in glass-light, glass-dark, Reduce Transparency, Increase Contrast, and with glass off (solid-light and solid-dark), at the large size.
   - **When the harness cannot reach a surface:** say so in the spec, with the reason. Then cover that surface with a computed-style check in the running app, as review 4's focus probe did: the selected tab's background, outline and font weight.
   - String-level CSS tests are not enough for a surface the harness can reach.
2. **Shots on the merged tree (review 4, blocking item 2).**
   - Merge origin/build, then re-run the existing shot specs on the new head.
   - Add a keyboard-focus shot of the selected tab in Reduce Transparency.
   - Put every shot in P/audit-1219/native-mac/shots/LG-TABS/after-r5/, with a manifest.
   - Write shots/LG-TABS/PR-BODY.md with before and after pairs.
3. **Replace the hash guard in liquidTabsOff.test.ts.**
   - **The problem.** The guard hashes the tab rules of four shared stylesheets: toprail.css, browserstrip.css, primitives.css and styles.css. Every later package that changes a tab rule there on purpose would make it fail, and the parity plan has many such packages (PCV-2 and others).
   - **Replace it with a guard that holds by construction:**
     - (a) every selector in liquid-tabs.css is scoped under the glass-on root class, so glass off cannot change;
     - (b) liquid-tabs.css is imported exactly once;
     - (c) this package's diff changes no rule in those four files. Review checks this once; it is not a standing test.
   - Prove that (a) fails when an unscoped rule is added to liquid-tabs.css.

## Also

- **The 4px grid.** The `margin-bottom: 7px` on the active pill moves onto the 4px grid. If that visibly breaks the pill, keep it and say why.
- **The owner calls from round 2, decided by the main session:**
  - **fix-browser-theme-active-tab.spec.ts.** The glass-on branch accepts the translucent pill, because Liquid Glass is on by default, with glass on the tab strips. The glass-off branch keeps the 12-19 assertions: the opaque, taller and heavier selected tab. Confirm that the glass-off branch still asserts them.
  - **The hash guard:** replaced, by blocking item 3.
  - **CSS-only coverage:** not accepted for surfaces the harness can reach, by blocking item 1.
- **heavy.sh.**
  - Heavy jobs go through heavy.sh. Never bypass it.
  - If a Playwright slot takes long, keep waiting for up to 2 hours, and report how long you waited. Do not stop at CSS and unit tests the way round 1 did.
- **Write files only with the Write and Edit tools.** No heredocs, no shell redirection into files, no in-place sed.
- **Start the handoff note P/audit-1219/handoff/LG-TABS.md.** Cover:
  - what the package changes;
  - the test files;
  - the shot specs and folders;
  - the new guard;
  - the failures that also exist on build;
  - the heavy.sh waits.

## For review 5

- **Open every after-r5 shot.** Any of these is blocking:
  - a strip clips, or runs into a neighbour;
  - the selected tab cannot be told apart in some variant;
  - the glass-off look differs from before.
- **Check the new guard.** It must fail on an unscoped rule.
- **The PR body** lists the variants shot, and every surface that is covered by a computed-style check only, with the reason.
- **After the pass,** the main session sends the before and after pairs to the owner before merge.
