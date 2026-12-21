# INT-4: client strategies and the connection lifecycle

Stacked on INT-3b (feat/int-3b-connect); merge it and INT-1 to INT-3a first.

## What changed and why
- **Client strategies.** A catalog entry chooses its sign-in client: bring-your-own app (typed id and secret, sealed), a shipped public client (PKCE, no secret), CIMD (only when the owner set a metadata URL and the server advertises support; otherwise DCR), or DCR. A request never picks the client for a non-byo entry. The entry's scopes are what Tabs asks for at connect; step-up stays capped at 3.
- **Revoke** now says what the vendor did (`revoked` only on a 2xx), trying the refresh token and then the access token.
- **Disconnect** (`POST /api/integrations/:id/disconnect`, owner only, needs `confirm: true`): revokes, deletes tokens, client and record, brings the card back, keeps each Bot's toggle, drops the tool policy, audits `integration_disconnected`. Response wording is `revoked` or `removed`.
- **Account label** from the token response (workspace, team, name, email), then id_token claims, then an optional read-only account tool (`account.tool`, must be in `tools.reads`), else "Connected <date>". Never reaches a model.
- **Keep-alive and lapse.** A daily job refreshes aged idle sign-ins (never calls a tool); one notice and one phone push when a sign-in lapses, cleared by signing in again.
- **Reachability.** "Cannot reach <Name>" (network, timeout, 5xx) with `reachable: false` on the row; no token is touched. `POST /api/integrations/:id/retry`.
- **Fixed redirect ports.** `window.desktop.oauthListen(ports?)` and `startLoopback(ms, state, ports)` try the ports in order; the state and Host checks hold.
- **Slack bring-your-own app** is connectable with a manifest route (`GET /api/integrations/:id/manifest`) and ports 48721-48723.

Findings: INT-4-1 to INT-4-6, scopes, account label, reachable, Slack byo (INT-4-2 was already fixed by QF-J; a regression test covers a fixed port).

## Tests
`plugins/integrations/lifecycle.test.ts` (28), `plugins/mcp/oauth.strategies.test.ts` (2), `desktop/src/test/loopbackPorts.test.ts` (6). Without the fix the files fail to load (parent sources), see audit-1219/qa/fix-INT-4.md Round 1. Typechecks pass for server, protocol, desktop. 15 server MCP and integrations files: 205 of 206 pass, the one failure is the known `routeclass` trust-route baseline. `pnpm test:scoped --no-e2e`: server 183 tests, 182 pass (baseline routeclass failure), desktop 12 pass. Edited existing tests: oauth.test.ts sign-out expects two revoke calls; schema.test.ts Slack assertion.

## Behaviour the owner will notice
- Sign out and removal now send the access token to the revocation endpoint as well as the refresh token.
- Slack shows as connectable (needs a client id and secret from the owner's own Slack app).
- A lapsed integration posts a notice and a phone push once.
- Round 2: signing in again never keeps the old account name (it is re-read or shows "Connected <date>"); Disconnect and Remove clear the "sign in again" notice. Also lists `PUT /api/apps/mcp/servers/:id/trust` as owner in routeclass.test.ts (INT-2's route).

No UI yet (INT-5a). UNVERIFIED against real services: DCR, account field names, Slack accepting a loopback redirect, Slack scopes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
