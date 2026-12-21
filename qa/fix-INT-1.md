# INT-1: two generic registry hooks

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/intg-1, branch feat/int-1-registry-hooks, stacked on fix/qa-qf-e2 (f80729d6e). Merge that branch again before review if it has moved. Dependencies installed; tree clean; no product code changed in this step.

## Scope
Two generic hooks in the plugin registry, one commit each. No integration or MCP name may be added to registry.ts (it already tests `provider === 'mcp'`, which stays). No behaviour change for any plugin that sets neither field (no existing plugin sets either).

1. readOnly MCP tools default to Allow.
2. A manifest flag `autoEnable?: false` stops the registry turning a new installable app on for every Bot.

## Findings (checked against the worktree)

| id | status | file:line | fix plan |
|---|---|---|---|
| INT-1-1: `defaultPolicy` asks for every tool of an `mcp` plugin, so a readOnly tool cannot default to Allow | confirmed | plugins/registry.ts:304-307 (`c.connection.provider === 'mcp' \|\| outboundOf(c).includes(tool)` gives Ask). `ToolDef.readOnly` exists (tools/types.ts:127); no MCP tool sets it today (plugins/mcp/servers.ts) | Commit 1. In `defaultPolicy`: no connection gives Allow; a tool in `outboundOf(c)` gives Ask; for `provider === 'mcp'` return Allow only when `c.tools.find(t => t.name === tool)?.readOnly`, else Ask; other providers unchanged. Update the doc comment on `policy()`. |
| INT-1-2: `register()` and `syncInstalled()` turn every installable app on for all Bots on first sight, including a new MCP server | confirmed | registry.ts:144 (register), :167 (syncInstalled), :64 (`installable`: any non-hidden plugin with `connection` or a `pkg:` id); servers.ts:439 sets `connection: { provider: 'mcp' }`, not hidden | Commit 2. Add `autoEnable?: false` to the server `PluginManifest` (plugins/types.ts; not the protocol DTO, nothing on the wire changes). Skip `enableForAll` in both places when `m.autoEnable === false`. Still add the id to the seen set (so a later boot does not treat it as new). Make `defaultOn` (:67) and `defaultIds` (:266) use `installable(m) && m.autoEnable !== false`, otherwise a new Bot still gets the app from `defaultIds()` and the Apps page says "default on". `defaultEnabled` is still read as before, so `defaultEnabled: true` plus `autoEnable: false` is a default for new Bots only. |
| INT-1-3: the audit says a new server is off for every Bot | refuted (design already says so) | registry.ts:144 and the registry's own comment at :152-153; existing test plugins/installed-default.test.ts shows a live-registered `mcp:new` with `defaultEnabled:false` lands on existing and new Bots | The audit claim is wrong; `defaultEnabled:false` only affects the badge and the first-boot "old defaults" set. The test in this package proves the current behaviour and the hook's effect. |

Decision (recorded): the design says "`defaultOn()` still reads `defaultEnabled`". Read together with its test line ("appears in `defaultIds()` only"), that means the installable term is dropped for `autoEnable:false`, as planned above. `expected()` (registry.ts:349) already uses `!m.defaultEnabled` and needs no change.

## Tests planned
New file packages/server/src/plugins/registry-hooks.test.ts (design says "SP/registry-hooks.test.ts"), `node:test` on `makeCtx`, fake manifests only (no real MCP server, no sign-in):
- Hook 1: a `provider:'mcp'` plugin with a `readOnly` tool has policy Allow; the same tool also listed in `outbound` (and in `risk.outbound`) stays Ask; a non-readOnly tool stays Ask; an owner `toolPolicy` override still wins; a `provider:'google'` plugin is unchanged (non-outbound Allow, outbound Ask); `apps.ts` PUT still stores only differences from the default (a stored Allow on a readOnly tool is not written).
- Hook 2: a plugin with `autoEnable:false` is on no Bot after live `register()` and after `syncInstalled()` (first boot with untouched-default Bots, and a later boot); a Bot created afterwards does not have it; with `defaultEnabled:true` it appears in `defaultIds()` and `defaultOn()` only (new Bots get it, existing Bots are not changed); the seen set contains it so a reboot does not enable it; the same manifest without `autoEnable` is enabled for everyone as before (control).
- Regression: existing installed-default.test.ts, corefold.test.ts (defaultOn vs Bot list), alwayson, stalepluginids, boot tests stay green.

