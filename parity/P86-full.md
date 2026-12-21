## P86 MCP gateway and agent-added MCP servers (Labs, off by default)

First pass for P86: no earlier PR existed. Both rows built (automation-55, automation-57), both behind new switches on Settings > Labs, default off, labelled unverified.

### Rows built
- automation-55 MCP gateway: `plugins/code-mcp/gateway.ts`. While on (and sharing is on), a coding session's config gets `http://127.0.0.1:<port>/mcp/up/<name>` plus a per-session, per-server gateway token (HMAC of boot secret, session id and name) instead of the upstream URL, stored headers and OAuth token. The route (public route, self-authenticated) refuses non-loopback peers, any Origin, a non-loopback Host, bad tokens, unapproved servers; limits calls per token (300/min) and body size (4 MiB); never follows redirects; refreshes the OAuth token and retries once on 401 through the existing `bearer()`; strips the upstream `www-authenticate`.
- automation-57 agent-added servers: `plugins/code-mcp/agentadd.ts`. `mcp_servers_read` and `mcp_server_update` (add, replace, remove; project or environment scope) on the session's own loopback host. Every change raises an owner card (strict + secret, so neither Skip nor Auto waives it) that shows the whole change. Secrets only via `secretRef` (a vault secret saved through a `request_secret` card), `env` variable reference or `stored`; a credential-looking name cannot take a plain value. Tainted sessions are refused. Command (stdio) servers use the same owner-only store and the card is the owner action (code-mcp has no sandbox; the card states the command runs with the owner's permissions).

### Left out
None.

### Settings added (code-mcp plugin settings, Labs page rows `labs.mcp-gateway`, `labs.agent-mcp`)
- `gateway`: false. `agentAdd`: false. A paired device cannot turn either on (deviceLoosens).
- Registry count tests bumped 330 -> 332 and 262 -> 264.

### Tests
`gateway.test.ts`: token scope, route guards, upstream header injection, config carries no upstream secret, rate limit, credential-value refusal. Server and protocol typecheck add no errors. Existing failures in browsermcp.test.ts and desktop settingsFreeze are in the baseline logs.
A fake OAuth server was not added: the gateway reuses the already tested `bearer()` refresh path.

### QA later
Real agent against the gateway (Claude Code and Codex streamable HTTP through the loopback URL, SSE streams, session-id header); card text for add/replace/remove; Labs switches; that sessions started before enabling pick the gateway up at next start; server restart rotates tokens so running sessions need a restart.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
