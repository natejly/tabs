# INT-3a main-session note (feat/int-3a-catalog, 89e9a77c9): regression found by INT-1227
Verdict: changes.

Written by the main session on 2026-12-21 at 09:21. The owner asked the main session to focus on landing finished work. This round fixes one regression and nothing else.

INT-1227 merged INT-3a on build 64e5c75a4 (brief recovery/briefs/int-1227.md; notes handoff/INT-1227.md). One test passes on build and fails with INT-3a: packages/server/src/plugins/mcp/stdio.test.ts, "creation paths: a device token, the generic connect route, a package, a Bot tool and a package-owned record cannot make a local command".
- **On build** it passes. BASE-1227 shows no failure there (/private/tmp/claude-501/i27-b-server.names).
- **On the prefix tree QF-A2 + INT-3a** it fails: P/wt.noindex/qa-tmp/attr1227.result.
- **INT-3b and TAB-3** add no other importer, so the cause is INT-3a's file alone.

## Cause

The test guarantees that no code outside the mcp plugin writes the MCP server store or makes a local command.
- It lists every file outside plugins/mcp that mentions `mcp/servers.js` or the `'mcp_servers'` store: code-mcp/index.ts, packages/hooks.ts, packages/store.ts and recommended/index.ts. It also checks why each one is safe.
- INT-3a's plugins/integrations/index.ts imports `servers` from '../mcp/servers.js' at line 5, so it becomes a fifth file the test does not expect.

## Blocking

1. **Make the test pass without adding integrations/index.ts to its list.** That list is a security guard. Do not grow it.
   - Give the integrations plugin only what it needs, from inside the mcp plugin. For example, add a small module under plugins/mcp that exposes the reads integrations uses, with no writer and no stdio, or use an existing ctx capability.
   - If integrations creates or changes MCP servers, route that through the existing owner-gated connect path (the one the test calls "the generic connect route"), and say so in the PR body.
2. **Keep INT-3a's behaviour as it is,** and keep its tests passing. Add a test, or extend one, showing that the integrations plugin cannot write the server store or make a local command. It must fail without the fix.
3. **Runs:**
   - stdio.test.ts, the integrations tests and contract.test.ts. contract.test.ts passes on build and must still pass;
   - coreimports.test.ts must report only build's three entries. Add none;
   - server typecheck and `pnpm test:scoped --no-e2e`;
   - every test file under packages/server/src/plugins, once, with --test-timeout=120000, because plugins share import closures. Compare every failure with BASE-1227's list. A failure counts as pre-existing only if it is shown on today's build (pkg-common.md, "Tests").
4. **Merge nothing.** INT-3b and TAB-3 carry INT-3a's commits. After your fix, the main session checks that they still merge cleanly.
5. **Update prs/INT-3a.md** to describe the fix.

## Isolation
- Use only ports 48941 to 48949. Other jobs use 48711 to 48939, and the owner's app uses 4000.
- Use your own BOATHOUSE_DATA_ROOT and TMPDIR under P/wt.noindex/qa-tmp.
- Never touch P/wt.noindex/int-1227 or its prefix trees (int-1227-2, int-1227-4, int-1227-base): INT-1227 is still using them.
- Heavy jobs go through heavy.sh.
