# P99 ACP engine and registry (OpenCode, and the long tail): full pass

Branch feat/parity-p99 (worktree wt-par-p99). The first builder was stopped with the plugin restored but not wired; this pass finished it.

## Rows built
- providers-01 (the P99 part): `acp` engine id in CODE_ENGINES (label "Other agent"), plugin `plugins/acp-engine` restored from `faadcdfcc^` (rpc, registry with fixture, perm, query, agents with presets gemini/opencode/grok/kiro, fakeacp.mjs) and registered in builtin.ts; desktop "Other agents" settings card (Settings > Models > Coding agents) with Browse agents (ACP Registry, install by exact-version command the owner runs); `settings-registry` row models.acp-agents; OpenCode runs through this engine (preset `opencode acp`, intent word "opencode").
- Wiring fixes found by the restored 95-test suite: Chan and killGroup now come from codex-cli (the OpenCode plugin is gone); `toAcpPrompt` restored in attachmap.ts; browser host handed to `acp` sessions (browsermcp.ts); `mcp__acp__*` tools never remembered (prompts.ts); an other-agent session's model is the agent id (ownerstart.ts); intent words gemini, kiro, opencode, other agent (intent.ts; grok and cursor stay the native engines); desktop `enforcesAsk` false for acp and the ACP plan card (model.ts).
- cutengines.test.ts, stalepluginids.test.ts, agents/index.ts: `acp-engine` is no longer a stripped stale id (on purpose: DECISIONS answer 2 overrides the cut).

## Left out
- None for P99. Per-vendor profiles (Antigravity, Pi, Kiro, Muse, fx) belong to P100.

## Settings
- models.acp-agents ("Other agents"): list of agents in the plugin's own owner-only collection; default empty, so the engine admits nothing until the owner adds one. Labelled unverified (no real agent turn run).

## QA later
- Settings > Models > Other agents: add the OpenCode preset, Browse agents, New tab engine list shows "Other agent" only when an agent is installed; real `opencode acp` turn (Ask first prompts per tool, enforcesAsk false card); session with Boathouse browser.
- Tests: acp.test.ts 95/95, registry.test.ts pass against the fake agent; contract/coreimports/profiles/intent.test failures are the origin/build baseline.
