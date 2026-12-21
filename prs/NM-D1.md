# NM-D1: window behaviour (NM-017, NM-019, NM-020, NM-021)

## What changed and why
- NM-017: Cmd+W closes the window, Cmd+Q quits at once; "Warn before quitting" defaults to off everywhere.
- NM-019: theme-first window colour (no dark flash on a light start), Dock reopen without stealing activation, no UI zoom on the main window, full-screen restore.
- NM-020: traffic lights measured and placed at x 12/35/58, y 19; vars `--traffic-x/-cy/-w` published.
- NM-021: pop-out and helper windows share the unified chrome; no white in dark.

Review 1 passed (native-mac/reviews/NM-D1-1.md).

## Round 2
- Merged origin/build 2548415c6 (merge commit e45a0593c). Clean, no hand-resolved files. No source changed.
- Typecheck: protocol, siwc, daemon, server, desktop pass.
- `pnpm test:scoped --no-e2e`: 63 pass, 1 fail. The failure is `popOut.test.ts` "pop-out channel set covers every desktop method...", EISDIR on the new folder `plugins/docs/inplace/` from build commit 0d13ca157 (P132). It fails on origin/build too. A recursive scan would also show `desktop:downloadFile` (used in Markdown.tsx) missing from POPOUT_CHANNELS in main/ipc.ts. Left for the owner of that area; ipc.ts is shared with QF-H #1775.

## Round 4
- Merged origin/build (bf76608f6), clean. Guard baseline keeps NM-D1's tightening; native-mac-guards.test.ts 27 pass.
- `privateAllow.test.ts` and `privatePopupAllow.test.ts` mocks of `main/window.ts` now provide `windowBg` (they failed with "does not provide an export named 'windowBg'"). Both pass.
- Removed the stale "A single ⌘Q only shows a hint..." key from 9 locale files (NM-D1 reworded that setting); i18n.test.ts 7 pass.
- Full desktop suite: the only failing names are on the INT-1222 base list.

## Round 3
- `popOut.test.ts` channel-coverage test now scans the viewer plugin folders recursively (`.ts`/`.tsx` only), fixing the EISDIR on `plugins/docs/inplace/`.
- The recursive scan exposed a real gap: `Markdown.tsx` calls `window.desktop.downloadFile`, but `desktop:downloadFile` was missing from `POPOUT_CHANNELS` (`main/ipc.ts`), so Download in a pop-out viewer would be refused. Added it (it only copies a file under home or tmp into Downloads).
- Proof: with the recursive scan on the parent `ipc.ts`, the test fails with "downloadFile missing from POPOUT_CHANNELS". Now popOut.test.ts 14 pass; `pnpm test:scoped --no-e2e` all green; desktop node and web typecheck pass.

## Behaviour the owner will notice
Cmd+Q no longer asks; Cmd+W closes the window.

## Screenshots
Before and after: audit-1219/native-mac/shots/NM-D1/.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
