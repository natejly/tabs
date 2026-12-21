# INT-1 review 1 (feat/int-1-registry-hooks, e35159068)
Verdict: pass.

## Claims checked
- Hook 1 (a1702117b): `defaultPolicy` gives no connection Allow, outbound Ask, mcp Allow only when `readOnly`, other providers Allow. Read the diff; probe `readOnly:false` on mcp gives Ask, google write tool gives Allow. Closed.
- Hook 2 (20f347975): `autoEnable?: false` on the server manifest only (types.ts, not the DTO). `register()` and `syncInstalled()` add to the seen set and skip `enableForAll`. `defaultOn` and `defaultIds` both use `autoInstalled`, so they agree. Probe with a `pkg:` id plus `autoEnable:false`: on no Bot. Unregister and re-register of a control plugin still enables it. Closed.
- Two hooks, two commits, each with a message naming it. Closed.
- No integration or MCP-service name added to registry.ts (the diff only adds the generic `readOnly` and `autoEnable` checks; the existing `provider === 'mcp'` test stays). Closed.
- No behaviour change for plugins that set neither field: the logic is identical for them. The branch diff against origin/build also shows a `defaultOn` pkg: change, an `offTest` alwaysOn change and `addFactory` removal. These come from the stacked qf-e2 branch, not INT-1 commits (checked with `git log --no-merges fix/qa-qf-e2..HEAD`, which lists only the two INT-1 commits).
- Callers of `policy()` and `defaultPolicy()` read: loop.ts:1932, toolpipeline.ts, apps.ts:99 (stores only differences), mcp/approutes.ts:50, packages/hooks.ts:32. All keep working; readOnly MCP tools now run without a card from an app view or a package hook. That is the intended effect, and no MCP tool sets `readOnly` until INT-2, so nothing changes on merge.

## Base
- origin/build: 0 commits ahead of the branch. `git merge-tree` is clean.
- fix/qa-qf-e2 has moved 2 commits (merges of origin/build only). `git merge-tree --write-tree fix/qa-qf-e2 HEAD` is clean, so this is not blocking.

## Blocking items
None.

## Minor
- Merge fix/qa-qf-e2 again (2 merge commits behind) before the PR, as the spec says.
- The no-fix proof ran against the parent of hook 1 for both files at once. Hook 1 tests 1 and 3 and hook 2 tests 4, 5, 6 fail without the fix, test 2 passes as a regression guard. I did not run hook 2 on its own against 20f347975~1. Hook 2's tests do not depend on hook 1, so this is low risk.
- The 7 scoped failures (below) were not re-run on the parent registry.ts by me. They are all in browsermcp wiring, plugin import closure, slots provider and v3 catalog tests. The v3 diff is `code-mcp`, `cursor-cli`, `grok-cli` and `acp-engine` appearing in the list, which INT-1 cannot cause. The fixer's note says they fail identically on a1702117b~1. Accepted as pre-existing and not new.

## Commands and results
- `pnpm --filter @boathouse/server typecheck` through heavy.sh: exit 0.
- `tsx --test` on registry-hooks, corefold, alwayson, installed-default and my probe (`zz-probe-int1.test.ts`): 20 tests, 20 pass, 0 fail.
- Parent registry.ts and types.ts checked out over the tree (a1702117b~1), `registry-hooks.test.ts`: 6 tests, 1 pass, 5 fail (tests 1, 3, 4, 5, 6). Restored with `git checkout HEAD`; `git status` clean.
- `pnpm test:scoped --no-e2e` through heavy.sh: server 252 tests, 245 pass, 7 fail (the 7 above); desktop 15 pass, 0 fail.
- Probe file deleted. Worktree clean, nothing committed or pushed.
