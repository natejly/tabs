# r2 mcp-packages reverified at c097eee6 (read-only code check, nothing run)
Paths under packages/server/src/plugins/.
- 01 confirmed high: mcp/sandbox.ts:37-50 profile is (allow default) with no signal deny and DENIED_MACH (line 23) lacks launchservicesd/lsd/cfprefsd. Not re-measured with sandbox-exec.
- 02 confirmed medium: mcp/servers.ts:350 `homepage: rec.url` (full URL); apps.ts:25 copies it, GET /api/apps (apps.ts:68) has no denyNonOwner.
- 03 confirmed medium: claude-code/outside.ts:231 counts live from stored records; create() awaited at :265; no starting counter (only `asking`).
- 04 confirmed low: mcp/servers.ts:272 closeSession deletes calls; :261/:344 call it on failures.
- 05 confirmed low: servers.ts:291-301 toolNames overwrites the map entry; listTools (:150-172) does not dedupe.
- 06 confirmed low: packages/store.ts:78-85 intact() re-hashes with no cache.
- 07 confirmed low: mcp/stdio.ts:194,220 ReadBuffer append, no cap.
- 08 confirmed low: mcp/index.ts:140 checks only r.source off, not mcp:<id>; servers.ts:213 retry hook calls session() with no isOff check.
- 09 confirmed low: servers.ts:422-431 acceptChanges compares to rec.pending.hash only; connect accept path does not echo the reviewed hash.
- 10 confirmed low (may be intended): packages/hooks.ts:25-31 skip list has no Ask-policy check.
- 11 confirmed low: claude-code/browsermcp.ts:263-275 live tab count taken in prepare, before the approval wait.
- 12 confirmed low: packages/claudeplugin.ts:49 any headers become auth 'bearer'.