Proof of failing without the fix (per pkg-common): commit each hook with its tests, check out the parent's registry.ts (and types.ts for hook 2) over the tree, confirm the new tests fail, restore with git checkout HEAD and confirm git status is clean. Each commit must carry its own tests so each fails alone.

Baseline: record the pre-existing failures (prompt-budget test and desktop locale-parity are known; run server plugin tests plus `pnpm --filter @boathouse/server typecheck`) before changing code. Pass means no new failure. Every run through heavy.sh (HEAVY_SLOTS=3) with the Node 22.23.5 PATH.

## Risks
- `defaultOn` and `defaultIds` must change together; the corefold test compares `defaultOn(m)` with each new Bot's list, so a mismatch shows up there.
- `defaultPolicy` is also used by apps.ts:99 to decide what to store; with Allow as the default for readOnly MCP tools, an owner who sets Allow stores nothing, and one who sets Ask stores an Ask override. Correct, and tested.
- Allow by default is safe only because the loop still taints on reads and forces outbound calls to ask afterwards (loop.ts P5), and INT-2 adds server-side refusal for risky classes. INT-1 alone has no producer: no MCP tool sets `readOnly` until INT-2, so behaviour is unchanged on merge.
- Overlap with QF-E2 on registry.ts; this branch is stacked on it, so merge it again if it moves.

## Blocking in review
Any integration or MCP-service name in registry.ts; a behaviour change for a plugin that sets neither field; the two hooks not in separate commits; a `defaultOn`/`defaultIds` mismatch.

## Owner calls
None. Product choices follow design/integrations.md (INT-1) and DECISIONS.md. A real service is not needed; no manual QA line for this package.

## Files touched (planned)
packages/server/src/plugins/registry.ts, packages/server/src/plugins/types.ts, packages/server/src/plugins/registry-hooks.test.ts. PR body goes to audit-1219/prs/INT-1.md at the build step.

## Round 1

Built both hooks, one commit each, as planned (no review this round).

- Commit a1702117b (hook 1): `defaultPolicy` in plugins/registry.ts. No connection: Allow. Tool in `outboundOf`: Ask. `provider === 'mcp'`: Allow only when the tool has `readOnly`, else Ask. Other providers: Allow. Doc comment on `policy()` updated.
- Commit 20f347975 (hook 2): `autoEnable?: false` on the server `PluginManifest` (plugins/types.ts). New `autoInstalled(m)` (installable and not `autoEnable:false`) used by `defaultOn` and `defaultIds`, so they change together. `register()` and `syncInstalled()` still add the id to the seen set but skip `enableForAll`.
- Merge e35159068: origin/build merged; one conflict (protocol import list in http.ts), kept CLI_VIA and the OWNER_* names.
- Tests: packages/server/src/plugins/registry-hooks.test.ts, 6 tests (3 per hook). Hook 1: readOnly Allow, outbound and risk.outbound beat readOnly, unknown tool Ask, owner override wins, google provider unchanged, apps PUT stores only differences. Hook 2: live register, new Bot, seen set, reboot, first-boot and later syncInstalled, `defaultEnabled:true` default for new Bots only, `defaultIds`/`defaultOn` agree, control plugin without the flag enabled for all.
- Proof: with the parent's registry.ts over the tree, hook 1 tests 1 and 3 fail (test 2, other providers, is a regression guard and passes). With the parent's registry.ts and types.ts, hook 2 tests 4, 5 and 6 fail. Tree restored with git checkout HEAD, status clean.
- Baseline before changes (plugins tests and apps.test.ts): 87 tests, 3 pre-existing failures (plugin import-closure test, core-imports ratchet and its self-check); none new.
- Verification after the merge: server typecheck passes. `pnpm test:scoped --no-e2e`: server 245 pass, 7 fail; desktop 15 pass, 0 fail. The 7 failures (browsermcp wiring x2, plugin import-closure (e), slots provider x3, v3 plugins catalog) fail identically with registry.ts and types.ts taken from before INT-1 (a1702117b~1), so none is new; they come from the stack and build, not these hooks. corefold, installed-default-style, alwayson and registry-hooks tests pass.
- Decisions: `autoEnable` stays off the protocol DTO (nothing on the wire). No integration or MCP name added to registry.ts.
- Left out: nothing. No MCP tool sets `readOnly` yet (INT-2), so merge changes no behaviour.
