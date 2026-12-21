# GP-6a review 2 (feat/gp-6a-quiet-coding, 56ad55462)
Verdict: changes.

## Closed items
- Base: 0 commits behind origin/build; `git merge-tree --write-tree origin/build HEAD` is clean (diff against build still carries stacked GP-2/QF-E2 commits; merge order matters).
- Review 1 blocking 1 (row not first / Enter ran another row): spec now waits for the `Start a coding session…` row, asserts it is first, then Enter. Ran myself: e2e `feat-gp-6a-quiet-coding.spec.ts` at small-dark and large-light, 4 passed (g6r2-e2e.log), after a fresh electron-vite build (exit 0).
- Round-2 code change (150 ms delay before `requestCodeComposer` in palette.ts `startIn`): the updated ccPalette.test.ts fails at parent palette.ts (a3048cd05: 1 pass, 1 fail) and passes at HEAD (2 pass, 0 fail). Restored with `git checkout HEAD --`; git status clean.
- Review 1 blocking 3 (fixture deviation): recorded in prs/GP-6a.md.
- Typecheck run by me: desktop tsconfig.web.json, server, protocol all exit 0. `pnpm test:scoped --no-e2e` from the worktree root: exit 0 (g6r2-done.log, g6r2-scoped.log).
- Core seam still names no plugin (codingRows.ts glob); botHas and the single rule unchanged from review 1.

## Blocking items
1. **Not verified / visible defect in the after shot at the smallest window (900x600 small-dark).** `audit-1219/prs/shots/GP-6a/quiet-newtab-small-dark.png` and `cmdk-row-small-dark.png` show the New tab page cut off at the left edge of its pane: the page's search box, headings and rows are hidden behind a blank dark chat column, so only fragments are visible ("Other bookmarks", a half search pill, "Live", a column of "Stop" buttons). A floating Bot avatar panel overlaps the "Stop" labels ("Stop" clipped by it at the right edge). The package's claim (no coding row on the quiet New tab) cannot be seen in this shot because the region where the rows would be is not rendered/visible, and the clipping/overlap is the kind of defect the review brief makes blocking when the surface shows it, whether or not this package caused it.
   - Repro: open the shot, or run the spec with `GP6A_SHOTS=<dir>` at the small-dark project.
   - Fix direction: capture the quiet New tab at 900x600 so the whole page is visible (for example close or narrow the chat column, or use the stage layout the New tab has at that width), and if the clipping is a real layout bug at 900x600, fix or record it as an owner-visible pre-existing issue with its owning package; also add a shot of the "in use" state (project added) showing the rows present, since no shot shows the positive case.
2. **No shot of a coding-in-use New tab.** Only the quiet state and the ⌘K row are pictured. The behaviour change has two sides; the "rows come back" state (test 2) has no after picture. Add one at small and large.

## Minor
- `inUseCache` is still not cleared when a project or session is created (10 s stale New tab). Recorded by the fixer; consider `inUseCache.clear()` on project add.
- `startIn` now delays `requestCodeComposer` by a fixed 150 ms for every caller (project rows too). It is a timing workaround for the ⌘K close restoring focus; it passed 4/4 here but is a possible flake source on a slow machine.
- Large-light shot is fine: no clipping, quiet Computer group, ⌘K row first, no rows overlapping.

## Commands
- Script `/private/tmp/claude-501/s/466517303421/scratchpad/g6r2.sh` (tsc x3, test:scoped --no-e2e, canvas-kit, electron-vite build, playwright spec at small-dark and large-light); logs g6r2-*.log in the same folder: tcd 0, tcs 0, tcp 0, scoped 0, build 0, e2e 0 (4 passed).
- Fails-without-fix: `tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test src/test/ccPalette.test.ts` at parent palette.ts (g6r2-pf.log: 1 fail) and at HEAD (2 pass).
- No probe files were created; worktree clean at 56ad55462.
