# INT-2 review 3 (feat/int-2-tool-risk, 383a3cf97)
Verdict: pass.

## Closed items
- INT-1224 blocking 1 (routeclass.test.ts misses the trust route): fixed. The diff against origin/build adds `'PUT /api/apps/mcp/servers/:id/trust': 'owner'`. The handler in plugins/mcp/index.ts calls `denyNonOwner(c)` as its first statement, so `owner` matches the guard. Proof: routeclass.test.ts taken from origin/build over HEAD gives 19 pass, 1 fail, and the failure names only that route (log $TMPDIR/int2r3rev-fail.log). Restored with `git checkout HEAD`, `git status` clean. With the row the file is 20/20.
- No other INT-2 route is missing: the test names every unclassified route and only the trust route was named. INT-2 adds no other route (the detail GET only gains fields).
- Review 2 items still hold in the diff (hashTools untouched, labels pin, parked list, tool-pin accept runs labelsStep, noAllow generic, no skipApproval on MCP tools). Round 3 changed only the build merge and the test table row, so I re-ran their tests rather than re-probing.
- Base: `git rev-list --left-right --count origin/build...HEAD` is `0 7`: HEAD contains origin/build (bbd7b0f67). `git merge-tree --write-tree --name-only origin/build HEAD` is clean.
- Scope: the diff against build is 15 files, all INT-2 (apps.ts, registry.ts, types.ts, protocol AppTool.class, mcp plugin, testkit, tests). The 7 commits are the 4 round 1 commits, the 2 fix commits, the merge and the routeclass row. Nothing unrelated.

## Blocking
None.

## Minor
- Carried from review 2, unchanged: a parked label loosening has no UI Accept path (status stays `ready`); `leadingVerb` uses the first word only; `labelsStep` audits `mcp_labels_tightened` for a neutral change; `row()` shows class `send` for any outbound tool.
- The handoff note's header names a commit "383a3cf97 + the pushed handoff-free tip"; the head is 383a3cf97 itself. Cosmetic.
- No UI file changed, so no screenshots are needed.

## Commands run (Node 22.23.5, heavy.sh, from packages/server unless noted)
- `npx tsx --test --test-timeout=120000 src/routeclass.test.ts src/mcprisk.test.ts src/mcphooks.test.ts src/plugins/mcp/classify.test.ts src/plugins/noallow.test.ts src/plugins/integrations/testkit.test.ts`: 61 tests, 61 pass, 0 fail (log $TMPDIR/int2r3rev-t.log).
- `pnpm -C packages/server exec tsc --noEmit`: exit 0 (log $TMPDIR/int2r3rev-tsc.log).
- `pnpm test:scoped --no-e2e` from the worktree root: scoped against origin/build bbd7b0f6, 15 changed files, 85 tests, 85 pass, 0 fail (log $TMPDIR/int2r3rev-scoped.log), exit 0.
- Failure proof for the new row: see the first closed item.
- Full server suite not run: no core or shared plumbing file in the pkg-common list changed (registry.ts has the small generic `policy()` and `noAllow()` edit, covered by noallow and registry tests in the runs above).
- No probe files were written; the worktree is clean.
