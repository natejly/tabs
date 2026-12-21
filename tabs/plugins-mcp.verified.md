# Plugins, MCP, skills, hooks: verified list

Checkout: /Users/natejly/Desktop/personal-agent/wt-graph (origin/build fcaede318). Read-only. The finder produced no findings and no report, so Part 1 has nothing to judge. Part 2 below is the verifier's own audit (hooks.ts, plugins/mcp/*, plugins/packages/*, skills.ts, slots.ts, apps.ts, scope.ts, registry.ts).

## Confirmed / uncertain findings

### plugins-mcp-V1 (medium, reliability, confirmed)
packages/server/src/plugins/mcp/servers.ts:196. `s.catch(() => { l.sessions.delete(id) })` deletes the map entry by id with no identity check. `hooks.gone` a few lines up does check `l.sessions.get(id) === s`.
Scenario: session A is connecting (up to 10 s). The owner presses Restart, or `acceptChanges` / `closeSession` runs. `closeSession` deletes the entry, then awaits A. Meanwhile a Bot call creates session B. A then rejects, and its catch handler (registered first) deletes B's entry. B stays connected (for stdio, a live process) but is unreachable from the map. The next call builds C, so there are two processes under one scratch dir and one `sup` state. `closeAll` and `forget` never close B.
Fix: `s.catch(() => { if (l.sessions.get(id) === s) l.sessions.delete(id) })`.
Repro: servers/stdio test. A stdio fixture whose first start hangs or fails after 200 ms. Call `session()` (A), call `closeSession()` then `session()` (B) before A rejects. After A rejects, assert `liveIds(ctx)` still contains the id. It fails today.

### plugins-mcp-V2 (low, security/reliability, confirmed)
packages/server/src/hooks.ts:51-60. The per-IP limiter and the audit `ip` use the raw socket address. auth.ts already has `clientKey()` for this: behind `tailscale serve` or funnel every request arrives from 127.0.0.1 with `x-forwarded-for`.
Scenario: with webhooks on and exposed through the proxy, all clients share one per-IP bucket. Anyone who sends 30 bogus POSTs a minute to `/hooks/x` gets every real webhook a 429 (limits run before the secret check). Every audit row says 127.0.0.0/24, so the source cannot be traced.
Fix: use `clientKey(c)` as the limiter key, and log its /24 as `ip`.
Repro: hooks route test. Send 31 POSTs with distinct `x-forwarded-for` from the loopback socket, then one valid request. The valid one should be 202 and is 429 today. Also assert that the audit `ip` reflects the forwarded address.

### plugins-mcp-V3 (low, perf/reliability, confirmed)
packages/server/src/hooks.ts:53-56. `no()` writes a `webhook_rejected` audit row for every rejected request. That includes `disabled` (webhooks off) and `rate_limited`, so the limiter does not bound it. The audit table is never pruned: grep finds no DELETE or retention for it, only the read in audit.ts:48-54.
Scenario: any unauthenticated client that can reach the port can grow the audit DB without bound, even when webhooks are off.
Fix: log one aggregated row per reason per minute, or skip logging `disabled` and `rate_limited` past a counter. Add audit retention.
Repro: unit test. Send 1000 POSTs with webhooks disabled and assert the audit row count stays at or below a small cap. It is 1000 today.

### plugins-mcp-V4 (low, security, confirmed gap, narrow impact)
packages/server/src/plugins/packages/validate.ts:166 (`mcpUrlProblem`) is the only host check for package-declared MCP servers. It is textual. `connectFirst` and `session` (mcp/servers.ts) then connect with no DNS or `isBlockedIp` check. grep finds no `isBlockedIp` or redirect handling under plugins/mcp. Only plugins/packages/net.ts has that, and only for downloads.
Scenario: a package declares `https://127.0.0.1.nip.io/mcp` or `https://localtest.me/mcp`. It passes validation and is shown to the owner as a plain URL. On Connect the server POSTs, and sends the bearer token, to loopback. A public https server can also 307 the POST to an internal address, because the SDK transport uses the default fetch redirect. The result is blind. Connect errors, which include the response body, are returned to the owner UI, not the Bot.
Fix: resolve and `isBlockedIp` check before `connectClient` for package servers, and set `redirect: 'manual'`.
Repro: validate.test or mcp.test. `deps`-style resolver stub that returns 127.0.0.1 for the package host. Assert connect is refused. It connects today.

### plugins-mcp-V5 (low, uncertain)
packages/server/src/plugins/scope.ts:11-12 and 77-78. The scope guard only wraps `settings.put` and `agents.update`. `AGENT_SAFETY` also lists approvalModes, agentBox, runOn. These can be written without a PluginScopeError by `agents.setMode`, `agents.grantTool` (an always-allow grant), `agents.create` and `agents.resetModes`. botthreads/threads.ts:152 already calls `resetModes`. Only first-party plugin code can reach it, so no live exploit is traced.
Experiment: in scopewire.test.ts, scope a manifest with no capabilities and call `ctx.agents.grantTool(id, 'x')`. Expect a PluginScopeError. It is silent today.

## Refuted or not defects

- Hooks running while the package is off: `activeFor(agent)` drives `runEvent`, and the package switch is `pkg:<id>`, so the off state is respected. Not a bug.
- Mixed-principal MCP connect: the comment at mcp/index.ts says "open to every principal", but apps.ts:106 applies `denyNonOwner`. The route is owner-only. The comment is stale; the code is safe.
- Skill `allowed-tools` frontmatter: parsed and stored but never used to grant tools (grep). Not a hole.
- Zip handling (validate.ts): inflate is capped by `maxOutputLength`, CRC and size are checked, paths, symlinks and exec bits are refused, and duplicate names are compared case-folded. An NFC/NFD pair on APFS fails closed at install (hash mismatch, 409). No defect.
- Signing (signing.ts): the key is pinned in source, the algorithm comes from the key rather than the file, the message is domain-separated, and the hash covers path and length. No defect. A signed older version can be re-staged, but the owner sees the version diff, so it is low and left out.

## Spot-check of the finder's "sound" claims

1. /Users/natejly/.claude/CLAUDE.md has "# Delegation" at line 6, the never-work-yourself rule at line 7, and the subagent exception at line 9. True.
2. /Users/natejly/Desktop/personal-agent/wt-graph/CLAUDE.md has no "delegat" text (grep empty). True. The audit report file did not exist before this run.

## Not covered

Renderer settings pages for plugins, MCP and skills; docs/PLUGINS.md accuracy beyond the hook and scope lines; scripts/sign-plugin.ts; versioned.ts, pluginhealth.ts, builtin.ts and the recommended/ folder; the individual built-in plugin manifests; the real macOS sandbox profile behaviour (sandbox-exec was not run); live MCP SDK redirect behaviour (read only).
