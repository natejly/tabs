# LG-RAIL review 6 (feat/lg-rail, f46f340bd0f4ecc6f2e8e2f1f1c5b9a1c3a8d5e2)
Verdict: changes.

(Head is the `git log` tip f46f340bd; the sha in the title is the short form, f46f340bd.)

## Closed items
- Review 5 blocking 1 (Update dialog says "up to date" when unknown): `nothingToUpdateLine(app)` in lib/updates.ts returns "Everything is up to date." only for `up-to-date` or no status, "Checking for updates…" for `checking`, and `updateLine()` for error, manual, idle. UpdateEverything.tsx renders it in a `role="status"` paragraph. Read in the diff bec281ba7..HEAD (4 files). The logic tests (updateDialogPhases.test.ts, 6 tests) cover each phase.
- Review 5 blocking 2 (stale main shots): after-r6/glass-minimum-window-window.png and solid-minimum-window-window.png opened; the "Starting Tabs..." veil is gone in both.
- Typecheck: `pnpm -C packages/desktop run typecheck` through heavy.sh, exit 0 (my run, $TMPDIR/lgr6rev-tc.log).
- `pnpm test:scoped --no-e2e` through heavy.sh, exit 0 (my run, $TMPDIR/lgr6rev-sc.log).

## Blocking
1. **Branch is stale and conflicts with build.** `git fetch origin`; `git rev-list --count HEAD..origin/build` = 24. `git merge-tree --write-tree --name-only origin/build HEAD` reports content conflicts in `packages/desktop/src/main/index.ts`, `packages/desktop/src/renderer/src/lib/bus.ts` and `packages/protocol/src/settings-registry.test.ts`. Fix: merge origin/build, keep both sides (build's additions to bus and the registry counts, plus this package's `open-update`, `open-waiting` and the removed `appearance.sidebar-links` row), then re-run the checks below on the merge result.
2. **Active Bot is scrolled out of view at the minimum window, in the package's own after shots.** `after-r6/glass-minimum-window-rail.png` and `glass-minimum-window-window.png`: the header says "Bot 20", but none of the four visible Bot tiles has the active plate. Only an ~8 px sliver of a fifth tile peeks out above the pressure notice tile (y about 537 to 545 in the 1520 x 960 shot); the notice tile sits directly over the list's end. `solid-minimum-window-*` shows the same sliver. The round 3 `scrollIntoView({block:'nearest'})` and the e2e assertion "active tile lies inside the list box" did not catch it (the box test passes while the tile is clipped to a sliver, so the assertion must check visible area, not only box containment). The brief makes an active item scrolled out of view a blocking item, and the notice is a state this surface shows. Repro: open the e2e `feat-lg-rail.spec.ts` at 760 x 480 with the notice forced, look at after-r6/glass-minimum-window-rail.png. Expected: the active Bot fully visible with its plate; actual: only a sliver. Fix direction: make the list's bottom padding or scroll-margin cover the notice tile and foot overlap (or stop the notice overlapping the list), scroll the active tile fully into view, and make the e2e assert the tile's intersection with the list's clipped rect is the full tile height.
3. **Merge order still unconfirmed:** GP-5 must merge before this package. I did not check GP-5's state; the main session must confirm.

## Minor
- `nothingToUpdateLine` returns raw English strings without `t()`; the original line was `t('Everything is up to date.')` and the neighbouring dialog strings use `t()`. The "Everything is up to date." string is now untranslated in the dialog (i18n regression; the i18n guard did not flag it because the string is in lib/updates.ts, like `updateLine`).
- With no status (`app` null) the dialog still says "Everything is up to date." (e.g. before the first status arrives); arguably should say it has not checked.
- The dialog wiring test is a regex over source text; the five phase behaviours are tested on the helper only, not on a render.
- Carried: glass `railMin` is 220 in lib/railWidth.ts; the `scrollIntoView` effect and the classic notice tile are behaviour changes the PR body must list; native capture-tool shots (chat-main, chat-main-narrow in the three variants) were never taken, only Playwright shots. Not verified: the capture-tool shots, so the spec's request for them is open.
- I did not open the after-r6 `glass-large-*` and `short-and-wide` shots beyond the two minimum-window ones; the blocking item above came from the minimum-window pair.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 24; `git merge-tree --write-tree --name-only origin/build HEAD`: 3 conflicted files.
- Typecheck and `test:scoped --no-e2e` via heavy.sh: both exit 0 (they ran on this head, not on a merge with build).
- Not run: Playwright e2e (needs a build and Electron slot; the queue was saturated) and the revert proof of updateDialogPhases.test.ts; the fixer's note says only the wiring test fails on the parent because the helper is new, which I accept by reading the diff (the helper does not exist on the parent).
- No probe files written; `git status` unchanged.
