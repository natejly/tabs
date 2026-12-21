INT-2: MCP tool risk classes for third-party tools

## Summary

- Every third-party MCP tool used to be a plain write: a read-only lookup asked every time, while a delete or invite tool could run under Skip. Tools are now classed read, write, send or delete, and the class drives the approval gate.
- New generic hook `risk.noAllow` on a plugin manifest: a stored Allow on a listed tool counts as Ask at gate time, and the owner route refuses to store Allow (400). Plugins that do not set it are unchanged.
- `classify()` (plugins/mcp/classify.ts, pure) decides the class from a table, then from the server's annotations (which can only tighten), then from the leading verb of the tool name (send, post, reply, publish; delete, remove, archive, invite, share, pay and similar). A missing annotation is a write.
- `listTools` keeps four boolean annotation hints. `hashTools` is unchanged byte for byte (a golden-hash test pins it); the hints get their own pin, `McpServer.labels`. A label change that tightens applies at once (audited `mcp_labels_tightened`); one that loosens is parked (`mcp_labels_parked`), the tool keeps its stricter class, and the owner accepts it on the existing accept step.
- New owner-only switch `PUT /api/apps/mcp/servers/:id/trust` (audited `mcp_trust_hints`; package servers are refused). The route is owner-only (its handler calls `denyNonOwner` first) and has its row in routeclass.test.ts as `owner`.
- Additive `AppTool.class` for grouping, and a shared test kit (`plugins/integrations/testkit.ts`: a fake MCP server and a fake OAuth server).

## What the owner will notice

- Tools named delete_*, remove_*, invite_*, share_* and the like now ask in every mode, including Skip, and cannot be set to Allow. A stored Allow on one becomes Ask.
- Read-only tools stop asking once the owner turns on the trust switch for that server. They are offered in plan mode and still count as tainting.
- Send and delete tools show their class and the full body on the approval card.
- The owner review of a changed server lists every parked tool, and accepting a tool-pin review does not adopt an unseen label loosening; that is parked for its own accept.
- Nothing changes for a server until labels are first recorded on reconnect.

## Tests

New: noallow.test.ts, classify.test.ts, testkit.test.ts, mcprisk.test.ts (12 tests), a golden-hash case in mcphooks.test.ts, and the trust route row in routeclass.test.ts. Each fails without its fix.

- `npx tsx --test --test-timeout=120000 src/routeclass.test.ts src/mcprisk.test.ts src/mcphooks.test.ts src/plugins/mcp/classify.test.ts src/plugins/noallow.test.ts src/plugins/integrations/testkit.test.ts` from packages/server: 61 tests, 61 pass, 0 fail.
- `pnpm -C packages/server exec tsc --noEmit`: exit 0.
- `pnpm test:scoped --no-e2e`: 15 changed files, 85 tests, 85 pass, 0 fail.
- Proof for the route row: routeclass.test.ts taken from build gives 19 pass and 1 fail naming only the trust route; with the row it is 20/20.

## Review

- audit-1219/qa/reviews/INT-2-1.md (changes), INT-2-2.md (pass at 44c47b35b), INT-2-int1224.md (integration note: routeclass.test.ts missed the trust route), INT-2-3.md (pass at 383a3cf97).
- Review 3 covered head 383a3cf97, which is the branch head. Its diff against build is 15 files, all INT-2.
- **Integration (INT-1226).**
  - Tested merged on build 05f2bb194 with seven other packages; the merged tree is b7e9537ec.
  - No test fails only on the merged tree. mcprisk, mcp/classify, noallow, testkit and optin pass, alone and in the full suite.
  - It lands as a merge commit pinned to 383a3cf97. INT-3a and INT-3b, which are stacked on it, land after it.

## Notes

- Minor items left open from review 2: a parked label loosening has no UI Accept path yet (status stays ready); `leadingVerb` looks at the first word only; `labelsStep` audits `mcp_labels_tightened` for a neutral change; `row()` shows class `send` for any outbound tool.
- INT-3a (feat/int-3a-catalog) is stacked on this branch.
- No UI file changed, so there are no screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
