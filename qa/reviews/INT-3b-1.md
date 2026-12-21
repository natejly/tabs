# INT-3b review 1 (feat/int-3b-connect, 50671b35c9ad598b7c1f4cbe52105039c0b6ca03)
Verdict: pass.

Base: branch is stacked on origin/feat/int-3a-catalog (89e9a77c9, an ancestor of HEAD; 3a tip unchanged). `git merge-tree --write-tree origin/build HEAD` gives a clean tree, no conflicts. INT-1/2/3a are not in build yet, so the stack is expected.

## Closed items (each checked in the diff and by probe or test)
- connectRemote extracted from the dialog route: step order unchanged (start, finish, review, approve); dialog test (no `integration`, id `plain-one`) passes; existing mcp tests pass.
- McpServer.integration, strictOf used in pkgGuard, peekRec, session and connectFirst: probe P7 (stored integration record whose host 307-redirects to the kit): session rejected, kit never hit.
- Catalog connect ignores request url/name/token/client fields, unknown variant 400, private host refused before any request: connect.test.ts. Probe P1 (catalog entry pointing at a redirecting host): 400, kit never contacted.
- Owner-only: probe P2 (device token on POST /api/apps/mcp:kit1/connect): 401/403.
- Placeholder per connectable entry, none for needs stubs, suggestable, open target, replaced under the same id on connect, restored by forget. Probe P3: POST /disconnect on a connected entry leaves one row, needs_connection, `integration` set, no stored server.
- autoEnable false, defaultEnabled from newBots.<id>, AppRow.integration: connect.test.ts.
- Adoption: keeps id, toggles, policy, token, labels; stable on second boot; different URL not adopted; package and stdio records not adopted (P6); two stored servers at one URL adopt only the first (P5). normUrl keeps the query string by design, so a stored URL with a query does not match (my P4 expectation was wrong, not a bug).
- freeId reserves catalog ids (dialog and local add); hasMcp still matches by URL.
- Added tests fail without the fix: the four source files at 89e9a77c9, connect.test.ts: 0 pass, 1 fail (does not load, `adopt` missing). Restored with `git checkout HEAD --`, tree clean.

## Blocking items
None.

## Minor
- No committed test covers the no-redirect (strict transport) rule for a catalog connect or an integration session; only the private-host check is tested. Behaviour is right (probes P1 and P7 passed), but a regression test would help.
- Behaviour the owner may notice: a hand-added server named like a catalog entry (for example "Linear") now gets `linear-2` even with nothing connected, and adoption makes a hand-added server at a catalog URL strict (public host, no redirects). Check the PR body states both.
- Forgetting a hand-added server that held a catalog id at another URL restores no card until the next boot (gone listener only fires for records with `integration`).
- plugins/mcp/stdio.test.ts "creation paths..." fails on the list of files importing mcp/servers (extra: code-mcp, integrations, recommended). integrations/index.ts already imported servers.js at 3a (89e9a77c9), so this predates 3b; it is not in test:scoped. It belongs to the known baseline ratchet failures.

## Commands and results (Node 22.23.5, heavy.sh, HEAVY_SLOTS=3; logs in /private/tmp/claude-501/s/466517303421/scratchpad)
- server tsc and protocol tsc: TSC_OK (r1-tsc.log).
- `pnpm test:scoped --no-e2e` (after removing my probe file): 117 tests, 117 pass, 0 fail (r1-scoped2.log). The first run also picked up my probe P4 and reported 1 failure; that was my wrong expectation.
- Probe file probe3b.test.ts (P1 to P7): 6 pass, P4 failed as explained; file deleted. git status clean.
- `tsx --test --test-timeout=120000 src/mcp*.test.ts src/plugins/mcp/*.test.ts src/apps.test.ts src/plugins/integrations/*.test.ts`: 195 tests, 194 pass, 1 fail (stdio.test.ts above, pre-existing) (r1-mcp.log).
- Failure proof: r1-proof.log.
- No screenshots: no UI change in this package.
