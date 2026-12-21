# INT-3b handoff (round 1, feat/int-3b-connect, see git log for head; code commit 50671b35c)

Applies to code commit 50671b35c on top of 89e9a77c9 (INT-3a round 2). Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/intg-3b. Spec with Round 1 section: audit-1219/qa/fix-INT-3b.md. PR body: audit-1219/prs/INT-3b.md.

## What was built (packages/server/src)
- plugins/mcp/servers.ts: `McpServer.integration`; `connectRemote(ctx, {name,url,input,integration?})` (the add flow, moved from mcp/index.ts `connect`); `freeId(ctx,name,reserve)`; seams `onServerGone`, `reservedIds`, `reserved`; `strictOf` (source || integration) in pkgGuard, peekRec, session, connectFirst; manifestFor: autoEnable false, `integration`, defaultEnabled from `settings.plugins.integrations["newBots.<id>"]`; forget calls gone listeners last.
- plugins/mcp/index.ts: `connect` = name + checkUrl + connectRemote. Local add reserves catalog ids too.
- plugins/integrations/index.ts: `placeholder`, `adopt`, `migrateWith(ctx, list)` (migrate = migrateWith(entries(ctx))), `reregister`, seam registration at module load. Placeholder skipped when a stored server holds the id.
- apps.ts row: `integration`. protocol: `PluginManifestDto.integration`, `AppRow.integration`. ConnectVia `open` already existed.
- Test: plugins/integrations/connect.test.ts (15). Tests build Entry objects directly (the catalog schema rejects loopback http URLs, so kit URLs cannot go through loadCatalog) and call `migrateWith`; set `netGuard.publicOnly=false` for loopback kit, true to test the refusal.

## Verified (all through heavy.sh, HEAVY_SLOTS=3, Node 22.23.5)
- tsc server and protocol: clean.
- `pnpm -C packages/server exec tsx --test --test-timeout=120000` over connect, integrations index, mcp, apps, mcprisk, mcphooks, mcppkgguard, mcp-apps, mcp-qfd2, mcp oauth, mcp off, recommended resolve: 143 pass, 0 fail (scratchpad t2.log).
- `pnpm test:scoped --no-e2e`: 117 pass, 0 fail.
- Failure proof: the four source files at 89e9a77c9, connect.test.ts fails to load (no `adopt` export), restored, clean.

## Left / pitfalls
- INT-4 plugs strategies into connectRemote (it currently reads no clientId/secret for integrations). INT-6 owns the New Bots Select and the write path of `newBots.<id>`; call `reregister` after changing it.
- A hand-added server at a catalog id but another URL gets no card and logs a warning; GET /api/integrations still says available (INT-5a copy).
- heavy.sh queue can wait 10+ minutes; zsh does not split a quoted variable of file args (use separate args to git checkout).
- Not merged to build: stacked on 3a/2/1; merge origin/feat/int-3a-catalog if it moves.
