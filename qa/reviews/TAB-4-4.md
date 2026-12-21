# TAB-4 review 4 (feat/tab-4-engine-editors, 63299d885)
Verdict: changes.

## Blocking items
1. **Stale base with a merge conflict.** `git fetch origin` then `git rev-list --count HEAD..origin/build` gives 63 (the round 4 merge was of an older build). `git merge-tree --write-tree --name-only origin/build HEAD` reports `CONFLICT (content): Merge conflict in packages/server/src/slots.test.ts`.
   - Cause: the branch stacks TAB-3 server work, so its diff against build includes `packages/server/src/slots.test.ts`. The branch adds `i !== 'inline-complete'` to the `ids` filter, and build's version of that line has changed since.
   - Fix direction: `git merge origin/build`. Keep every build exclusion and also keep the `workflows` and `inline-complete` exclusions. Then re-run the typecheck, `pnpm test:scoped --no-e2e` and the e2e spec on the merged head.
   - TAB-3's branch contains the same file, so the order TAB-3 and TAB-4 merge in matters. Say so in the PR body.
2. **Not verified on the current base: `pnpm test:scoped --no-e2e`, the e2e spec, and the failure proof.** I stopped after the base check. Review 3 and the fixer's round 4 numbers are the only evidence for those checks. The fixer's scoped server run had one failure in `plugins/inline-complete/strategy.test.ts` that the note leaves unexplained, and it must be re-run and shown green after the merge.

## What I did verify
- Typecheck of packages/desktop (tsc node and web configs) at 63299d885: exit 0 (t4r4rev/tc.log).
- `inlineCompleteClip.test.ts` and `inlineCompleteCm.test.ts`, run through heavy.sh with tsx --test: 10 tests, 10 pass, 0 fail (t4r4rev/unit.log).
- Read the round 4 code (ghostClip.ts and the cm.ts requestMeasure). It is draw-only, restores each piece's full text before measuring, and truncates by binary search. The keyed `requestMeasure` runs after layout and writes only to `textContent` and `display`, so it does not loop through CodeMirror's update.
- Scope: round 4 changed only ghostClip.ts, cm.ts, the clip test and the composer e2e. No new entry was added to the coreimports list.
- I did not re-open the 760x480 composer shots and did not re-run the failure proof.

## Minor items
- The clipped ghost shows no ellipsis when the cut falls between pieces. This is recorded in the handoff.
- Minor items from reviews 2 and 3 are still open: `sanitize` with `lines: one` drops an answer that starts with a newline; a paused answer with a past `until` retries only after a reload; programmatic doc changes do not call `engine.changed()`; undo of an accept re-shows the cached ghost; `}onPasteCapture=` spacing; host-order tests 1, 2 and 5 are source-text checks; `toDOM` reads the padding once.
- First-run flake of the held-turn composer test at the "Working" status wait (the handoff reports a re-run pass). Watch it in CI.
- `clipGhost` runs a `getClientRects` binary search (about log2(n) layouts) on every update while a ghost is shown. That is fine for short ghosts, but it forces layout during typing.

## Commands (logs in /private/tmp/claude-501/s/466517303421/scratchpad/t4r4rev/)
- `git merge-tree --write-tree --name-only origin/build HEAD`: conflict in packages/server/src/slots.test.ts.
- `pnpm -C packages/desktop typecheck` via heavy.sh (HEAVY_SLOTS=3): exit 0.
- `pnpm exec tsx --test --test-timeout=120000 src/test/inlineCompleteClip.test.ts src/test/inlineCompleteCm.test.ts`: 10/10.
- No probe files were created. `git status` is clean.
