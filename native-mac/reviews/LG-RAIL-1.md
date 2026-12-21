# LG-RAIL review 1 (feat/lg-rail, e3b223a79072461daad8a6e0a86a41a096cba31a)
Verdict: changes.

## Closed items
- Base: 0 commits behind origin/build; `git merge-tree --write-tree origin/build HEAD` is clean (no conflicts).
- LGR-1/LGR-5: no `rail-row`, `railTime`, `asRow` or preview/time/name-filter code remains in Sidebar.tsx or the CSS; `railTime.ts` and its test are deleted; `--g-sidebar-w`, `--g-row-h`, `--g-av` are gone. The after shot chat-main__glass-dark shows the narrow icon rail with no names, previews or times.
- LGR-2: the `rail-avatar` slot and the classic sizes are back. The shot shows each Bot's own icon.
- LGR-3: the CSS is `html.glass`-gated and uses rim, sheen and `--material-sidebar`. It has no `backdrop-filter`. The selected Bot is a tinted 16 px plate (seen in the shot).
- LGR-4: `Tile` always returns `Tip`. `aria-label` is set. The native `title="New Bot"` is replaced by `Tip`.
- Added test `sidebar-glass-rail.test.ts`: 10 of 10 pass at HEAD. With the parent versions of the 6 source files and railTime.ts checked out over the fix, I got 1 pass and 9 fail, as the fixer claimed. I restored the tree afterwards, and `git status` is clean.
- Typecheck `pnpm -C packages/desktop typecheck` passes (my own run).
- `pnpm test:scoped --no-e2e` passes (my own run; 10 tests, 0 fail).

## Blocking
1. Screenshot evidence is incomplete, and the PR body overstates it.
   - The PR body cites `after-increase-contrast`. That folder does not exist.
   - There is no zoom crop of the rail.
   - `after/` has no chat-main-narrow__solid-dark. It has no glass-light reduce-transparency shot either (only glass-dark).
   - Each of `after/` and `after-reduce-transparency/` has a `_failed/console.log` (a 400 response).
   - The brief requires chat-main and chat-main-narrow in glass-light, glass-dark and solid-dark, a rail zoom, and glass-dark with --reduce-transparency and with --increase-contrast.
   - The Increase Contrast path (LGR-6) has therefore never been seen.
   - Fix direction: re-capture the missing shots with the capture tool (ports 46100-46149) and correct the PR body.
2. LGR-6 classic parity is unproven.
   - The planned parity test (glass off against a snapshot from build) was not written. Parity rests on source-text assertions only.
   - The glass-off rail is not covered by an after shot (solid-dark is present only for chat-main).
   - Fix direction: add a before/after solid-dark rail crop, and ideally a test that compares the glass-off `Tile` markup to the build version.
3. The full-suite claim is unverified: 37 failures, with no baseline on the parent.
   - I did not run the full suite. Sidebar.tsx is not a plumbing file in pkg-common.md, so scoped is enough for me.
   - The "none touch this package" claim stays unproven until a baseline of the same 37 on origin/build exists.
   - Fix direction: run those failing files on the parent and show that they fail there too.

## Minor
- Bot, crew and site tiles are bare at rest and get glass only on hover or selection. The spec records this as a decision. The owner may want glass circles at rest.
- `+` sits above Library in the foot. The spec recorded it as an open call.

## Commands run
- `git fetch origin`, then `git rev-list --count HEAD..origin/build` (0), then `git merge-tree` (clean).
- `heavy.sh pnpm -C packages/desktop typecheck` (pass).
- `heavy.sh pnpm test:scoped --no-e2e` (10 pass, 0 fail).
- Revert-proof of `sidebar-glass-rail.test.ts`: 1 pass, 9 fail. The tree was restored.
