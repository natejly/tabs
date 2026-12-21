# NM-S2 handoff (merge round, feat/native-mac-nm-s2, 4eca3c653)

Applies to pushed head 4eca3c653 (merge of origin/build fe78bb0a8 into 440fdc509, 2026-12-21). Landed with no QA on the owner's instruction.

## What was done
- git merge --no-ff origin/build. 11 conflicted files, all CSS under packages/desktop/src/renderer/src/:
  styles.css (8 hunks), components/addressbar.css, components/bookmarksbar.css (2), components/rail-bots.css, components/rail-sites.css, liquid-sidebar.css, openbot.css, plugins/avatar/avatar.css, plugins/claude-code/tab/tab.css (2), plugins/claude-code/tab/view.css, plugins/pulls/pulls.css (2).
- Resolution: every conflict hunk took build's side (git merge-file --theirs against stages 1/2/3), then `node scripts/nm-s2-sweep.mjs` re-applied NM-S2's rules (cursor, scrollbar, hover/press). It changed exactly those 11 files and nothing else. The hand rules (html cursor default in styles.css) survived.
- No test assertions were dropped from either side (no test files conflicted).

## Checks (worktree root, node 22.23.5)
- git diff --check origin/build: clean; no conflict marker lines in changed files.
- node scripts/nm-s1-sweep.mjs --check: 0 files. node scripts/nm-s2-sweep.mjs --check: 0 files.
- pnpm ui:ref: docs/ui/REFERENCE.md unchanged (no extra commit).
- HEAVY_SLOTS=3 heavy.sh pnpm -C packages/desktop typecheck (node + web): rc 0 (log in scratchpad tc.log).
- Not run (owner said no QA): unit tests, nm-s2-sweep.test.mjs, Playwright, e2e.

## Left / pitfalls
- Only desktop was touched, besides scripts/nm-s2-sweep*. Hand edits NM-S2 made in the conflicted files that the sweep does not cover would have been lost to build's side; a diff against 440fdc509 for those files showed only small sweep-shaped changes.
- First push attempt timed out on network; the retry succeeded as a fast-forward.
