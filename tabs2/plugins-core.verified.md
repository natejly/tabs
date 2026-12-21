# plugins-core verified (2026-12-19, origin/build fcaede318)
Verified by code reading and caller tracing only; no experiments run (no test file executed).

- 01 confirmed, severity medium -> low. Key lists differ from http.ts:37/439 as stated. Only built-in code runs scoped (packages are MCP-only), so it is hardening, not an exploit.
- 02 confirmed. jobs.ts never calls isOff; gmailJob/watched() do not either; needsOf() skip in triggers.ts:214 is a `continue`, not "dropped", so the cursor advances. mcp/index.ts:105 skips only `r.source && isOff(r.source)`; standalone mcp:foo off still connects at boot.
- 03 confirmed. runHooks never reads ctx.plugins.policy; default for provider 'mcp' is 'ask'; sendLike needs write + send-ish words (delete_all passes).
- 04 confirmed. loop.ts:1905 and claude-code/browsermcp.ts:215 swallow a throw and keep the unscrubbed text.
- 05 confirmed. providers() filters off plugins, resolve() returns 'not installed'.
- 06 confirmed but intentional: registry.ts:68 comment says defaultIds() lists packages on purpose; a fresh package is off globally. Real gap is badge wording. severity nit.
- 07 confirmed. Route refuses only core, packages, partOfCore; lockedOn = partOfCore only; offTest exempts only partOfCore.
- 08 confirmed. pluginHost.setEnabled has no try/catch around hooks.
- 09 confirmed (claudeplugin.ts exists; scope.ts enforces 'gate'; runOn missing from doc safety lists).
- 10 confirmed (no widgets/<plugin> dirs; partOfCore has 9 ids incl. code, doc lists 8).
- 11 confirmed with nuance: no production caller, but v3.test.ts and corefold.test.ts call addFactory; get() caches via map.set without register/checkSafety.
- 12 partly refuted: mods() fallback has 12 vs 20 index.ts modules (confirmed), but only google has rows.tsx so the rows.ts fallback is correct.

## Added
- plugins-core-V1 (low, security): scope.ts guard wraps only settings.put and agents.update. A scoped plugin can call ctx.settings.setHalted(false) (lifts kill switch, http.ts:319 is owner-gated), ctx.agents.setMode(id,surface,mode) and ctx.agents.grantTool(id,tool), which write approvalModes/allowTools via the bound raw target. Fix: guard these or allowlist plugin-callable methods.
