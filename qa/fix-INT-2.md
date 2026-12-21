# INT-2: MCP tool risk (annotations, separate label pin, classifier, server-side refusal, test kit)

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/intg-2, branch feat/int-2-tool-risk. It is stacked on origin/feat/int-1-registry-hooks (e35159068), which itself contains fix/qa-qf-e2: neither is in build yet (checked with merge-base against origin/build 68a506a21). Merge origin/feat/int-1-registry-hooks again before review if it moved, and origin/build once INT-1 lands. Dependencies installed; tree clean; no product code changed in this step.

Design: audit-1219/design/integrations.md section 3 and "INT-2" in section 6; check notes in design/integrations-1220/3-check.md (finding 2: the pin hash must not change; finding on S/apps.ts route; INT-2 files must include mcphooks.test.ts).

## Scope
1. `listTools` keeps tool annotations (size-capped). They are stored in a new `McpServer.labels` with its own `labelsHash`; `hashTools` output is unchanged for every tool.
2. A pure classifier `plugins/mcp/classify.ts`: `classify(tool, { table?, trustHints }) -> class` (read, write, send, delete; unknown is write).
3. `manifestFor` uses the class: `write`, `readOnly`, `destructive`, `irreversible`, `outbound`, `risk.floors`, and the full body in the card `detail` for send, post and share classes.
4. Owner switch `McpServer.trustHints` with owner-only `PUT /api/apps/mcp/servers/:id/trust`, audited `mcp_trust_hints`.
5. Server-side refusal of Allow on a risky-class tool (route 400), and a stored Allow on a now-risky tool counts as Ask at gate time.
6. `AppTool.class` so the UI can group; the shared fake MCP and fake OAuth test kit `plugins/integrations/testkit.ts`.

## Findings (checked against the worktree)

