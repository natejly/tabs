# GP-6a review 4 (feat/gp-6a-quiet-coding, 6d4b3a32f)
Verdict: changes.

## Closed items
- Review 3 blocking 1 (Bot edge tab over Local servers "Stop"): `.ntp` padding is now `72px 52px` (stage.css). I opened all 8 after shots in audit-1219/prs/shots/GP-6a/: in quiet-newtab, inuse-newtab-project and inuse-newtab-bot (small-dark and large-light) and cmdk-row (both sizes), the Stop labels and rows are clear of the edge tab; nothing is clipped or overlapping. Quiet New tab shows no coding row; in-use shots show "Start coding session" first; Cmd-K shows "Start a coding session..." first.
- Code: read the full diff (opt-in flag, `codingInUse`, `botHas`, `useCodingRows` seam via glob, palette `cc-start`). No new coreimports entry (core names no plugin).
- Typecheck run by me: desktop tsconfig.web.json 0, server 0, protocol 0.
- `pnpm test:scoped --no-e2e` exit 0 (pass 43, fail 0).
- electron-vite build 0; e2e spec small-dark + large-light: 4 passed (27.8 s), including the edge-tab check.
- Worktree clean after my runs (git status empty). No probe files created.

## Blocking items
1. **Stale base.** `git rev-list --count HEAD..origin/build` is 48. Build now holds GP-2 (PR #1815, this branch's stacked parent), INT-2, BG-SV2/3, QF-A/C1. `git merge-tree --write-tree --name-only origin/build HEAD` is clean, but git reports multiple merge bases and the three-dot diff still lists GP-2 files (`feat-gp-2-general-default.spec.ts`, `fixtures.ts`), so the branch is not rebased onto the merged GP-2. Build also changed `apps.ts`, `registry.ts` (BG-SV3 moved plugin knowledge behind hooks), `NewTabPage.tsx` and `OpenBox.tsx` neighbours, which this package edits; the results above are for the unmerged head, not the merge.
   - Fix direction: `git fetch origin && git merge origin/build`, regenerate nothing unless ui:ref differs, rerun typecheck, `test:scoped --no-e2e` and the spec, and re-take the shots only if they differ.

## Minor
- `inUseCache` is still not cleared when a project is added (up to 10 s stale New tab).
- The 150 ms delay before `requestCodeComposer` in `startIn` is a timing workaround.
- I did not rerun the fails-without-fix proofs: product code is unchanged since 56ad55462 apart from the stage.css fix, and the fixer's proof (parent css built, small-dark failed with 12 overlaps) is consistent with review 2's proof for ccPalette.test.ts; I did not independently repeat the css proof.

## Commands
- Script /private/tmp/claude-501/s/466517303421/scratchpad/g6r4rv.sh (all through heavy.sh); done log g6r4rv-done.log: tcd 0, tcs 0, tcp 0, scoped 0, build 0, e2e 0. Logs g6r4rv-*.log in the same folder.
- git fetch origin; rev-list count 48; merge-tree clean.
