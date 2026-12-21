# TAB-4: ghost-text engine, CodeMirror extension, markdown editor and rich composer

Stacked on feat/tab-3-complete-server (the `/api/complete` route); merge after TAB-3.

## What changed and why
- New desktop plugin `inline-complete`: a Clock-injected engine (debounce, one abort per keystroke, anchor check, reuse, cache, breaker, guards), a client for `POST /api/complete` (3 s, quiet, 204 and 429 are answers), and a CodeMirror 6 extension (inline plus block widgets, Tab accept, word accept, Esc, trigger, live region, `writingsuggestions=false`). Applies to the markdown Source editor and the rich composers. Plain textareas are TAB-5.
- Generic host edits: the field-extension slot is now first in FileEditor and RichField so a plugin's `Prec.highest` keys outrank the host's (finding 1); `lib/fieldKeyClaim.ts` lets a field extension claim a key before RichField's capture-phase host handler (so Esc dismisses the ghost instead of interrupting a turn); `api.req` forwards request options.
- Ghost colour is `--text-3` (4.5:1 or more on --bg and --surface in dark and light), `--text-2` with more contrast; never an opacity.

## Findings
1 (precedence), 2 (IME guard), 3 (caret line does not move), 4 (contrast), 5 (content attributes), 6 (clock: real waiting), 7 (api opts), 8 (fakeComplete path), 9 (server contract).

## Tests
`src/test/inlineComplete*.test.ts` (engine, keys, cm, client, theme, host order), pluginModules order list; e2e `e2e/pr/tab-1-markdown-editor.spec.ts` (6 tests, small-dark and small-light pass). The host-order test fails on the parent order (3 failures). `pnpm typecheck`, `pnpm i18n:check`, `pnpm test:scoped --no-e2e` pass.

## What the owner will notice
With the plugin on (default), the Source editor and the rich composer show grey ghost text after a short pause; Tab accepts, Cmd+Right takes a word, Esc dismisses (in a composer it no longer interrupts while a ghost shows), Option+Backslash asks now.

## Screenshots
`audit-1219/shots/TAB-4/ghost-dark.png`, `ghost-light.png` (900 by 600, the smallest window).
Rich composer, 900 by 600, dark and light: `composer-ghost3-running-<theme>-900x600.png` (3-line ghost while a turn runs; a ghost line that wraps past the box's 3-line max height is clipped by the composer's own scroll, accept still inserts all of it) and `composer-dismissed-running-<theme>-900x600.png` (after Esc).

## Notes
Alt+Backslash is claimed by the field in the rich composer: the host handler is skipped for it (generic `keyClaim` facet).

Round 3: the multi-line ghost's continuation lines in the markdown editor now take the editor line's horizontal padding (no clipping at the left edge). E2E at the app minimum 760x480 asserts line 2 starts where line 1's text does. Shots at 760x480: audit-1219/shots/TAB-4/ghost-wrap2-{dark,light}-760x480.png and composer-ghost3-running-{dark,light}-760x480.png (900x600 shots remain).

Round 4: the composer ghost is fitted to the editor's visible box (`ghostClip.ts`, run from a CodeMirror measure in `cm.ts`): the first piece that would cross the scroller's bottom is cut at a whole row with an ellipsis, later pieces are hidden; accepting still inserts the full text. The composer e2e asserts no ghost piece ends below the `.cm-scroller` at 760x480. Shots retaken: audit-1219/shots/TAB-4/composer-ghost3-running-{dark,light}-760x480.png (last row "some", no cut row, no stray dot). Unit test `inlineCompleteClip.test.ts`; fails without the fix in the composer e2e (Expected 0, Received 1).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
