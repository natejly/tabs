# TAB-4 review 2 (feat/tab-4-engine-editors, 07b5d0073)
Verdict: changes.

Base: build is not an ancestor (55 commits behind, includes TAB-2/2b server and Settings changes), but `git merge-tree --write-tree --name-only origin/build HEAD` is clean. The diff still stacks TAB-3 (the server route is not in build yet), as in review 1. Round 2 changed only `e2e/pr/tab-1-markdown-editor.spec.ts` (c56f93f01..HEAD, 1 file).

## Closed items (review 1 blockers)
- Item 1 (composer test skipped / vacuous): the test now fails instead of skipping, holds a real turn (fake-script `holdMs`), waits for the "Working" status, arms a 3-line ghost, and asserts Esc sends zero `/api/interrupt` requests and the turn keeps running. A second Esc with no ghost must send exactly one interrupt, so the assertion can fail. Ran small-dark and small-light: 6 passed each, 0 skipped.
- Item 2 (no failure proof for the list-item test): with FileEditor.tsx and RichField.tsx from parent 2ee64cf4f, rebuilt, small-dark: 2 failed (list-item Tab test, rich composer test), 4 passed (proof.log). Restored with `git checkout HEAD --`; `git status` clean.
- Item 3 (spec not run by a reviewer): ran it myself on both projects at 07b5d0073, 12 of 12 pass (e2e.log).
- Opened all 4 round-2 composer shots (900x600 dark and light, ghost-with-running-turn and dismissed): no overlap and no clipping of the ghost; Working row, Auto chip and send button intact.

## Blocking items
1. **Multi-line ghost in the markdown editor is misaligned and clipped at the left edge (product code, ghost.css / ghostState.ts).**
   - Repro: probe e2e at the app's real minimum window 760x480 (`minWidth 760, minHeight 480`, `src/main/window.ts:98`): open a `.md` file in Source, type "The quick brown fox jumps" with the fake server returning `" and then some more words to wrap the line\nsecond ghost line"`. Shots (dark and light): `scratchpad/tab4rev2/md-dark-760x480.png`, `md-light-760x480.png`.
   - Expected: continuation ghost lines start at the same x as the text (x=552). Actual: "second ghost line" is drawn at x=528, flush against the editor's left border, with its first letter cut by the border. The block widget (`blockWidgets`, `ghostState.ts:40-46`) sits outside `.cm-line` so it gets none of the line's horizontal padding. The existing shots only ever show a 1-line ghost, so this was never seen. The composer is fine (its content padding differs).
   - Fix direction: give `.ig-ghost-block` the same left/right padding as `.cm-line` in the host (read the CodeMirror theme value rather than a literal), or render the continuation inside a `.cm-line`-like wrapper. Add a rect assertion in the e2e (ghost block left equals the caret line's text left) and a 2-line shot at 760x480.
2. **Not verified: the shots are not at the smallest window the app allows.** The fixer's note says "900x600 = the smallest window"; the app minimum is 760x480. No package shot exists at that size. (I captured it for the probe above; the composer at 760x480 looks fine, 5 visual lines, no clipping, see `composer-dark-760x480.png`, `composer-light-760x480.png`.) Fix: add 760x480 shots for the markdown editor (multi-line ghost) and composer to `audit-1219/shots/TAB-4/`, after item 1 is fixed.

## Minor items (unchanged from review 1, not done in round 2)
- `sanitize` with `lines: one` drops an answer that starts with a newline; paused answer with past `until` pauses until reload; programmatic doc changes call `engine.changed()`; undo of an accept re-shows the cached ghost; `}onPasteCapture=` spacing; host-order tests 1, 2, 5 are source-text checks.
- A ghost whose wrapped lines exceed the composer max height is clipped by the composer scroll (acknowledged by the fixer; at 760x480 the composer showed all 5 lines).
- The composer is very narrow at 900 wide (core layout, not this package).
- No 760x480 coverage in the e2e project list (projects are 900x600 and 1600x1000), so the smallest-window check has to be a one-off probe.

## Commands (logs in /private/tmp/claude-501/s/466517303421/scratchpad/tab4rev2/)
- `pnpm -C packages/desktop typecheck` through heavy.sh: exit 0 (tc.log).
- `pnpm test:scoped --no-e2e`: server 572 pass 0 fail, desktop 56 pass 0 fail, exit 0 (scoped.log).
- `electron-vite build` then playwright `tab-1-markdown-editor.spec.ts` small-dark and small-light: 12 passed (e2e.log). Probe spec `zz-tab4-probe.spec.ts` (760x480, md and composer shots) passed after a probe fix (probe.log); deleted afterwards.
- Failure proof with parent FileEditor.tsx and RichField.tsx: 2 failed, 4 passed (proof.log); restored, `git status` clean, HEAD 07b5d0073.
- Unit tests were not re-run beyond scoped (no product code changed since review 1, where 51 passed).
