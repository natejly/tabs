# LG-RAIL review 7 (feat/lg-rail, cc316e03b)
Verdict: pass.

Head reviewed: cc316e03b15b5a3e44530b007a845051ae105f60. The worktree was clean before and after my runs.

## Base
- `git fetch origin`: the branch is 0 commits behind origin/build (`git rev-list --count HEAD..origin/build` = 0).
- `git merge-tree --write-tree --name-only origin/build HEAD` printed only a tree id: no conflicts.

## Closed items (blocking list of LG-RAIL-main7.md)
1. Merge with build: current, clean. The three earlier conflicts hold both sides in the final diff:
   - main/index.ts: `checkForUpdates` is used by the menu callbacks, which start a check and navigate `update:open`.
   - lib/bus.ts: build's `'entry'` event is kept, plus `'open-waiting'` and `'open-update'`.
   - settings-registry.test.ts: counts 358 and 290, and the registry row is a REMOVED_SETTINGS entry.
2. Active Bot hidden at the minimum window with the notice: fixed.
   - Sidebar.tsx has a ResizeObserver on `.rail-scroll` that calls `scrollIntoView({block:'nearest'})`. rail-sites.css has `scroll-padding-block`.
   - My e2e run on the rebuilt head: feat-lg-rail 6 of 6, with feat-lg-rail-foot, feat-lg-rail-variants and fix-rail-nav, 22 of 22 passed (`qa-tmp/lgr-rev7/e2e.log`).
   - Failure proof: with the parent Sidebar.tsx (b3517e401) checked out over the fix and rebuilt, feat-lg-rail.spec.ts fails 6 of 6 ("active tile fully visible with the notice"; `proof-e2e.log`). Restored; git status clean.
   - I opened the after shots at 760x480 with the notice in glass-light, glass-dark, solid-light and solid-dark, and in narrow glass. The active Atlas tile is fully inside the list in all of them. The next tile shows as a clipped tile (normal scrolling), and it never overlaps the notice tile or the foot.
3. Update dialog strings through t(): done. `updateLine` and `nothingToUpdateLine` use `t()`. The pseudo-locale test brackets every line.
4. No status says "Not checked yet.": done (`nothingToUpdateLine(null)`).
   - Failure proof for 3 and 4: with updates.ts from b3517e401, `updateDialogPhases.test.ts` has 6 pass and 2 fail ("with no status yet..." and "every phase line goes through t()"; `proof-unit.log`). Restored; clean.
5. Native capture-tool shots: present. 12 runs a side, plus 12 contact sheets each.
   - I opened all 12 after sheets: default and 760x480, with and without the notice, for chat-main, chat-main-narrow and a11y (Increase Contrast and Reduce Transparency).
   - Checked in every sheet: nothing clipped at a window or panel edge; the notice tile and the three-button foot (+, Library, Settings) are inside the rail; nothing overlaps; no control is pushed out of the window; the active plate is in view.
   - The smallest window (760x480), the notice, Increase Contrast and Reduce Transparency are all covered.
   - Solid cells of the narrow sheets say "not captured". The tool only shoots that surface in glass. This is not a failure.
6. e2e baseline on build: the PR body and spec list the same four failures on both sides, with logs. All four fail on build too. I did not re-run them (see minor 3).
7. PR body: prs/LG-RAIL.md has the owner's list (three-button foot, where Search, More and the bell went, the notice tile, active Bot scrolling into view, Update dialog line) and says the merge was checked hunk by hunk.

Round 5's `python -c` and `sed -i` edits: the final three-dot diff has no stray or generated artifacts. The edits are in the package's own files and match the spec. I found nothing unintended.

## Blocking items
None.

## Minor items
1. The Update dialog shows "Not checked yet." for the instant before `useDesktopUpdate` returns its first status, even when a check already ran. It is harmless, and it is correct for a fresh start.
2. The list has no fade where the next tile is clipped above the notice or the foot. This is the review 4 style minor, and it is cosmetic.
3. fix-r4-friction, fix-r6-waiting-routines and fix-routines-waiting-r3 (4 steps) were not re-run by me. I took the author's baseline.
4. `i18n check` still lists WorktreeSettings.tsx. That file is build's, not this package's.

## Commands (node 22 PATH first; all through heavy.sh; TMPDIR=wt.noindex/qa-tmp/lgr-rev7)
- `pnpm -C packages/desktop run typecheck`: exit 0 (`tc.log`).
- `pnpm test:scoped --no-e2e`: exit 0 (`scoped.log`; protocol 6 of 6, desktop 57 of 57).
- Unit run: updateDialogPhases, updates, railFoot3, sidebar-glass-rail, i18n and railWidth tests. 43 pass, 0 fail (`unit.log`).
- Build with native-mac/tools/build.sh on the head: exit 0 (`build.log`).
- e2e (`playwright --project=large-dark` on feat-lg-rail, feat-lg-rail-foot, feat-lg-rail-variants and fix-rail-nav): 22 passed (`e2e.log`).
- Failure proofs: described in closed items 2 to 4.
- I wrote no probe files, so there was nothing to clean up. git status is clean.
