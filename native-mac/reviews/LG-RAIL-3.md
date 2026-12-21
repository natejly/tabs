# LG-RAIL review 3 (feat/lg-rail, ed40ac50466b8a24d7b932f11f70e152cf52b3c7)
Verdict: changes.

## Closed items
- Base: `git fetch origin` worked. HEAD is 0 commits behind origin/build, and `git merge-tree --write-tree --name-only origin/build HEAD` is clean (prints only a tree id).
- Scoped tests: `heavy.sh pnpm test:scoped --no-e2e` gave 22 tests, 22 pass, 0 fail (I saw it finish).
- Main-session blocking 3 (text under tiles): read the diff. The crew `rail-label` is now `!glass` only and `caption` is `names && !glass`. Glass tiles render no text. Names are in `Tip` and `aria-label`. I did not run the e2e that asserts this.
- Main-session blocking 1 (banner), by code and shots: `HostPressureNotice` is now one `rail-tile hp-tile` with `aria-label`/`Tip` carrying `pressureText`. The cards sit in a `Popover` with `role="dialog"`. In the minimum-window shots (glass and solid) the tile sits inside the rail, with no overflow and no clipped text.
- Main-session blocking 2 (short windows), by code and shots: `fitFoot` and `footSlots` move foot buttons into a `More` `MenuTrigger`. Search, Settings and the bell stay. The active Bot is scrolled into view. In `after-r3/*-minimum-window-window.png` (glass and solid, 760x480), the foot is `+`, Search, Settings and More, plus the notice tile. Bot 20 is selected and visible, and nothing leaves the window. I opened `glass-minimum-window-window`, `solid-minimum-window-window` and `glass-large-window`. I did not open the other nine shots (the `-rail` crops and the short-and-wide pair).

## Blocking
1. **Typecheck fails.** Repro: `HEAVY_SLOTS=3 sh heavy.sh pnpm -C packages/desktop typecheck` from the worktree gives exit 2 with `src/test/railFoot.test.ts(3,36): error TS5097: An import path can only end with a '.ts' extension when 'allowImportingTsExtensions' is enabled.` The test imports `'../renderer/src/lib/railFoot.ts'`. Round 3 claimed the typecheck passed, so it was not re-run after the test file was added in cfccef04a. Other tests in the repo import without the extension (for example `../renderer/src/lib/accelerator`). Fix direction: drop the `.ts` suffix in that import, then re-run the typecheck.
2. **Not verified: the native-Mac before and after recapture** (main-session blocking 4). Round 3 offers Playwright shots instead (`after-r3`). They have no build-baseline "before" taken from the same seed, and no Increase Contrast, Reduce Transparency, glass-light or banner-forced capture through the capture tool. The brief asks for exactly those. The `after-r3` set is glass and solid dark only, so Increase Contrast, Reduce Transparency and glass-light at the minimum window are not shown. Fix direction: add a capture flag or equivalent, or take Playwright shots of those variants at 760x480 and at the narrow size, with the notice on.
3. **Not verified: the round 3 e2e and the revert proofs.** I did not run `e2e/pr/feat-lg-rail.spec.ts`, so the six e2e tests are unconfirmed. The heavy.sh queue was at pressure level 2 for about 30 minutes. I also did not run the revert-proof for `railFoot.test.ts` or the new `sidebar-glass-rail.test.ts` tests. Both must be run after the typecheck fix. The e2e needs an Electron build, so run it with HEAVY_SLOTS=2.

## Minor
- In the minimum-window shots the Bot list is clipped by the notice tile. A purple Bot is cut at the tile's top edge, with no scroll fade. The scroll clip is expected, but the fade from docs/ui/REFERENCE.md would read better.
- The classic rail's notice is now a tile too, a visible change with Liquid Glass off. It fixes a real bug, and PR-BODY line 44 mentions it. Keep it in the PR body's "behaviour changes" section.
- `useLayoutEffect` in `Sidebar` has no dependency array, so the ResizeObserver is rebuilt on every render. It works but is wasteful.
- Glass `railMin` is 220 in `lib/railWidth.ts`, left over from the rows (the fixer noted it).

## Commands run
- `git fetch origin`, `git rev-list --count HEAD..origin/build` (0), `git merge-tree` (clean).
- `heavy.sh pnpm -C packages/desktop typecheck`: fail, exit 2, the one error above.
- `heavy.sh pnpm test:scoped --no-e2e`: 22 of 22 pass.
- No probe files were added, the tree is unchanged, and `git status` is clean.
