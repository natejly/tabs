## INT-2: MCP tool risk

Stacked on INT-1 (feat/int-1-registry-hooks); merge after it. Spec: audit-1219/qa/fix-INT-2.md (Round 1).

### What changed and why
Every MCP tool was a plain write, so a read-only lookup asked every time while a delete or invite tool could run under Skip. Tools are now classed (read, write, send, delete) from the server's annotations, an owner trust switch and the tool name, and the class drives the gate.

- Generic hook (own commit): `risk.noAllow` on a plugin manifest. A stored Allow on a listed tool counts as Ask at gate time, and the owner route refuses to store Allow (400). Plugins that do not set it are unchanged.
- `listTools` keeps four boolean annotation hints. `hashTools` is unchanged byte for byte (golden-hash test); the hints get their own pin, `McpServer.labels`.
- Labels pin: a label that tightens applies at once (audited `mcp_labels_tightened`); one that loosens is parked (`mcp_labels_parked`), the tool keeps its stricter class, and the owner accepts it on the existing accept step.
- `classify()` (plugins/mcp/classify.ts, pure): table, then annotations that can only tighten, then the leading verb (send, post, reply, publish; delete, remove, archive, invite, share, pay, ...). A missing annotation is a write.
- Manifest: reads are `readOnly` (default Allow, offered in plan mode, still taint); send and delete are outbound with a send floor; delete is destructive, irreversible and Ask or Block only. The card shows the class and the full body.
- Owner switch `PUT /api/apps/mcp/servers/:id/trust` (owner only, audited `mcp_trust_hints`; package servers refused).
- `AppTool.class` (additive) for grouping; shared test kit `plugins/integrations/testkit.ts` (fake MCP and fake OAuth servers).

### Finding ids
INT-2-1 to INT-2-4 and INT-2-6 fixed; INT-2-5 refuted as written (only a doc clause added).

### Tests
New: noallow.test.ts, classify.test.ts, testkit.test.ts, mcprisk.test.ts, golden case in mcphooks.test.ts. Each fails without its fix (see the spec). Server and protocol typecheck clean; `pnpm test:scoped --no-e2e` shows only the 7 baseline failures.

### Behaviour the owner will notice
Tools named delete_*, remove_*, invite_*, share_* and the like now ask in every mode, including Skip, and cannot be set to Allow; a stored Allow on one becomes Ask. Trusted read-only tools (after the owner turns on the trust switch) stop asking. Nothing changes for a server until labels are first recorded on reconnect.

Round 2: the owner review lists every parked tool, and accepting a tool-pin review no longer adopts an unseen label loosening (it is parked for its own accept). Two new mcprisk tests, each failing on the round 1 source.

Round 3: merged build and classified the new trust route as owner in routeclass.test.ts (it failed without the row, passes with it).

### Screenshots
None (no UI change).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
