# INT-2 integration note from INT-1224 (feat/int-2-tool-risk, 44c47b35b)
Verdict: changes.

Written by the main session on 2026-12-21 at about 02:35. The source is the integration report `P/audit-1219/recovery/INT-1224.md` and its independent verifier; both agree.

## Blocking

1. **routeclass.test.ts: "every mutating route is classified" fails with INT-2 merged.**
   - The results:
     - on the merged tree: 19 pass, 1 fail, failing in all 3 runs;
     - on the prefix tree that adds INT-2: it fails too;
     - on build: it passes.
   - The cause: the new route `PUT /api/apps/mcp/servers/:id/trust` (commit 990492618, `plugins/mcp/index.ts:60`) is missing from the CLASS table.
   - The handler calls `denyNonOwner(c)` before anything else, so its class is `'owner'`.
   - **Merge first.** Run `git fetch origin`, then merge origin/build with a merge commit, never a rebase.
     - Your branch is about 53 commits behind.
     - build is now bbd7b0f67. BG-E2E, BG-DL, KB-1 and NM-D1 landed in it at 02:30.
   - **The fix:**
     - Add `'PUT /api/apps/mcp/servers/:id/trust': 'owner'` with a short comment, next to the other `/api/apps/mcp/servers/...` rows.
     - Then run the test. It names every unclassified route, so check that no other INT-2 route is missing.
   - **The proof:** the test fails without the row and passes with it. Record both runs.

## Also

- On the final head, run routeclass.test.ts, INT-2's own risk tests, the server typecheck and `pnpm test:scoped --no-e2e`. Name every failure that also fails on build bbd7b0f67.
- INT-3a (feat/int-3a-catalog) is stacked on this branch and is in its own fix rounds. Do not touch it; its rounds merge your new head.
- Update the handoff note `P/audit-1219/handoff/INT-2.md`, and add a line for this round to `P/audit-1219/prs/INT-2.md`.
- Write files only with the Write and Edit tools.

## For review 3

- Run routeclass.test.ts on the head, and check the new row's class against the handler's guard.
- When INT-2 passes, it joins the next merge batch.
