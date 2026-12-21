# INT-3a handoff (round 2, feat/int-3a-catalog, 89e9a77c9)

Round 2 (89e9a77c9, on top of 8c4e2c799): schema.ts strips one trailing dot, rejects empty labels, .lan, .home.arpa; TOOL_NAME rejects __proto__; index.ts route uses appOwner (CLI token gets summary only). Tests in schema.test.ts and index.test.ts. Proof: parent schema.ts+index.ts fail 3 tests, 25 pass ($TMPDIR/r2-proof.log). Targeted 37 pass 0 fail (r2-t.log); tsc server 0 errors (r2-tsc.log); scoped log r2-scoped.log. heavy.sh waited ~25 min on memory pressure. Push after scoped finishes.

Round 1 facts below: applies to commit 8c4e2c799 (parent 44c47b35b = origin/feat/int-2-tool-risk). Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/intg-3a. Spec with Round 1: audit-1219/qa/fix-INT-3a.md. PR body: audit-1219/prs/INT-3a.md.

## Stack
Stacked on INT-2 (not in build). origin/build (bf76608f6 at spec time, 68a506a2 per test:scoped) not merged: merge origin/feat/int-2-tool-risk if it moves, origin/build once INT-1 and INT-2 land.

## What changed (packages/server/src/plugins)
- integrations/schema.ts, catalog.json, index.ts, schema.test.ts, index.test.ts (new). Exports 3b needs: `Entry`, `loadCatalog`, `tableOf`, `normUrl`, `urlsOf`; index.ts exports `entries(ctx, data?)` and `items(ctx, owner, list)`.
- builtin.ts (import + array entry), protocol IntegrationItem/IntegrationsResponse, recommended/catalog.ts (4 rows out), recommended/resolve.ts (+integration id), resolve.test.ts, mcp/index.ts comment.
- 3b: add `McpServer.integration`, pass it to `classOf` via `tableOf`, adopt by `normUrl`, and call `assertPublicHost` at connect time (schema only checks text).

## Commands (all through heavy.sh, Node 22.23.5, from packages/server unless noted)
- Targeted: `pnpm exec tsx --test --test-timeout=120000 src/plugins/integrations/schema.test.ts src/plugins/integrations/index.test.ts src/plugins/recommended/resolve.test.ts` -> 36 pass, 0 fail ($TMPDIR/int3a.log).
- Typecheck: `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json` 0 errors; `pnpm -C packages/protocol exec tsc --noEmit` 0.
- Related: contract, coreimports, classify, testkit, mcprisk, mcphooks, routeclass: 68 pass, 4 fail, all baseline: (e) import closure, coreimports ratchet x2 (cli-chat, etc.), routeclass PUT .../servers/:id/trust (INT-2's route). The (e) closure test lists `integrations:` and `recommended:` lines alike (anything importing mcp/servers.js pulls in claude-code files); same cause as the baseline.
- `pnpm test:scoped --no-e2e` from the worktree root: server 340 pass, 7 fail = exactly the known baseline (browsermcp wiring x2, import closure (e), slots provider x3, v3 plugins catalog). Log $TMPDIR/int3a-scoped.log.
- Failure proof: see spec Round 1.

## Pitfalls
- Hono `c.get('principal')` is untyped here: cast as in index.ts. Tests mount the route on a bare Hono app with a principal middleware (no createApp).
- A ctx with extra plugins needs `syncInstalled()`. Do not run `pnpm package`; the JSON import is inlined by esbuild and tsx (not built here).
- No new owner call. Not pushed to build; PRs are the main session's.
