# BG-DD main-session note 7 (fix/bg-desktop-design, e9162a466)
Verdict: changes.

Written by the main session on 2026-12-21 at 08:19, after review 6 passed e9162a466 (qa/reviews/BG-DD-6.md). Review 6's closed items stand. This is a merge round. The scheduler starts you only after GP-5's merge round (qa/reviews/GP-5-main8.md) passes.

## Why
- BG-DD conflicts with NM-S1's CSS sweep in packages/desktop/src/renderer/src/components/bookmarksbar.css, plugins/claude-code/tab/tab.css and styles.css.
- It also conflicts with GP-5's design-test edits: the same three files, plus src/test/design-qa.test.ts and src/test/design-tokens.test.ts.
- GP-5 carries NM-S1. After its round 8, it holds NM-S1's final head 15da7dc2a and build 64e5c75a4. Merging GP-5's head resolves all of these conflicts in one round.
- After this, BG-DD is stacked on GP-5 and lands right after it.

## Blocking

1. **Merge GP-5's head.**
   - Run `git fetch origin`. Confirm that GP-5's newest numbered review (qa/reviews/GP-5-<n>.md, with n of 8 or more) says "Verdict: pass." and names the head at origin/feat/gp-5-prs-in-coding. If it does not, stop and report.
   - Then run `git merge --no-ff origin/feat/gp-5-prs-in-coding`.
2. **Resolve the conflicts:**
   - wherever the sweep changed a value, keep NM-S1's token;
   - keep GP-5's design-test fixes (build's six failing design tests; see GP-5-main8.md) and BG-DD's own changes;
   - where GP-5 and BG-DD changed the same rule or test, keep the version that satisfies both packages' tests, and explain each case in the PR body;
   - never drop or weaken an assertion to resolve a conflict.
3. **Checks after the merge:**
   - `node scripts/nm-s1-sweep.mjs --check` reports 0 files;
   - run `pnpm ui:ref`, and if docs/ui/REFERENCE.md changed, commit it in its own commit;
   - uiReference.test.ts passes three times.
4. **Runs:**
   - design-qa and design-tokens must all pass, because GP-5 made build's six failures pass;
   - native-mac-guards, BG-DD's own tests, desktop typecheck and `pnpm test:scoped --no-e2e`;
   - BG-DD's e2e spec or specs with small-dark, including its 760x480 checks;
   - before and after shots, light and dark, of every surface whose CSS changed in the resolution.
5. **Update prs/BG-DD.md:**
   - describe the merge round;
   - say that it lands after GP-5;
   - say that UI-1 takes the build bugs BG-DD found: the fallback link that is invisible on light, the stash toast, and the cut-off sidebar row (recovery/PACKAGES-R1.md, "UI-1").

## Isolation
- Use only ports 48921 to 48929. Other jobs use 48711 to 48919 and 48931 to 48939, and the owner's app uses 4000.
- Use your own BOATHOUSE_DATA_ROOT, TMPDIR and user-data-dir under P/wt.noindex/qa-tmp.
- Never touch P/wt.noindex/int-1227 or P/wt.noindex/int-1227-base.
- Heavy jobs go through heavy.sh.
