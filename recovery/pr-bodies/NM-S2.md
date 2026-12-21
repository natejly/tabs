# NM-S2: CSS behaviour sweep (cursor, scrollbars, hover and press)

Branch `feat/native-mac-nm-s2`, stacked on `feat/native-mac-nm-s1` (not yet in build) plus origin/build `bbd7b0f67`. Merge NM-S1 first. Rows NM-010, NM-012, NM-013. Spec: `audit-1219/native-mac/NATIVE-MAC.md`, "NM-S2 Round 1".

## What changed and why
- **NM-010, arrow cursor.** `html { cursor: default }` (styles.css), one link rule in `ui/primitives.css` (`a[href], .link, .link-btn, .md a`), a text cursor on `textarea` and editable content. Every other `cursor: pointer` (about 190 declarations in 24 CSS files and the inline one in `BotEditor.tsx`) and every `cursor: not-allowed` is deleted. Resize cursors, `text`, `grab`, `zoom-in` stay. Guard G-01 baseline is now empty.
- **NM-012, native scrollbars.** Deleted the global `* { scrollbar-width: none }` and `::-webkit-scrollbar` rules, the five local `::-webkit-scrollbar` rules, every `scrollbar-width: none` outside the five horizontal strips (`.bs-list`, `.bs-bot-list`, `.top-rail .bs-scroll`, `.rail-sites-dock`, `.lib-pane-actions .lib-chips`), the `.codeblock pre` thin-bar override, and `NO_SCROLLBAR_CSS` with its `insertCSS` call in `main/web.ts`. Web pages in the browser area now show their own scrollbars. G-02 baseline is empty.
- **NM-013, no hover fill on rows, no press movement.** Every `transform`, `scale` and `translate` in an `:active` rule is gone (G-07 empty). A button (`.btn`, `.ui-btn`, `.chip`, `.g-round`, `.lib-chip`, `.mp-trigger`) darkens while pressed with the new `--fill-press` token (an overlay gradient, `transition: none`); rows, cards and tiles have no press change. Hover backgrounds on row, item, card and tile selectors are deleted (G-18 `#bg` 39 down to 12: menu items, toolbar icon buttons and `transparent` resets, kept on purpose). Reveal-on-hover trays that lacked it also open on `:focus-within`.
- **Reproducible.** `node scripts/nm-s2-sweep.mjs` applies every CSS change above and is idempotent; `--check` reports only. After a merge from build or another branch run it instead of hand-merging CSS. Test: `scripts/nm-s2-sweep.test.mjs`.

## Finding ids
NM-010 (C-04, S-04, X-01), NM-012 (W-06, T-21, C-03, S-03, X-02, B-04, B-09, B-32), NM-013 (C-25, X-06, S-31, T-20).

## Tests, and proof they fail without the fix
Proved on parent `aa889815f` (sources and CSS checked out from it, tests from the commit): `native-mac-guards.test.ts` + `webGuard.test.ts` 42 pass, 6 fail (G-01, G-02, G-07, G-18, G-21 `html-cursor-default`, and the webGuard "no scrollbar CSS injected" test); `nm-s2-sweep.test.mjs` 5 pass, 2 fail. On the fix: guards 27 pass 0 fail, sweep test 7 pass, webGuard test pass.
Also: desktop typecheck clean; `pnpm test:scoped --no-e2e` 137 pass, 6 fail, the same six as on origin/build (mode labels, focus rule colours, 4px grid, durations, composer 48px, status pulses).

## Behaviour the owner will notice
- The hand cursor appears only over links; buttons, tabs, rows and menu items show the arrow.
- Scrollbars appear in the app and in web pages (macOS overlay scrollers; with "Show scroll bars: Always" they take layout width, see the spec Round 1 on the spike).
- Rows and cards no longer light up under the pointer; buttons darken while the mouse is down and do not move.
- Selectable text (chat text, code blocks, tool output, diff text) shows the arrow, not the I-beam, until NM-B2 adds its `user-select` rules; only inputs and editors show the text cursor.

## Round 2 (review NM-S2-1)
- The sweep codemod no longer cuts inside comments or glues rules onto one line; the CSS tree was regenerated (three-way merge, hand edits kept) and the comment lost in `openbot.css` is restored. Tests: `comments are kept whole...` and `no CSS file has a comment that opens inside a comment`; both fail on the round 1 script and tree.
- Extra shots and probes (see Screenshots). B-04 stays in this package's finding ids: the wheel captures show the native overlay scroller on diff hunks and web pages (chat code blocks are by CSS only).

## Round 3 (review NM-S2-2): known issues at 760x480
This package changes no layout. At the app's minimum window (760x480) the after shots show the following, none caused by a rule NM-S2 touched; each is recorded in the spec under its owner as "Carried from NM-S2 review 2":
- The Stage's diff panel is drawn over the session composer, and its `Task base` select runs under the floating bubble (`760-diff/coding-diff__*`): NM-J1.
- The sticky file header and file tree rows draw over the first diff lines when the Stage is scrolled to a hunk (`760-diff-hunk/coding-diff__*`): NM-J1.
- The chat composer placeholder is cut, "Message Atlas: Enter queu" (`760/chat-main__*`): NM-H3.
- The floating Atlas bubble overlaps page content at the right edge (`760/browser__*`, `760/stage-library__*`): NM-E (NM-028).
- Glass sidebar: the Blank row sits under Library: NM-G1 (review 1).

New shots `760-diff-hunk/` (glass-light, solid-dark): a diff hunk visible at 760x480 with the native horizontal overlay scroller drawn under it after a wheel event (B-04 at the minimum size).

## Screenshots
After shots (chat-main, settings-general, browser, stage-library, coding-diff, coding-terminal, coding-sessions-list, coding-session) at 1600x1000 in four variants: `audit-1219/native-mac/shots/NM-S2/after/`; before: `audit-1219/native-mac/shots/before/`. The settings-keybindings surface is not in the capture tool and is not claimed.
Round 2 captures, all under `shots/NM-S2/after/`: `760/` and `760-diff/` (smallest window), `increase-contrast/`, `reduce-transparency/`, `wheel-diff/` (horizontal hunk scroll) and `wheel-browser/` (a long local page), each shot after a wheel event so the overlay scroller is on screen; `wheel-chat/` is only a vertical transcript scroll, `cursor-probe/` and `cursor-probe-link/` (manifest `cursors`: computed cursor under a real pointer move over a button, row, tab, menu item, markdown link). See the spec Round 2 for the verdicts.

## Notes
- The branch was merged with build fe78bb0a8 on 2026-12-21 to resolve conflicts in 11 CSS files under packages/desktop/src/renderer/src/ (styles.css, liquid-sidebar.css, openbot.css, components/addressbar.css, bookmarksbar.css, rail-bots.css, rail-sites.css, plugins/avatar/avatar.css, plugins/claude-code/tab/tab.css, tab/view.css, plugins/pulls/pulls.css). Build's side won each hunk and scripts/nm-s2-sweep.mjs re-applied the cursor, scrollbar, hover and press rules. Checks passed: no conflict markers, nm-s1-sweep --check and nm-s2-sweep --check report 0 files, pnpm ui:ref left REFERENCE.md unchanged, desktop typecheck (node and web) passes. It landed without further QA on the owner's instruction.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
