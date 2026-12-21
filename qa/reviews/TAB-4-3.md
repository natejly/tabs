# TAB-4 review 3 (feat/tab-4-engine-editors, 0cf5ede64)
Verdict: changes.

Base: origin/build is 55 commits ahead, but `git merge-tree --write-tree --name-only origin/build HEAD` is clean (no conflicts). The diff still stacks TAB-3 server work, as in reviews 1 and 2. Round 3 changed 2 files since 07b5d0073: `ghostState.ts` (7 lines) and `e2e/pr/tab-1-markdown-editor.spec.ts`.

## Closed items (review 2)
- Blocker 1 (multi-line ghost flush against the editor edge): `GhostWidget.toDOM(view)` copies the first `.cm-line`'s computed padding. Both hosts use one uniform `.cm-line` padding (docs `cm.ts:14` `0 var(--s-3)`, composer `mdLiveView.tsx:130` `0`), so the first line is a valid sample. I opened `ghost-wrap2-dark-760x480.png` and `-light-760x480.png`: "second ghost line" starts at x=552, same as line 1, nothing clipped.
- The new e2e (760x480 wrapped 2-line ghost) fails without the fix. With ghostState.ts from parent 07b5d0073, rebuilt, small-dark `-g 760x480`: 1 failed, "Expected: < 0.5, Received: 12" (proof.log). Restored with `git checkout HEAD --`; `git status` clean, HEAD 0cf5ede64.
- Blocker 2 partly closed: 760x480 shots now exist for the markdown editor (fine) and the composer (see blocking item 1).

## Blocking items
1. **Composer ghost is clipped at the smallest window (shots `composer-ghost3-running-{dark,light}-760x480.png`).**
   - Repro: open the e2e composer test's 760x480 step, or the two shots. The composer is only about 200px wide at 760x480. The 3-line ghost wraps to 7 visual rows, and the last row is cut by the composer's bottom edge. A stray fragment (a lone ".") shows under "some", and the rest of the suggestion is not visible. Expected: no suggestion text clipped at a panel edge. Actual: the ghost runs past the composer's scroll area.
   - The brief makes any clipped text a blocking item when the package's surface shows it, even if the package did not cause it. The fixer's note and the PR body call it core sizing and leave it.
   - Fix direction: for the composer host, cap the ghost to the lines that fit (or truncate with an ellipsis), or scroll the caret line and the ghost into view when the ghost is armed. Then add a rect assertion in the composer e2e (ghost bottom within the composer's content box) and retake the 760x480 shots. The decision is the fix agent's; do not just record it as "known".

## Minor items
- Flake: on the first small-dark run, test 4 (3-line ghost, caret line does not move) failed at `library.ts:17`, "`.ui-scrim` intercepts pointer events" while clicking Library (30s timeout). The re-run of the whole spec was 7/7 (e2e-dark2.log), and small-light passed 7/7 on the first run. It looks like a leftover overlay from the previous test, not from this package. Not blocking, but watch it in CI.
- Review 2 minors are still open (the fixer's note lists them): `sanitize` with `lines: one` drops an answer that starts with a newline; a paused answer with a past `until` pauses until reload; programmatic doc changes do not call `engine.changed()`; undo of an accept re-shows the cached ghost; `}onPasteCapture=` spacing; host-order tests 1, 2, 5 are source-text checks.
- `toDOM` reads the padding once. `eq()` makes CodeMirror reuse the DOM for an equal ghost, so a later change of the line padding (not possible today, both themes are constant) would not update the widget.
- The composer is very narrow at 760x480 and 900x600 (core layout, not this package).

## Commands (logs in /private/tmp/claude-501/s/466517303421/scratchpad/t4r3rev/)
- `pnpm -C packages/desktop typecheck` through heavy.sh: exit 0 (tc.log).
- `pnpm test:scoped --no-e2e`: server 573 tests / 572 pass / 0 fail, desktop 56 / 56 / 0, exit 0 (scoped.log).
- `electron-vite build` exit 0 (build.log), then playwright `tab-1-markdown-editor.spec.ts`: small-light 7 passed (e2e-small-light.log); small-dark 6 passed, 1 flaky failure (above), re-run 7 passed (e2e-small-dark.log, e2e-dark2.log).
- Failure proof with parent ghostState.ts: 1 failed, Received 12 (proof.log). Restored; `git status` clean.
- No probe files were created, so nothing to clean up. Opened all 4 round-3 shots (md and composer, dark and light, 760x480). The markdown shots are fine; the composer shots show the clipping in blocking item 1.
- The 900x600 shots were not re-opened: round 3 did not change them and review 2 checked them.
