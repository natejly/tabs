# INT-3b: entry-driven connect, catalog cards, adoption

Stacked on feat/int-3a-catalog (INT-3a, INT-2, INT-1 are not in build yet); merge the base PRs first.

## What changed and why
- `connectRemote` (mcp/servers.ts) is the one remote-add flow (start, finish, review, approve). The generic Add dialog and the catalog both call it; the dialog behaves as before.
- A catalog connection uses only the entry's own URL (or a named variant), is checked against private addresses before any request, uses the no-redirect transport, and keeps that rule on later sessions and tool looks. The record carries `integration: { id, variant?, v }`.
- The integrations plugin registers one "not connected" card per connectable catalog entry (`mcp:<id>`, no tools, suggestable, Connect opens `settings:integrations/<id>`). Connecting replaces it under the same id; disconnecting restores it.
- Boot adoption: a stored server whose normalized URL matches an entry gets `integration` (id, Bot toggles, policy, tokens, labels untouched; idempotent). Catalog ids are reserved so the generic dialog never uses them.
- A connected integration is never auto-enabled on Bots (`autoEnable: false`); its "New Bots" setting (`settings.plugins.integrations["newBots.<id>"]`, storage only) decides `defaultEnabled`.
- `AppRow.integration` and `PluginManifestDto.integration` (catalog id).

## Finding ids
INT-3-3, INT-3-5 and the 3b bullets of design/integrations.md (placeholders, strict transport, adoption, availability).

## Tests
plugins/integrations/connect.test.ts (15 tests): full connect through the fake MCP kit, hash pinning, request URL/name ignored, unknown variant, private host refused, later-session guard, placeholders, replacement and restore, Bots untouched, New Bots default, adoption (keeps everything, stable on second boot, no card over a foreign id), reserved ids, `hasMcp` regression. Proof: with the four source files at the parent commit the file fails to load. Plus 143 passing in the related server suites; server and protocol typechecks clean.

## Behaviour the owner will notice
Apps now lists not-connected catalog services (Notion, Linear, Sentry, Airtable, Context7, DeepWiki) as cards that open the Integrations page target. Existing hand-added servers at those URLs become catalog connections without losing anything. A hand-added server named like a catalog entry gets `name-2` as its id.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
