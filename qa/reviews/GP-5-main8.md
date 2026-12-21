# GP-5 main-session note 8 (feat/gp-5-prs-in-coding, 354a3c65f)
Verdict: changes.

Written by the main session on 2026-12-21 at 08:19, after review 7 passed 354a3c65f (qa/reviews/GP-5-7.md). Review 7's closed items stand. This is a merge round plus three small items.

## Why
- GP-5 carries NM-S1 at eda13ce37. NM-S1 has since passed review 6 at 15da7dc2a (native-mac/reviews/NM-S1-6.md). That round merged build 64e5c75a4 and regenerated docs/ui/REFERENCE.md.
- NM-S1 is in the INT-1227 test now and lands before GP-5.
- GP-5 is 63 commits behind build.
- The main session ran `git merge-tree` of GP-5 against 15da7dc2a today, and it is clean.
- LG-RAIL lands after GP-5. BG-DD will merge GP-5's new head once this round passes.

## Blocking

1. **Merge NM-S1's head.**
   - Run `git fetch origin`, then `git merge --no-ff origin/feat/native-mac-nm-s1`. First confirm that ref is 15da7dc2a. If NM-S1 has moved past it, stop and report.
   - 15da7dc2a contains build 64e5c75a4, so do not merge build separately.
   - After this merge, GP-5 is stacked on NM-S1 and lands right after it.
2. **REFERENCE.md is generated.** After the merge, run `pnpm ui:ref`. If docs/ui/REFERENCE.md changed, commit it in its own commit (pkg-common.md). Then uiReference.test.ts must pass three times.
3. **The six design tests.**
   - They fail on build 64e5c75a4. BASE-1227's /private/tmp/claude-501/i27-b-desktop.names lists them:
     - design-qa: "mode labels use theme tokens" and "no focus rule … uses accent, warn or bad";
     - design-tokens: "4px grid", "literal durations", "composer …" and "chat status pulses …".
   - Round 5 said NM-S1 caused them, which was wrong: build has them too. Round 6 fixed them in GP-5. Keep those fixes.
   - The composer test now covers the ComposerShell, which replaced the old `.composer` box. That rewrite is right, but it lost the height check. Add a height assertion for the shell, using the min-height its current CSS sets (composer-shell.css), so that a collapsed composer still fails the test. Never weaken any other assertion.
   - After the merge, all six must pass, and so must native-mac-guards, nm-s1-layout, gpPalette and panelSurfaces.
4. **The sweep stays clean.** `node scripts/nm-s1-sweep.mjs --check` must report 0 files. If GP-5's own CSS has a value the sweep would change, fix it by hand. Never run the sweep in write mode.
5. **Runs:**
   - desktop typecheck and `pnpm test:scoped --no-e2e`;
   - GP-5's e2e spec in all four projects, after a fresh build (build-canvas-kit, then electron-vite build);
   - new shots only if the merge changed CSS that GP-5 owns. It should not, because the merge is clean. Say so.
6. **Update prs/GP-5.md:**
   - list the owner-visible styles.css changes from round 6 in one table: rule, old value, new value, and the test it satisfies. These include toast padding 18 to 16 px, sheet tab padding and the library row focus fill. Add before and after crops if round 6 made them;
   - say that it makes build's six failing design tests pass, citing BASE-1227's list;
   - say that it lands after NM-S1, and that LG-RAIL and BG-DD land after it;
   - remove anything that says the six failures came from NM-S1.

## Not GP-5's (the main session added them to UI-1)
- At 760x480, the floating side-chat tile touches the composer send button by about 2 px (review 6).
- A transcript timestamp draws over the "Config dir" line (review 5).

## Isolation
- Use only ports 48911 to 48919. Other jobs use 48711 to 48909, and the owner's app uses 4000.
- Use your own BOATHOUSE_DATA_ROOT, TMPDIR and user-data-dir under P/wt.noindex/qa-tmp.
- Never touch P/wt.noindex/int-1227 or P/wt.noindex/int-1227-base.
- Heavy jobs go through heavy.sh.