| id | status | file:line | fix plan |
|---|---|---|---|
| INT-2-1: `listTools` drops `annotations` | confirmed | plugins/mcp/servers.ts:206 (`out.push({ name, description, inputSchema, ui })`); `McpTool` (servers.ts:41) has no annotations field; the SDK `Tool` type carries `annotations` (`r.tools` is kept in `raw` at :195) | Add `annotations?: { readOnlyHint?, destructiveHint?, idempotentHint?, openWorldHint? }` to `McpTool`. In `listTools` keep only those four known keys with boolean values (anything else dropped), drop the field when none survive. No free text is stored, so the size cap is the four booleans; `title` is not kept. |
| INT-2-2: the pin hash ignores annotations | confirmed | servers.ts:90-91 (`hashTools` hashes name, description, schema, ui only); `diffTools` :93-101 uses it per tool | Keep `hashTools` byte for byte (blocking in review if its output changes for any existing tool; add a golden-hash test in mcphooks.test.ts). Add `labelsHash(tools)` (SHA-256 over sorted `[name, canon(annotations)]` of tools that have annotations) and `McpServer.labels?: { hash: string; tools: Record<string, Annotations> }` (what the owner's current class rests on) plus `labelsPending?` for a parked loosening. Compared in `session()` next to the existing hash check but never throws and never parks calls. |
| INT-2-3: every tool is `write: true`; the only outbound signal is a word match | confirmed | servers.ts:408 (`write: true`), :438 (`outbound: tools.filter(sendLike)`, `untrusted: tools.map`), :169 (`sendLike` regex over name and description) | `manifestFor` calls `classify` per tool. Reads: no `write`, `readOnly: true` (INT-1 makes them default Allow and offered in plan mode). Others: `write: true`. `sendLike` is kept for non-reads only (a read whose description says "message" no longer asks). `untrusted` stays every tool (taint unchanged). |
| INT-2-4: delete, invite and share tools are plain writes, and Skip would run them | confirmed | servers.ts:438 (`outbound` only from `sendLike`: `delete_page` does not match); feel.ts:512 `skipFloor` only names a send for names matching SEND_NAME or when `o.send` (loop.ts:2012 passes `send: snap.outbound.has(name)`), so membership in `outbound` is the lever; approvals.ts:410-417 waives everything except floors under Skip | Delete class (leading verb delete, remove, archive, trash, invite, share, grant, revoke, pay, charge, refund, transfer, or `destructiveHint: true`) goes into `outbound` (so the send floor holds under Skip, and the loop forces the card; no `skipApproval` is ever set on an MCP tool), `risk.floors[name] = ['send']`, and `destructive: () => true`, `irreversible: () => true` (the owner is asked in every mode). Payment-named tools also keep the kernel payment floor (feel.ts:265). |
| INT-2-5: stale claim that MCP tools cannot be destructive or irreversible (tools/types.ts:175, :209) | refuted as written | tools/types.ts:174-175 and :208-209 are plain doc comments for `irreversible` and `destructive` and make no MCP claim; the only MCP sentence is :194 ("packages and MCP tools cannot" define `skipApproval`), which is true and must stay true. No other stale claim found (searched tools/types.ts, plugins/types.ts, loop.ts, toolpipeline.ts, approvals.ts) | No claim to fix. Add one clause to the `destructive` doc comment ("MCP tools set it from their delete class") so the next reader does not assume the opposite. |
| INT-2-6 (needed by the design, not an audit finding): the route accepts Allow on any tool, and `policy()` honours a stored Allow | confirmed | apps.ts:93-101 (`PUT /api/apps/:id/tools/:tool` stores any of allow, ask, block that differs from the default); registry.ts:304-306 `policy()` returns the stored value first | See "Decision: generic hook" below. |

## Decision: a generic hook for the server-side refusal (recorded)
The design lists apps.ts but not registry.ts. Refusal at the route alone is not enough, because a stored Allow on a tool that later becomes risky must be overridden at gate time, and the gate reads `ctx.plugins.policy()` (loop.ts:1932). Using `outboundOf` as the risky set would regress Google (an owner may set Allow on `gmail_send` today). So:
- First commit of the package (own commit, generic, no MCP or vendor name): `risk.noAllow?: string[]` on `PluginManifest` (plugins/types.ts), "tools that accept only Ask or Block". `Registry.policy()` returns `'ask'` when the stored value is `'allow'` and the tool is in the owner plugin's `risk.noAllow`; `defaultPolicy` already gives Ask for outbound tools. `apps.ts` PUT answers 400 "<tool> can only be set to Ask or Block" for `allow` on a tool in `risk.noAllow` of the plugin that owns it. Plugins that set nothing are unchanged (tested on a google-style fake).
- Second commit onward: everything under plugins/mcp/ and plugins/integrations/.
- This is the same pattern as INT-1 (generic hook first, own commit). Files beyond the design's list: plugins/registry.ts, plugins/types.ts, plus apps.ts which is on the list.

## Class rules (classify.ts, pure; nothing outside plugins/mcp and plugins/integrations)
Inputs: tool name, optional annotations, optional catalog table (`{ risky?: Record<string, 'send' | 'delete'>, reads?: string[] }`), `trustHints`. Order, exactly as the design:
1. Table first, exact names: `risky[name]` gives that class; `reads` gives read (the table is the maintainer's own statement, so no trust flag is needed for it).
2. Otherwise annotations may only tighten: `destructiveHint: true` is delete; `readOnlyHint: true` is read only when `trustHints` is true; `readOnlyHint` false or absent is write. A missing annotation is a write, never a read. `openWorldHint: true` on a write, with the leading verb not a read verb, stays write (no new class; it is shown on the card).
3. The leading verb of the name (split on `_`, `-` or camelCase; first word only) tightens even a trusted read: send, post, reply, publish are send; delete, remove, archive, invite, share, pay, charge, refund, transfer, grant, revoke are delete. `message` and `email` are nouns: `get_message`, `read_email`, `search_message` stay reads (when trusted) and plain writes (when not).
4. Class decides: read gives `readOnly`, no `write`; write gives `write`; send gives `write`, outbound, send floor; delete gives `write`, outbound, send floor, `destructive`, `irreversible`, and the tool is listed in `risk.noAllow` (send is Ask by default and may be set to Allow by the owner, as today; only delete accepts Ask or Block).
Decision: the design table puts only the delete/invite/share/pay row at "Ask or Block only", so `noAllow` holds the delete class only.

## Labels pin (separate from the tool pin)
- `McpServer.labels` records, at approval, the annotations per tool and `labelsHash`. Approval sites that store tools (connect approve in plugins/mcp/index.ts, `connectFirst`, `acceptChanges`, `addLocal`) also store labels taken from the same listing. Storing happens beside the existing `hash` and does not alter it.
- A server with no `labels` (every server stored today) takes its first labels as tightening-only: recorded; a read label has no effect unless `trustHints`; so nothing is parked on upgrade and nothing becomes Allow by itself. Its `hash` and `pending` behaviour are unchanged (tool pin test must stay green).
- On every reconnect `session()` computes `labelsHash` of the fresh list and compares with `labels.hash`:
  - equal: nothing.
  - changed and every difference tightens (a new `destructiveHint: true`, `readOnlyHint` true to false/absent, a new tool with any label): applied at once to the stored `labels`, manifest re-registered, audit `mcp_labels_tightened` with tool names only.
  - any difference loosens (`readOnlyHint` becoming true, `destructiveHint` dropped or false): the loosening part is held in `labelsPending` and a `mcp_labels_parked` audit entry is written; until the owner accepts it the tool keeps its old (stricter) class; calls are not refused; the tightening part of the same change is still applied. Owner accept: `acceptChanges` also adopts `labelsPending` (the review view lists them; no new route).
- A tool whose only change is a label never moves `hashTools`, so no server is parked for a label change alone. A change to name, description or schema still parks as today.

## Trust switch
`McpServer.trustHints?: boolean` (default absent = false). `PUT /api/apps/mcp/servers/:id/trust` body `{ trust: boolean }`, `denyNonOwner`, 404 for an unknown server, 400 for a stdio or package-declared server that is not the owner's (package servers cannot be trusted by the owner here: `rec.source` set gives 400, because a package author could otherwise ship the label; decision recorded), audit `mcp_trust_hints` with id and value, re-register the manifest. Turning trust on never loosens a delete or send verb or table risky entry. The `tabs` CLI token is already refused by the default-deny root (auth.ts CLI_ALLOWED); a test confirms it.
The catalog `trustReadOnlyHints` entry flag arrives with INT-3a; INT-2 only reads an optional `trust` parameter that INT-3a supplies (no catalog here).

## Card detail
For send and delete class tools `detail` shows the full input JSON of the body fields (no 80-character cut; `JSON.stringify(i, null, 2)` stays but is not sliced), plus the class line ("Class: send") and, for a URL in the input, a note that links may be fetched or unfurled by the recipient. `summary` keeps its 80-character slice (a title, not the body). Secrets never appear in either (inputs only).

## Shared test kit (plugins/integrations/testkit.ts)
Exports used by INT-2 and the later packages. No real host, no real sign-in; loopback only:
- `fakeMcpServer({ tools, auth?, port? })`: streamable HTTP like `fakeMcp` in mcp.test.ts:18, with `tools/list` that returns annotations (via the SDK `registerTool` `annotations`), a mutable tool list, hit log, optional 401 with a `WWW-Authenticate` header naming the fake resource-metadata URL, `close()`.
- `fakeOAuthServer({ iss? })`: discovery documents (protected-resource and authorization-server metadata), DCR, authorize that calls the loopback function directly, token, rotating refresh, revoke, optional `iss`, hit log. Patterns from plugins/mcp/oauth.test.ts:19.
- A thin re-export for plugins/mcp/testdata (the "copy of the idea" in the design) only if a test there needs it; no duplicate logic.
- mcp.test.ts's local `fakeMcp` is not rewritten (churn); the kit has its own test (`testkit.test.ts`): the 401 carries the header, a refresh token rotates once, revoke is recorded, `iss` appears only when asked.
Decision: the kit lives under plugins/integrations/ as the design says, but INT-3a creates that plugin directory; INT-2 adds only testkit.ts and its test there, no `index.ts`, so nothing registers as a plugin (the registry loads dirs by their default export; the plugin-import-closure test must be checked, see risks).

## AppTool class
`AppTool.class?: 'read' | 'write' | 'send' | 'delete'` in packages/protocol/src/index.ts (:2994), filled by `row()` in apps.ts. Decision: nothing in `ToolDef` carries the class, so `row()` derives it generically (no new manifest field): readOnly gives `read`, in `risk.noAllow` gives `delete`, outbound gives `send`, otherwise `write`, for every plugin. This is generic and covers Google too, and keeps classification code inside plugins/mcp. The desktop and iOS UI may group by it later; INT-2 changes no UI screen (blocking rule: the UI is not the guard). The protocol is a wire change, additive and optional; iOS ignores unknown fields (check the Swift decoder in the review).

## Tests planned
New or extended, all `node:test` on `makeCtx` with the kit, no network beyond loopback:
- classify.test.ts (table-driven, pure): annotations present, absent, lying (a destructive tool claiming `readOnlyHint: true` with the `delete_` verb is delete; a `readOnlyHint: true` tool with a write description stays read only when trusted); name verbs `get_message`, `read_email`, `search_message` read, `send_message`, `post_comment`, `reply_to`, `deleteThread` (camelCase) not read; table override beats annotations both ways; `API-post-page` as a read with trust (design example: leading verb is `API`, not `post`: classed by the table or annotation, verb rule only on the first word); description words ("message", "send") never make a read ask; no annotation is write whether trusted or not.
- hooks commit: a fake plugin with `risk.noAllow`: stored Allow reads back Ask from `policy()`; route PUT allow gives 400, ask and block succeed and are stored/cleared like today; a plugin without the field and a google-style outbound tool still accept Allow.
- servers/mcp tests with the fake server:
  - read with trusted hint: policy Allow, offered in plan mode, still taints the turn;
  - same tool, server not trusted: Ask;
  - missing annotation: Ask and `write`;
  - `delete_page`: `destructive`, listed in `outbound`, Ask under every mode; under Skip the send floor holds; under Auto it goes to the owner (use the approvals gate directly as in existing gate tests);
  - an old stored server (no `labels`) after upgrade: not parked, `hash` equals the same value `hashTools` gave before (golden hash literal in mcphooks.test.ts), manifest registers, first labels recorded tightening-only;
  - tightening label applies at once and `mcp_labels_tightened` is audited;
  - a loosening flip on a trusted server parks only the labels (`labelsPending` set, status still `ready`, tool keeps old class, call succeeds); accepting adopts it;
  - PUT Allow on a delete-class tool gives 400, stored Allow on a tool that becomes risky (label flips to destructive) is treated as Ask at gate time;
  - trust route: owner 200 and audited; paired-device principal 403; CLI token 403; unknown id 404; package server 400;
  - nothing in the MCP manifest sets `skipApproval` (assert over every tool);
  - `tools.test`-style: tool-pin test in mcp.test.ts and mcphooks.test.ts stay green unchanged.
- testkit.test.ts as above.
- Plan mode: a trusted read is offered while `planMode` is on, an untrusted one is not.
- Regression: registry-hooks.test.ts, installed-default, corefold, alwayson, apps.test.ts, mcp-apps, mcp-qfd2, mcppkgguard, oauth.test.ts.

Proof of failing without the fix (pkg-common): commit each step with its own tests (hook commit, classifier, labels pin, trust route, manifest wiring, kit), check out the parent's source files over the tree, confirm the new tests fail, restore with git checkout HEAD, confirm git status clean. Baseline: record pre-existing failures before changing code (INT-1 recorded 7 fail in server scoped tests: browsermcp wiring x2, plugin import-closure (e), slots provider x3, v3 plugins catalog; plus prompt-budget and desktop locale-parity). Pass means no new failure. Run through heavy.sh (HEAVY_SLOTS=3) with the Node 22.23.5 PATH; server tests with the package's tsx --test and --test-timeout=120000.

## Risks
- `session()` is a hot path shared with QF-E2's `sweepSessions`; the label step must run after the existing hash decision and must never throw or park. Merge conflicts with INT-3/INT-4 on servers.ts and index.ts (design says whichever merges second rebases).
- `manifestFor` re-runs on every register; classification must be deterministic from stored data (no network), so `Registry.policy()` and the snapshot see the same class every time.
- Setting `outbound` for delete class changes behaviour for existing servers whose tools are named delete_*: they were Ask already (every MCP tool is Ask), they now also force the card under Skip. This is the intended safety gain and is the one change the owner will notice.
- Existing owners who stored Allow on an MCP tool that classifies as delete will find it behaves as Ask. Intended; the Apps page shows Ask once the policy is re-read (the row uses `policy()`).
- The import-closure and core-imports ratchet tests (already failing in the stack) may need the new testkit under plugins/integrations/ added to their allowlists; check them with git stash-free comparison against the baseline and do not widen them for production code.
- Label stripping: only four boolean keys are stored, so a server cannot grow the store or smuggle text through annotations.
- The paired-device rule (tighten, never loosen) is satisfied by the existing owner-only routes; no new device-reachable route is added.

## Blocking in review
A hint loosening without the trust flag or the owner switch; a missing annotation treated as a read; any `skipApproval` on an MCP tool; classification code outside plugins/mcp or plugins/integrations (the generic `noAllow` hook and the generic `class` derivation in `row()` are the only core edits); any change to `hashTools` output for existing tools; the UI as the only guard against Allow on a risky tool; a vendor or service name in registry.ts, apps.ts or types.ts.

## Owner calls
None. Product choices follow design/integrations.md (INT-2) and DECISIONS.md. A real service is not needed: all tests run on the kit, and the first catalog entries' `trustReadOnlyHints` flags come only after the owner's manual QA in INT-3a.

## Files touched (planned)
- plugins/registry.ts, plugins/types.ts (the generic `risk.noAllow` hook, own commit), apps.ts (route 400, and `AppTool.class` in `row()`), packages/protocol/src/index.ts (`AppTool.class`, additive).
- plugins/mcp/servers.ts, plugins/mcp/classify.ts (+ classify.test.ts), plugins/mcp/index.ts (trust route and approval sites storing labels).
- plugins/integrations/testkit.ts (+ testkit.test.ts).
- mcp.test.ts (extend), mcphooks.test.ts (golden `hashTools` case), new labels and trust tests.
- PR body goes to audit-1219/prs/INT-2.md at the build step.

## Round 1 (build, no review)

Head 990492618 on feat/int-2-tool-risk, stacked on origin/feat/int-1-registry-hooks (e35159068, already contains build 68a506a21; nothing to merge).

Commits: 6a89344c7 hook (`risk.noAllow`), e920dfb77 classifier, f0fa8ad43 test kit, 990492618 wiring.

### What changed
- Hook (generic): `risk.noAllow` in plugins/types.ts; `Registry.policy()` returns Ask for a stored Allow on a listed tool; new `Registry.noAllow()`; apps.ts PUT answers 400. The same commit holds the generic `class` derivation in apps.ts `row()` (readOnly gives read, noAllow gives delete, outbound gives send, else write).
- plugins/mcp/classify.ts: pure `classify`, `cleanAnnotations`, `leadingVerb`, `loosens`.
- plugins/mcp/servers.ts: `McpTool.annotations` (four booleans, set in `listTools`), `Labels`, `labelsHash`, `labelsOf`, `labelsStep`; `McpServer.labels`, `labelsPending`, `trustHints`; `session()` runs the label step after the tool-pin decision inside try/catch; `manifestFor` uses `classOf`; `acceptChanges` adopts labels and also works for a label-only review (hash = `labelsPending.hash`); `connectFirst` stores labels.
- plugins/mcp/index.ts: connect approve and `addLocal` store labels; owner-only `PUT /api/apps/mcp/servers/:id/trust`; the detail route reports `labelsPending` and `trustHints`.
- packages/protocol: `AppTool.class` (additive, optional). tools/types.ts: doc clause only.
- plugins/integrations/testkit.ts: `fakeMcpServer`, `fakeOAuthServer` (no index.ts).

### Tests and proof
- plugins/noallow.test.ts (3): stored Allow reads Ask, route 400 / ask / block, plugin without the field and an outbound tool still accept Allow. Proof: with registry.ts, types.ts, apps.ts from e35159068, 2 of 3 fail (the third is the unchanged-behaviour case, which must pass).
- plugins/mcp/classify.test.ts (11, pure): new file, cannot exist without the classifier.
- plugins/integrations/testkit.test.ts (4): header on 401, refresh rotates once, revoke recorded, `iss` only when asked, annotations through `listTools`. Proof: with servers.ts from f0fa8ad43 the annotations test fails.
- mcprisk.test.ts (10): trusted read Allow / readOnly / plan mode / taint; untrusted and unannotated Ask; delete class destructive, irreversible, outbound, send floor under Skip via `skipFloor`, Allow 400; card detail; no `skipApproval`; old stored server not parked and first labels recorded; tightening applied and audited; loosening parked (status ready, old class, call succeeds, accept adopts, no double audit); stored Allow becomes Ask on a new destructive label; trust route owner 200, device 403, `tabs` CLI token 403, 404, package server 400, bad body 400; manifest deterministic. Proof: with servers.ts and index.ts from f0fa8ad43 the file does not load (missing exports) and the run shows 2 failing files/tests.
- mcphooks.test.ts: golden `hashTools` literal (computed with the pre-change algorithm in an independent script) and annotations do not move it. This is a regression guard: it passes with and without the fix by design.
- Runs (heavy.sh, Node 22.23.5): server `tsc --noEmit` exit 0; protocol `tsc --noEmit` exit 0; targeted files above plus mcp.test, apps.test, mcp-apps, mcp-qfd2, mcppkgguard, oauth.test, registry-hooks, mcphooks: 131 tests, 129 pass, 2 fail (the two mcprisk tests that then failed on a test setup bug, fixed: `syncInstalled()` is needed on a ctx built with extra plugins), re-run mcprisk 10/10; `pnpm test:scoped --no-e2e`: 309 server tests 302 pass, 7 fail = exactly the baseline (browsermcp wiring x2, import closure (e), slots provider x3, v3 plugins catalog), desktop-side 15/15.

### Decisions
- Classification reads `rec.labels.tools` (the pinned annotations), never the raw listing, so a server cannot loosen its own class between approvals. Stored `McpTool.annotations` is informational and not hashed.
- A label-only loosening has no `pending`; the review is the `labelsPending` hash on the existing accept step (no new route).
- `noAllow` holds the delete class only; send stays owner-settable. The trust route allows stdio servers (owner-added) and refuses package servers.
- Write-class tools whose name or description match the old send wording stay `outbound` (kept for non-reads only); they get no send floor entry.

### Left out
- No UI change (the desktop and iOS may group by `AppTool.class` later; the Swift decoder check is for review). Desktop typecheck not run: the protocol change is one optional field, server and protocol typecheck cover it.
- Catalog `trust` parameter and table: INT-3a supplies them (`classify` already accepts a table).

## Round 2 (fix of review INT-2-1)
Head: the commit after 990492618 on feat/int-2-tool-risk (see the handoff note).
- Blocking 1: `labelsPending` now carries `parked` (the names `labelsStep` parked); the detail route lists `parked`, so a tool that dropped its only annotation (`wipe`) is shown. Files: plugins/mcp/servers.ts, plugins/mcp/index.ts.
- Blocking 2: `acceptChanges` on a tool-pin review runs `labelsStep(rec, fresh)` (tighten at once, park loosenings, audit both) instead of `labelsOf(fresh)`. A label-only review still adopts the labels the owner saw. After a tool-pin accept the loosened tool stays Ask until its labels are accepted separately.
- Blocking 3: scoped tests re-run (below).
- Minor items not changed (leadingVerb first word only follows the spec; neutral-change audit; row() send class): left for the owner call on the verb scan, none blocks.
- Tests (mcprisk.test.ts): the existing loosening test now expects `['lookup','wipe']`; new "review lists a tool that dropped destructiveHint" and "tool-pin accept does not adopt a label loosening". Proof: with servers.ts and index.ts from 990492618, mcprisk.test.ts is 9 pass 3 fail (tests 7, 8, 9); restored, 12/12.
- Runs: mcprisk + mcphooks + classify 34/34; server tsc exit 0; `pnpm test:scoped --no-e2e` server 311 tests 304 pass 7 fail = the same baseline 7 (browsermcp wiring x2, import closure (e), slots provider x3, v3 plugins catalog), desktop 15/15. Logs: $TMPDIR/int2r2*.log.

## Round 3 (fix of the INT-1224 integration note)
Head: 383a3cf97 on feat/int-2-tool-risk, on top of a merge of origin/build bbd7b0f67 (clean, no conflicts).
- Blocking 1: added `'PUT /api/apps/mcp/servers/:id/trust': 'owner'` to the CLASS table in packages/server/src/routeclass.test.ts, next to the other mcp server rows. The handler calls `denyNonOwner(c)` first, so owner is its class. The test names every unclassified route; only the trust route was missing.
- Proof: with the test file from origin/build (no row), routeclass.test.ts is 19 pass 1 fail, the failure naming only `PUT /api/apps/mcp/servers/:id/trust` ($TMPDIR/int2r3-fail2.log); with the row 20/20.
- Runs: routeclass + mcprisk + mcphooks + classify 54/54 ($TMPDIR/int2r3-pass.log); server tsc exit 0; scoped run below.
- No product decisions needed.
