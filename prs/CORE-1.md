# CORE-1: core stops naming plugins; the coreimports ratchet goes green

## What changed and why
Findings CORE-1-01, CORE-1-02, CORE-1-03 (INT-1226, coreimports test red on build).

1. **Hook 1 (c9702da3a).** New manifest field `inbox.approvalSummaryMax`. inbox.ts keeps 300 characters on one line for every card; an approval card of a built-in plugin that declares the field keeps up to that many characters (clamped 300..5000) with line breaks. Third-party and MCP plugins cannot raise it (`Plugins.isBuiltin`). botcomputer declares 5000, so its cards are unchanged.
2. **Hook 2 (69ec29dd9).** `setProviderCompleter` registry in providers/cliclient.ts. router.ts no longer imports plugins/local; it builds one completer per provider id from the registry. builtin.ts wires local. The router's `'local'` comparison at the chat pick stays (allowlist unchanged); the two new ones are gone. Removed the stale `claude.ts` `'activity'` allowlist line (allowlist only shrinks).

## Tests
- inbox.test.ts: third-party cannot raise, non-approval gets 300, built-in approval keeps lines up to 5000, clamping.
- botcomputer.test.ts: a long multi-line approval card keeps its lines past 300.
- providers/complete.test.ts: nothing registered means local cannot complete.
- coreimports.test.ts passes; on the parent inbox.ts and router.ts it fails with the three INT-1226 entries.

## Behaviour the owner will notice
None.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
