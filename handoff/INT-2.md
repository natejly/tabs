# INT-2 handoff (round 3, feat/int-2-tool-risk, 383a3cf97 + the pushed handoff-free tip; see git log "INT-2 round 3")

## Files
- packages/server/src/plugins/mcp/servers.ts: Labels pin (labelsHash ~L100, labelsStep ~L114, session() label step ~L345, acceptChanges ~L582). `labelsPending` is `Labels & {parked?: string[]}`.
- packages/server/src/plugins/mcp/index.ts: detail route lists `labelsPending.parked`; trust route (PUT /servers/:id/trust) calls denyNonOwner first.
- Tests: packages/server/src/mcprisk.test.ts (12), classify.test.ts, mcphooks.test.ts, noallow.test.ts, plugins/integrations/testkit.test.ts, routeclass.test.ts (CLASS table).

## Round 3 (INT-1224 note)
- Merged origin/build bbd7b0f67 (clean merge commit). Added the trust route row ('owner') to routeclass.test.ts.
- Proof: routeclass.test.ts from origin/build: 19 pass 1 fail naming only the trust route ($TMPDIR/int2r3-fail2.log). With the row: 20/20.
- Note: my first "fail" run raced with the edit and passed; the proof above is the valid one.

## Commands (heavy.sh, Node 22.23.5, from packages/server)
- `npx tsx --test --test-timeout=120000 src/routeclass.test.ts src/mcprisk.test.ts src/mcphooks.test.ts src/plugins/mcp/classify.test.ts`: 54/54 ($TMPDIR/int2r3-pass.log).
- `pnpm -C packages/server exec tsc --noEmit`: exit 0.
- `pnpm test:scoped --no-e2e` from the worktree root: log $TMPDIR/int2r3-scoped.log (see spec Round 3 / result for counts).

## Left
- Round 2 minor items (leadingVerb first word only, neutral-change audit, row() send class) untouched.

## Pitfalls
- heavy.sh can queue for a long time (pressure level 2). tool-guard blocks heredocs (even python) and `git checkout` without `git -C <dir>`.
- INT-3a is stacked on this branch; do not touch it.
