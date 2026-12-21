# CORE-1 handoff (round 1, fix/core-1-plugin-hooks, 69ec29dd9 plus a pushed handoff-free tree)

Based on origin/build 64e5c75a4 (no newer build commits at round start). Paths under packages/server/src/. Spec: P/audit-1219/qa/fix-CORE-1.md ("Round 1"). PR body: P/audit-1219/prs/CORE-1.md.

## Changes
- c9702da3a: inbox.ts `summaryMax` + SUMMARY_DEFAULT/CEILING; plugins/types.ts `inbox.approvalSummaryMax`; plugins/registry.ts `isBuiltin`; botcomputer/index.ts declares 5000. Tests in inbox.test.ts, botcomputer.test.ts.
- 69ec29dd9: providers/cliclient.ts completer registry; providers/router.ts uses it (no plugins/local import); plugins/builtin.ts wires local at module level; providers/complete.test.ts registers it; coreimports.test.ts drops stale `claude.ts` 'activity' line.

## Verified
- Targeted tests (inbox, botcomputer): 36 pass (/private/tmp/claude-501/core1-t1.log). coreimports, complete, router, providers, inbox, discover: pass after the allowlist line removal.
- Failure proof on parent files: coreimports fails with the 3 INT-1226 entries.
- tsc: clean. test:scoped --no-e2e: 59 pass (/private/tmp/claude-501/core1-scoped.log).
- Full server suite (log /private/tmp/claude-501/core1-full.log): 6865 pass, 4 fail. promptbudget x2 are on build's list (i25-m-server.names). bridge.reconcile "daemon restart" passes alone (load flake). remote.integration "linked computer" times out on HEAD and also with my 7 source files at parent 64e5c75a4 (/private/tmp/claude-501/core1-re-parent2.log): environmental here, not caused by CORE-1 (INT-1226 saw it pass on a quieter machine).

## Pitfalls
- The tool guard blocks `git checkout` unless the command is a single `git -C <literal path>` call; do not chain with cd or `&&`.
- heavy.sh waits long under memory pressure.
- Plugins whose tests build a router and expect local completion must call setProviderCompleter('local', createLocalComplete); production is wired by builtin.ts.
