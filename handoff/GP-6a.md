# GP-6a handoff (round 4, feat/gp-6a-quiet-coding, head: see git log; last commit "round 4: run the edge tab check without GP6A_SHOTS")

Spec: audit-1219/qa/fix-GP-6a.md (Rounds 1-4). PR body: audit-1219/prs/GP-6a.md. Shots: audit-1219/prs/shots/GP-6a/ (8 files).
R = packages/desktop/src/renderer/src.

## Done
- Round 1: seam R/lib/codingRows.ts globs plugins/*/inUse.ts; hook R/plugins/claude-code/inUse.ts; palette `cc-start`; `botHas` in R/lib/botPlugins.ts; `AppRow.optIn`.
- Round 2: spec waits for the Cmd-K row; palette.ts startIn delays requestCodeComposer 150 ms.
- Round 3: spec shot() helper (Cmd-O Full at narrow widths); in-use shots.
- Round 4: R/components/stage.css `.ntp` padding 72px 52px (was 16px sides) so the .chat-edge tab (40/46px) never covers row actions. Spec: expectClearOfEdgeTab, called from shot() (test 1 calls shot always). All shots re-taken.

## Verified (logs in /private/tmp/claude-501/s/466517303421/scratchpad, g6r4-*)
- Proof: bundle built from parent css + spec at HEAD: small-dark failed, 12 overlaps (g6r4-proof2-e2e.log). With fix built: 4 passed (g6r4-shots2-e2e.log).
- ui:ref no diff; `pnpm test:scoped --no-e2e` exit 0 (g6r4-scoped.log); tsc desktop web exit 0 (g6r4-tc.log).

## Not done
- inUseCache not cleared on project add (10 s staleness); 150 ms delay is a timing workaround.

## Pitfalls
- Playwright runs the BUILT bundle (packages/desktop/out): run `electron-vite build` after any CSS or source change, or the spec tests stale code (round 4 lost one run to this).
- Fail proof needs the parent stage.css built, not just checked out.
- At 900px Escape on the chat drawer hides the Stage; use Cmd-O. Empty Cmd-K lists no plugin rows. Shots only written when GP6A_SHOTS is set. heavy.sh waits several minutes.
