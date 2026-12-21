# LG-RAIL main-session note 8 (feat/lg-rail, cc316e03b)
Verdict: changes.

Written by the main session on 2026-12-21 at 08:19, after review 7 passed cc316e03b (native-mac/reviews/LG-RAIL-7.md). Review 7's closed items stand, and the owner has round 7's before and after sheets. This is a merge round.

## Why
- NM-S1, the CSS value sweep, lands first, in the INT-1227 test now running. NM-S1's head 15da7dc2a passed review 6 and contains build 64e5c75a4.
- `git merge-tree` against 15da7dc2a conflicts in four files:
  - packages/desktop/src/renderer/src/components/hostpressure.css;
  - components/rail-resize.css;
  - liquid-sidebar.css;
  - a file under plugins/waiting/.
- GP-5 carries NM-S1, which is why LG-RAIL also conflicted with GP-5 in the same files.
- LG-RAIL is 63 commits behind build.

## Blocking

1. **Merge NM-S1's head.**
   - Run `git fetch origin`, then `git merge --no-ff origin/feat/native-mac-nm-s1`. First confirm that ref is 15da7dc2a. If it has moved, stop and report.
   - 15da7dc2a contains build 64e5c75a4, so do not merge build separately.
   - Resolve each conflict like this:
     - wherever the sweep changed a value, use NM-S1's token;
     - keep LG-RAIL's structure and its own rules;
     - never bring back a literal that the sweep replaced.
2. **Checks after the merge:**
   - `node scripts/nm-s1-sweep.mjs --check` reports 0 files;
   - run `pnpm ui:ref`, and if docs/ui/REFERENCE.md changed, commit it in its own commit;
   - uiReference.test.ts passes three times.
3. **Runs:**
   - native-mac-guards, design-qa and design-tokens. Build has six known design failures, listed in /private/tmp/claude-501/i27-b-desktop.names. Any other failure is yours to fix;
   - LG-RAIL's own unit tests, desktop typecheck and `pnpm test:scoped --no-e2e`;
   - LG-RAIL's e2e spec or specs with small-dark and large-dark, after a fresh build. Review 7 noted that the e2e re-run on the final merge was left undone; this round does it;
   - the 760x480 check.
4. **Shots.**
   - If the resolution changed any value in a rule LG-RAIL owns, take the default and 760x480 sheets again, glass on and off.
   - Compare them with round 7's sheets. They must look the same except where an NM-S1 token changed a value. List every visible difference in the PR body.
5. **Order.**
   - LG-RAIL lands after GP-5. The owner asked for a rail foot with only Settings, Library and +, and GP-5 gives PRs and Issues their place in coding tabs.
   - GP-5 is in its own merge round now. Do not merge GP-5. The main session checks LG-RAIL against GP-5's new head afterwards.
6. **Update prs/LG-RAIL.md:** add the merge round and its results.

## Keep
- The worktree P/wt.noindex/lg-rail-before stays. Do not remove it.

## Isolation
- Use only ports 48931 to 48939. Other jobs use 48711 to 48919, and the owner's app uses 4000.
- Use your own BOATHOUSE_DATA_ROOT, TMPDIR and user-data-dir under P/wt.noindex/qa-tmp.
- Never touch P/wt.noindex/int-1227 or P/wt.noindex/int-1227-base.
- Heavy jobs go through heavy.sh.
