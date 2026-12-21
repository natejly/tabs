CORE-1: core stops naming plugins; coreimports goes green

## Summary

- Core code no longer names the botcomputer and local plugins. A generic inbox hook and a completer registry replace the two hard-coded checks (findings CORE-1-01, CORE-1-02, CORE-1-03 from INT-1226).
- **Inbox hook (c9702da3a).** New manifest field `inbox.approvalSummaryMax`. `inbox.ts` keeps 300 characters on one line for every card. An approval card of a built-in plugin that declares the field may keep a longer summary, with line breaks, clamped to 300..5000 characters. Third-party and MCP plugins cannot raise it (`Plugins.isBuiltin`, checked by object identity, so a manifest registered at runtime under the id `botcomputer` gets nothing). The botcomputer plugin declares 5000, so its cards stay as they are.
- **Completer registry (69ec29dd9).** New `setProviderCompleter` registry in `providers/cliclient.ts`. `router.ts` no longer imports `plugins/local`; it builds one completer per provider id from the registry, and `plugins/builtin.ts` registers local at module load.
- **No behaviour change.** Botcomputer cards keep 5000 characters and local completion works as before.
- The `coreimports` test goes green. This is what PR #1767 (QF-A) and PR #1814 (BG-SV3) promised: both PR bodies name CORE-1 as the follow-up. From now on any INT run catches a new violation.
- The stale `claude.ts` `'activity'` allowlist line is removed (the allowlist only shrinks); no entry is added.

## Tests

- `inbox.test.ts`: a third party cannot raise the limit, a non-approval card gets 300, a built-in approval keeps lines up to 5000, and the value is clamped.
- `botcomputer.test.ts`: a long multi-line approval card keeps its lines past 300.
- `providers/complete.test.ts`: with nothing registered, local cannot complete.
- `coreimports.test.ts` passes; on the parent's `inbox.ts` and `router.ts` it fails with the three INT-1226 entries.
- Review 1: `tsc --noEmit` has 0 errors. Targeted tests (coreimports, complete, router, inbox, botcomputer, local/discover): 58 pass, 0 fail, 1 skipped. `pnpm test:scoped --no-e2e`: 59 pass, 0 fail, 1 skipped.
- Full server suite (review 1): 6864 pass, 5 fail. Two are `promptbudget`, which is on build's known list. `remote.integration` "linked computer" and "stays isolated there" fail on the parent files too and are environmental. Two more (`readopt` "daemon refuses the attach" and codex "plain Enter steer") are load flakes that pass alone.

## Review

- `audit-1219/qa/reviews/CORE-1-1.md`, round 1: pass, no blocking items. The review ran a spoof probe (a runtime manifest named `botcomputer` stays at 300 characters on one line) and found no behaviour change.
- The passing verdict covers 69ec29dd9. The branch head `origin/fix/core-1-plugin-hooks` is 69ec29dd9, so it equals the reviewed head.

## Notes

- The one remaining `'local'` comparison at `router.ts` line 29 (the chat pick) stays allowlisted. Removing it needs a second registry.
- Follow-up for TAB-3 (review 1, minor): the router memoises a missing completer, so a completer registered after the router is built is not seen. This is harmless now because registration happens at module load, but a plugin-registered completer would need the memo dropped.
- Plugin tests that build a router and expect local completion must call `setProviderCompleter('local', createLocalComplete)`; production is wired by `builtin.ts`.
- The main session tests this head merged on build and lands it as a merge commit pinned to the reviewed head.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
