# LG-RAIL review 4 (feat/lg-rail, 7d5d0644441b683878d8818dc9500d522446200e)
Verdict: changes.

Scope of this review: the spec's banner says review 4 must check LGR-7 (the three-button foot) item by item. The branch does not implement LGR-7, and the base is stale and conflicts, so I stopped at those two blockers. I did not run the typecheck, scoped tests or e2e on this head; their results would not change the verdict.

## Closed items (carried from review 3, by reading the round 4 diff only)
- Review 3 blocking 1 (typecheck, `.ts` suffix in railFoot.test.ts import): commit 915c82f61 removes the suffix. Not re-run by me.
- Review 3 blocking 2 and 3: commit 7d5d06444 adds `e2e/pr/feat-lg-rail-variants.spec.ts`. Not run by me.

## Blocking
1. **LGR-7 is not built; the foot still has more than three buttons.** Repro: `grep -n "fitFoot\|footSlots\|railFooter\|rail-nav\|More" packages/desktop/src/renderer/src/components/Sidebar.tsx` at this head hits:
   - line 9 imports `FOOTER_LINKS, useFooterHidden, setFooterHidden` from `lib/railFooter`;
   - line 40 imports `fitFoot, footSlots` from `lib/railFoot`;
   - line 498 `usePanelCount('rail-nav', ...)`, lines 529, 580 and 581 render `PluginPanels slot="rail-nav"`;
   - lines 583 and 584 render the `More` MenuTrigger tile.
   Expected: the foot is exactly + / Library / Settings, with no Search tile, footer links, Update tile, `rail-nav` slot or More tile, and the overflow code, `lib/railFooter.ts` and the Settings > Appearance footer switches deleted. The spec calls any fourth control in the foot blocking. Fix direction: implement the spec section "Owner change, 2026-12-20 about 21:05" in full, including every removed item's new home (omnibox menu item, Settings > Models Usage entry, Settings update badge dot and "Check for Updates…" opening the Update dialog, Window-menu "Waiting for You", Dock count, `rail-nav` Dev mode warning, docs), plus the tests the spec lists, each proved to fail on the parent.
2. **Stale base, conflicts.** `git fetch origin`: HEAD is 34 commits behind origin/build. `git merge-tree --write-tree --name-only origin/build HEAD` reports conflicts in:
   - `packages/desktop/src/renderer/src/lib/railTime.ts`
   - `packages/desktop/src/renderer/src/liquid-sidebar.css`
   - `packages/desktop/src/renderer/src/openbot.css`
   - `packages/desktop/src/renderer/src/ui/glass.css`
   Fix direction: `git merge origin/build`, keeping every build change (NM-A2, NM-S1 and I18N work) wherever the rail still uses it. railTime.ts was modified on build while deleted here; decide with the NM-A2 notes and drop it only if nothing else uses it.
3. **Merge order.** The spec requires GP-5 to merge before this package. I did not check GP-5's state; the main session must confirm before merging.
4. **Not verified (everything else):** typecheck, `pnpm test:scoped --no-e2e`, round 4 e2e, revert proofs and the after screenshots at the minimum window were not re-run on this head, because the foot will change and the base must be merged first. Review 5 must run all of them, including opening every after screenshot (minimum window, Increase Contrast, Reduce Transparency, pressure notice) for the new three-button foot and a short-window crop showing the Bot list scrolling above the three buttons.

## Minor (carried from review 3, still open)
- `useLayoutEffect` in `Sidebar` has no dependency array (it goes away with the overflow code).
- Glass `railMin` is 220 in `lib/railWidth.ts`, left over from the rows.
- The classic rail's pressure notice is now a tile, a visible change with glass off; keep it in the PR body's behaviour changes.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` gave 34.
- `git merge-tree --write-tree --name-only origin/build HEAD`: conflicts in the four files above.
- The grep above for the foot code.
- No probe files were written; `git status` was clean and is unchanged.
