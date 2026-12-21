# LG-RAIL review 5 (feat/lg-rail, bec281ba78908989fc0af71ce59f5890c7f06b70)
Verdict: changes.

## Closed items (LGR-7 checked item by item, plus review 4 blockers)
- Review 4 blocking 1, foot: Sidebar.tsx foot (`<div className="rail-nav">`) is exactly three Tiles: New Bot, Library, Settings, no glass branch. No Search tile, footer links, Update tile, `rail-nav` PluginPanels, More tile, fitFoot/footSlots; lib/railFoot.ts, railFooter.ts, railTime.ts deleted. Verified in the diff.
- Review 4 blocking 2, base: `git fetch origin`; HEAD is 0 behind origin/build; `git merge-tree --write-tree --name-only origin/build HEAD` returned a tree with no conflicts.
- Home 1 (omnibox): File > Open… with Cmd+K already exists (test asserts the chord).
- Home 3 (Usage): "Open usage" is the first section on Settings > Models.
- Home 4 (Update): `rail-update-dot` only while `useUpdateReady().show`; UpdateReady banner on Settings; both Check for Updates… items navigate `update:open` -> bus `open-update` -> dialog. Dialog wiring exists (see blocking 1 for its text).
- Home 5 (waiting): Window > Waiting for You (`waiting:open`) and palette "Waiting for you" open the `host` panel (slot `shell`, rendered by App.tsx:138) as a dialog; Dock badge in main/tray.ts unchanged; Bot tiles keep `rail-count`. `rail-nav` Dev mode warning is in `createPluginHost` (once per plugin and slot, only in Dev mode).
- Home 7 (footer prefs): railFooter, Settings switches and registry row removed (registry counts updated).
- railFoot3.test.ts fails without the fix: I checked out 7d5d06444 versions of Sidebar.tsx, Settings.tsx, main/index.ts, waiting/surfaces.tsx, waiting/index.ts, pluginHost.ts and context.tsx over head; railFoot3 failed (0 pass, 1 fail, import of `retiredSlotWarning`). Restored with `git checkout HEAD -- <same files>`; `git status` clean.
- Screenshots opened: foot-glass-short-rail, foot-solid-short-rail, glass-large-rail, glass-large-window, glass-minimum-window-rail, glass-minimum-window-window, and the variants glass-dark-increase-contrast-minimum-window, glass-dark-reduce-transparency-narrow-short-window, glass-light-narrow-short-window, solid-dark-narrow-short-window. Foot is three buttons with no clipping, no overflow past the rail, the Bot list scrolls above the foot, the pressure notice tile is inside the rail, Increase Contrast and Reduce Transparency apply.

## Blocking
1. **Update dialog tells the user "Everything is up to date." when it does not know.** `components/UpdateEverything.tsx` renders that text whenever `!sum.show` on the confirm step. `summarize()` is false for phases `checking`, `manual` (unpackaged, no token, wrong track), `error`, `idle` and `up-to-date`. Probe (written in `src/test/zz-probe-upd.test.ts`, removed afterwards): `summarize({phase} , null, []).show === false` for all five phases, so it passes for each. Repro: Check for Updates… now runs `checkForUpdates()` and opens the dialog at once; the user sees "Everything is up to date." with Done while the check is still running, and after a failed check or a copy that cannot update itself. Before this branch, `checkFromMenu` / `checkForUpdatesNow` showed native dialogs with the real outcome (error, manual reason, track). Expected: the dialog shows "Checking for updates…" during `checking`, the error or manual reason for `error` and `manual`, and "Everything is up to date." only for `up-to-date`. A removed function's home must not drop its outcomes. Fix direction: read `useDesktopUpdate()` phase in the dialog and branch on it; add a test per phase that fails on this head.
2. **Main after shots are stale and under the veil.** `after-r5/glass-large-window.png` and `glass-minimum-window-window.png` (and, by name, the `solid-*` and `glass-short-and-wide-*` window shots) still show the "Starting Tabs…" placeholder over the chat; the handoff says only the variants spec was fixed to wait for the veil. Retake them after the veil, at the smallest allowed window. Not verified: native capture tool shots (handoff admits none were taken; spec asked for chat-main and chat-main-narrow in glass-light, glass-dark and solid-dark through it).
3. **Merge order not confirmed.** GP-5 must merge before this package; I did not check its state. The main session must confirm.

## Minor
- Tests for the update dot, menu navigation and waiting door are regexes over source text, not renders; they would pass if the code were dead. At least the update dialog (blocking 1) needs a render or logic test.
- Glass `railMin` is still 220 in `lib/railWidth.ts` (carried from review 3).
- Handoff reports 5 guard failures and several e2e failures "not baselined"; I did not baseline them either.
- The new `scrollIntoView` effect that keeps the active Bot in view is not in the spec; PR body should mention it. The classic rail's pressure notice is now a tile (carried).
- `+` lost `shortcut="new"` data attribute (the old Search tile carried it); check the shortcut badge is not expected there.

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 0; `git merge-tree --write-tree --name-only origin/build HEAD`: clean.
- `pnpm -C packages/desktop run typecheck` through heavy.sh: exit 0 (`scratchpad/lgr5rev-tc.log`).
- `pnpm test:scoped --no-e2e` through heavy.sh: exit 0, desktop 45 of 45 (`scratchpad/lgr5rev-scoped.log`).
- `tsx --test railFoot3.test.ts` plus my probe: 8 of 8 pass on head (`lgr5rev-probe.log`); railFoot3 on the 7d5d06444 sources: fails (`lgr5rev-proof.log`).
- I did not re-run the Playwright e2e specs; the fixer's results stand unverified by me.
- Probe file removed; `git status` clean.
