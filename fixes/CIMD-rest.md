## Finding CIMD (dropped by MCP-OAUTH)
Client ID Metadata Documents (draft-ietf-oauth-client-id-metadata-document-00, the spec the MCP-OAUTH builder followed). Fields: AS metadata `client_id_metadata_document_supported`; document `client_id` (= its own URL), `client_name`, `redirect_uris`, `grant_types`, `response_types`, `token_endpoint_auth_method: none`, `application_type: native`.

What changed (all in `plugins/mcp`, plus the add dialog):
- Registry setting `plugins.mcp.clientMetadataUrl` (text, empty by default, owner-only: no `device` flag), labelled "(unverified)".
- Registration order is now: client id typed in the dialog, then CIMD (only when the setting is set AND the server advertises `client_id_metadata_document_supported === true`), then DCR (native), as before.
- `cimdClientId()` validates the URL: https, a path, no query, fragment, login, dot or encoded-dot/slash segments, at most 2048 chars. A set but invalid value refuses sign-in with a message (it is not silently skipped).
- `GET /api/apps/mcp/client-metadata` (owner only) returns the document to publish; the Sign in step of Add MCP server shows it with a Copy JSON button when the setting is set.
- Loopback redirects are listed without a port (RFC 8252); unverified whether a given server accepts that.
- Tests (oauth.test.ts, 4 new, 16/16 pass against the fixture AS): URL validation negatives; live CIMD use with no DCR call and no client secret; negatives: unset, or server not advertising support, falls back to DCR; typed client id still wins; a bad URL refuses before any authorize request; the route refuses a non-owner.

## Threat model
- Who can reach it: the setting is owner-only (a paired device's PUT /api/settings is refused because the field has no `device: true`); the route is owner-only; the value is used only at the owner's Sign in click.
- What an attacker could do: with the setting they could make Tabs present an attacker-hosted client_id to an AS (consent screen shows their client name; the redirect_uris in their document is theirs). That needs owner-level access, which already can add any MCP server. A hostile AS cannot make Tabs send the URL: it is sent only if the owner set it and the AS advertises support, and the URL is public by design. No secret is involved (public client, no secret stored).
- Checks that stop them: owner-only setting and route; strict URL validation; issuer-keyed credentials, `iss` check, resource check, PKCE, loopback-only redirect and guarded fetch are all unchanged. Nothing was relaxed, so no relaxation tests beyond the negative gates above.

## QA should check
- Against a real server that supports CIMD, once the owner publishes the JSON (nothing real was tried: unverified).
- Dialog: open Add MCP server, hit a 401 server, with the setting empty (no section) and set (JSON plus Copy).
- Settings page shows the new text field for MCP servers.
- Base issue (not mine): on origin/build, `GET /api/claude-code/sessions/:id/prs` is declared twice (routes.prs.ts and routes.attach.ts), so every createApp test fails. I ran the tests with a temporary local rename and reverted it.
- Typecheck: server and desktop show 19 errors, none in touched files (baseline).

Merged during the owner's QA skip (2026-12-19); QA pending before install. Not merged yet: security review next.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
