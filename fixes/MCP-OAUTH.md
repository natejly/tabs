## MCP-OAUTH: OAuth sign-in for hosted MCP servers

Spec: PROTOCOLS.md 1a plus Verification items 1-3. All in `plugins/mcp` (oauth.ts new, servers.ts/index.ts hooks) plus the desktop loopback/dialog.

Behaviours
- Discovery from the 401 `WWW-Authenticate` (RFC 9728), falling back to the well-known path; RFC 8414/OIDC for the auth server. Resource mismatch and issuer mismatch are refused.
- PKCE and the `resource` parameter on authorize, token and refresh (SDK 1.32.1 helpers).
- `iss` validation (RFC 9207) written here: absent and advertised is refused, otherwise exact string compare, also on error responses; the loopback listener now passes `iss` and error+state through.
- Registration order: pre-registered client id (dialog field), then DCR with `application_type: native`. CIMD left for later (needs an owner-published URL).
- Loopback listener reuses the google pattern (127.0.0.1, one shot, owner click only).
- Tokens sealed with secrets.ts, keyed to issuer, never in model context or logs (redaction registered). Refresh rotates the refresh token, one flight per server, replaced in one write; refused refresh parks the server as "sign in again".
- 403 `insufficient_scope` parks a step-up (scope union), capped at 3.
- Sign out (`POST /api/apps/mcp/servers/:id/signout`) and server removal revoke (RFC 7009) and drop tokens.
- Discovery/registration/token fetches use a guarded fetch: https only (http only for a loopback server), private/metadata address refusal reusing `plugins/web` checks, connect pinned to the checked address, redirects re-checked per hop (GET only).
- Add dialog: "Sign in" step with optional client id/secret.

Dropped: CIMD (needs owner URL), multiple authorization servers (first only).

Tests: `oauth.test.ts`, 12 tests live against a fixture OAuth-protected MCP server built with the installed SDK (discovery, DCR, PKCE, iss table, mismatches, refresh rotation, step-up cap, sign out, SSRF). Desktop `loopback.test.ts` +1. Fixed in this run: the step-up cap test (cap now parks the server so the next start is refused).

Commands
- `tsx --test src/plugins/mcp/oauth.test.ts`: 12/12 pass; present 1/1; stdio 13/14 (the "creation paths" failure is in baseline test-server.log)
- `tsx --test src/test/loopback.test.ts` (desktop): 5/5
- typecheck server/desktop/protocol after merging origin/build: only baseline errors (cli-chat/client.test.ts x17, ModelSelect.tsx:45 in a file untouched here), protocol clean

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
