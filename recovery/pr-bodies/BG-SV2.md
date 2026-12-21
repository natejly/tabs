BG-SV2: server safety tests green, botcomputer digest fix

## Summary

- 17 server safety tests failed on build. Each was treated as a possible security regression until the cause was shown: 15 were stale or over-broad (a later merged decision moved the product on purpose), 2 failed only under the integration runner's environment. No security regression was found.
- One real product bug: `plugins/botcomputer/digest.ts` read `ctx.approvals.pending()` through the plugin's scoped ctx, which is kernel-only and throws `PluginScopeError`. The "While you were away" digest never posted. It now reads `rawCtx(ctx).approvals.pending()` (read-only). This also makes `contract.test.ts` part (e) pass, which fails on build.
- The approval-table golden is regenerated and reviewed per tool: 40 new tools, 6 existing rows with a renamed or corrected fact, no gate outcome of an existing tool changed.
- The contract (e) scan is made precise instead of looser (files judged by their owning plugin, `.gate` only as ctx.gate) with a named, shrink-only allow-list and probes for the kernel-only read sites; contract (d) probes `runOn`.
- Stale expectations follow the merged decisions: the Mac "never" message, the embedded Google OAuth client, the imessage prepare list, the device settings body, `continue_on_machine`, the host_shell card title, no expiry for unattended approvals by default, and others (see the spec table).
- Pins added: a tainted `curl | sh` from a routine payload gets a card without Skip and does not run; a Skip variant pins the 2026-11-26 decision that Skip waives it; a Bot-made outside-reaching watch is paused for approval and never polled.

## What the owner will notice

The "While you were away" digest from a Bot's computer now posts (it silently could not before). Nothing else changes in the product.

## Tests

- The 14 owned test files plus watches.test.ts: 317 pass, 0 fail, under each of three setups (short TMPDIR, long TMPDIR under qa-tmp, BOATHOUSE_FAKE_PROVIDER=1).
- Fix proof: with `digest.ts` reverted to build, contract.test.ts fails 2 of 13 (the (e) scan and the (e) probe); with the fix it passes.
- `pnpm -C packages/server typecheck`: exit 0. `pnpm test:scoped --no-e2e`: 316 pass, 0 fail.

## Review

- audit-1219/qa/reviews/BG-SV2-1.md: pass at bddaba534. BG-SV2-merge.md: the merge round (build moved on and conflicted in contract.test.ts). BG-SV2-2.md: pass at 02e8a8976.
- Review 2 covered the merge of origin/build bbd7b0f67; the branch head is 02e8a8976, the head it covered. Its diff against build is 16 files: the 14 test files, the golden and digest.ts.
- The one conflict (contract.test.ts, test (d)) took build's superset of probe keys, which already includes this package's `runOn` probe; build's `keyRe` is kept once next to the new (e) rewrite.
- **Integration (INT-1226).**
  - Tested merged on build 05f2bb194 with seven other packages; the merged tree is b7e9537ec.
  - No test fails only on the merged tree.
  - Part (e) of contract.test.ts (the import closure) now passes. With BG-SV3, the batch turns 32 of build's 61 server failures green.
  - It lands as a merge commit pinned to 02e8a8976.

## Notes

- Under Skip permissions a tainted `curl | sh` runs without a card: the 2026-11-26 decision, now pinned by a test.
- `ws_pr_open` has no approval card; it relies on the Bot computer's autonomy levels and approval queue.
- Review minors left open: the (e) scan is line-based and the loop.ts probe is a source-text regex; the new pin tests pass on the unchanged product by design.
- INT-2 also edits contract.test.ts; whichever lands second resolves that conflict.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
