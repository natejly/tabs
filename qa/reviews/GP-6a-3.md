# GP-6a review 3 (feat/gp-6a-quiet-coding, 80e12fa3635f55d0166bb60dff059bf1e650b698)
Verdict: changes.

## Closed items
- Base: 0 commits behind origin/build; `git merge-tree --write-tree --name-only origin/build HEAD` clean.
- Review 2 blocking 2 (no in-use shot): inuse-newtab-{project,bot}-{small-dark,large-light}.png exist; I opened each. Project shot shows "Start coding session" first in Computer; Bot (Coder) shot shows it too.
- Review 2 blocking 1, large-light: quiet-newtab-large-light, inuse-*-large-light, cmdk-row-large-light all opened: whole page visible, no clipping, quiet Computer group has only New terminal and the computer, Cmd-K row first.
- Product code unchanged since 56ad55462 (`git diff 56ad55462..HEAD --stat`: only the e2e spec, 14 lines). Review 2's fails-without-fix proof for ccPalette.test.ts therefore still applies.
- Typecheck run by me: desktop tsconfig.web.json 0, server 0, protocol 0. `pnpm test:scoped --no-e2e` exit 0 (43 pass, 0 fail in the final summary). electron-vite build 0. e2e spec small-dark + large-light: 4 passed (24 s).
- Worktree clean (git status empty); I did not set GP6A_SHOTS so the shots were not overwritten.

## Blocking items
1. **Overlap visible at 900x600 in three after shots.** In `quiet-newtab-small-dark.png`, `inuse-newtab-project-small-dark.png` and `cmdk-row-small-dark.png` the floating Bot avatar edge tab sits on top of the "Stop" labels of the Local servers rows ("Stop" is cut to "Stop" fragments on rows localhost:5000/7000 or 4000/5000). The New tab page is this package's surface, so under the review brief this is blocking even though the fixer says the Stage layout predates the package.
   - Repro: open the shots, or run the spec with GP6A_SHOTS at the small-dark project.
   - Fix direction: either fix the overlap (give the Local servers list right padding or move the edge tab, in whichever package owns Stage, with a test or shot proving it) or, if the owner decides it belongs to another package, have the main session record that decision and the owning package id in the PR body; a note in the handoff alone is not enough. Re-take the three shots after the fix.

## Minor
- `inUseCache` is still not cleared when a project is added (up to 10 s stale New tab).
- The 150 ms delay before `requestCodeComposer` in `startIn` is a timing workaround (4/4 stable here).
- The bot small-dark shot at 900 px hides the avatar overlap only because the list is short; the layout bug is the same.

## Commands
- Script /private/tmp/claude-501/s/466517303421/scratchpad/g6r3rv.sh (heavy.sh for all). Logs g6rv-*.log in the same folder; g6rv-done.log: tcd 0, tcs 0, tcp 0, scoped 0, build 0, e2e 0.
- No probe files created.
