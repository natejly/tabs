INT-1: two generic plugin registry hooks (readOnly MCP, autoEnable)

## Summary
- **Hook 1 (INT-1-1):** `defaultPolicy` now gives an MCP plugin's tool Allow when the tool is marked `readOnly`, and Ask otherwise. Outbound tools still default to Ask, and other providers are unchanged. Owner overrides still win, and the Apps PUT still stores only differences from the default.
- **Hook 2 (INT-1-2):** a new manifest flag `autoEnable?: false` (server manifest only, not the DTO). `register()` and `syncInstalled()` skip `enableForAll` for such an app, though its id still enters the seen set. `defaultOn` and `defaultIds` use the same test, so new Bots do not get it either unless `defaultEnabled: true`.
- INT-1-3 (the audit claim that a new server is off for every Bot) is refuted: the registry already enabled it for all Bots, and the new flag is what changes that.
- No integration or MCP service name is added to `registry.ts`. The two hooks are one commit each.
- No behaviour change for a plugin that sets neither field (none does today).

## Tests
- New `packages/server/src/plugins/registry-hooks.test.ts` (6 tests). With the parent's `registry.ts` and `types.ts`: 1 pass, 5 fail (hook 1 tests 1 and 3, hook 2 tests 4, 5, 6); test 2 is a regression guard.
- Review run: `tsx --test` on registry-hooks, corefold, alwayson, installed-default and a probe: 20 of 20 pass.
- `pnpm --filter @boathouse/server typecheck`: exit 0.
- `pnpm test:scoped --no-e2e`: server 252 tests, 245 pass, 7 fail; desktop 15 pass, 0 fail. The 7 failures are browsermcp wiring, plugin import closure, slots provider and v3 catalog tests that fail identically before this package (the v3 diff is `code-mcp`, `cursor-cli`, `grok-cli`, `acp-engine`).

## Review
- `audit-1219/qa/reviews/INT-1-1.md`: one round. Verdict: pass, no blocking items, covering e35159068cae6533a626a276594bbcfa9fe729b1.
- The branch head is e35159068, which equals the head the passing review covered.

## Notes
- **Stacked on QF-E2.** The branch also carries three QF-E2 commits (`d20337f89`, `768317a73`, `f80729d6e`), which are not INT-1 work. Only `a1702117b` and `20f347975` are. Merge the QF-E2 PR first, or expect those commits to drop out of this PR's diff when it merges. QF-E2 has since taken a merge of `build` (`2f09cf38d`), so merge `fix/qa-qf-e2` or `build` into this branch before the PR, as the review asks (it checked this as a clean merge).
- No owner-visible change on merge: no MCP tool sets `readOnly` yet, and the first producer is INT-2.
- Minor, left open: the no-fix proof ran on both hooks' files at once, not hook 2 alone (the tests do not depend on each other). The reviewer did not re-run the 7 scoped failures on the parent `registry.ts`; the fixer reports they fail identically there.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
