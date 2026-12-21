INT-3b: entry-driven connect, catalog cards, adoption

## Summary

- `connectRemote` (`mcp/servers.ts`) is now the one remote-add flow (start, finish, review, approve). The generic Add dialog and the catalog both call it, and the dialog behaves as before (finding INT-3-3).
- A catalog connection uses only the entry's own URL (or a named variant). It is checked against private addresses before any request, uses the no-redirect transport, and keeps that rule on later sessions and tool lookups. The stored record carries `integration: { id, variant?, v }`.
- The integrations plugin registers one "not connected" card per connectable catalog entry (`mcp:<id>`, no tools, suggestable, Connect opens `settings:integrations/<id>`). Connecting replaces it under the same id, and disconnecting restores it.
- Boot adoption: a stored server whose normalized URL matches an entry gets the `integration` field. Its id, Bot toggles, policy, tokens and labels are untouched, and the step is idempotent. Catalog ids are reserved, so the generic dialog never uses them.
- A connected integration is never turned on for existing Bots automatically (`autoEnable: false`). Its "New Bots" setting (`settings.plugins.integrations["newBots.<id>"]`, storage only for now) decides `defaultEnabled`.
- Protocol: `AppRow.integration` and `PluginManifestDto.integration` (catalog id).

## What the owner will notice

In plain words, the owner can now:

- See Notion, Linear, Sentry, Airtable, Context7 and DeepWiki in Apps as cards that are not connected yet, and press Connect to start that service's own sign-in, which opens the Integrations page target. The app never connects to anything except the service's own address from the catalog, so a request cannot point it somewhere else.
- Keep a server they added by hand: if its address matches a catalog service it becomes that catalog connection without losing its settings, tokens or Bot toggles. It then uses the stricter connection rule (public host, no redirects).
- Add a new service without it switching itself on for every existing Bot.

Two small side effects:

- A hand-added server named like a catalog entry (for example "Linear") now gets `linear-2` as its id, even when nothing is connected, because catalog ids are reserved.
- Forgetting a hand-added server that held a catalog id at another address restores no card until the next boot.

## Tests

- `plugins/integrations/connect.test.ts`, 15 tests: a full connect through the fake MCP kit, hash pinning, request URL and name ignored, unknown variant refused, private host refused, the later-session guard, placeholders, replacement and restore, Bots untouched, the New Bots default, adoption (keeps everything, stable on a second boot, no card over a foreign id), reserved ids, and a `hasMcp` regression.
- Failure proof: with the four source files at 89e9a77c9, `connect.test.ts` fails to load (0 pass, 1 fail).
- Review 1: server and protocol `tsc` clean; `pnpm test:scoped --no-e2e`: 117 pass, 0 fail; `tsx --test` over the mcp, apps and integrations tests: 195 tests, 194 pass, 1 fail. That one is `plugins/mcp/stdio.test.ts` ("creation paths..."): its list of files that import `mcp/servers` already grew at INT-3a, so it is a known ratchet failure, not caused by this package.

## Review

- `audit-1219/qa/reviews/INT-3b-1.md`, round 1: pass, no blocking items. Probes covered a redirecting catalog host (refused, kit never contacted), a device token on the connect route (refused), and a stored integration record that redirects (session rejected).
- The passing verdict covers 50671b35c. The branch head `origin/feat/int-3b-connect` is 50671b35c, so it equals the reviewed head.

## Notes

- This branch contains INT-3a (89e9a77c9), so INT-3a lands first. TAB-3 is stacked on INT-3b. INT-1 and INT-2 are already in build.
- Minor items left: no committed test covers the no-redirect rule for a catalog connect (only the private-host check is tested; probes passed); a hand-added server at a catalog id but another URL gets no card and logs a warning.
- Follow-ups: INT-4 plugs client strategies into `connectRemote`; INT-6 owns the New Bots control and the write path of `newBots.<id>` and must call `reregister` after changing it.
- No UI change in this package, so no screenshots.
- The main session tests this head merged on build and lands it as a merge commit pinned to the reviewed head.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
