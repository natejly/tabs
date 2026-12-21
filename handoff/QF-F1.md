# QF-F1 handoff (round 5, fix/qa-qf-f1, head: see git log; merge commit of origin/build)

Spec: audit-1219/qa/fix-QF-F1.md (rounds 1-5). PR draft: audit-1219/prs/QF-F1.md. Worktree: wt.noindex/qf-qf-f1.

## Round 5 (merge with origin/build)
- One conflict, packages/server/src/http.ts E22 settings PUT check. Resolved to build's `OWNER_SETTINGS_KEYS.some(...)`.
- packages/protocol/src/ownerKeys.ts: added `autoUpdateProviders`, `providerUpdateChecks` to OWNER_SETTINGS_KEYS (device and plugin both refused).
- plugins/scopeowner.test.ts: new assertion for the two keys. plugins/contract.test.ts (d): probe list has the two keys (the test compares it with SETTINGS_SAFETY).
- PR draft line for sec-5-08 now names OWNER_SETTINGS_KEYS.

## Verified (logs in wt.noindex/qa-tmp/f1r5/)
- Typecheck protocol, server, desktop: all exit 0 (tc-*.log).
- qff1.test.ts + scopeowner.test.ts + scope.test.ts: 17 pass, 0 fail (t1.log). qff1 sec-5-08 test covers device 403 / owner 200.
- `pnpm test:scoped --no-e2e` (scoped.log): contract (d) failed first (missing keys in probe), fixed. Remaining failures are in files this branch does not touch and are not from this change: browsermcp.test.ts (continue_on_machine tool), v3.test.ts (plugin list: code-mcp, cursor-cli...), contract (e) (mac/tools.ts, routines/triggers.ts read .approvals), desktop design-token/ratchet tests. t2.log re-run: 99 pass, 4 fail, exactly those. bridge.reconcile passes alone (load flake in the scoped run, as in round 4).
- Not re-run on a clean build checkout; the diff vs origin/build touches none of the failing subjects.

## Leftover failures check (69fe66b41)
- See audit-1219/qa/reviews/QF-F1-leftover.md. Verdict: none from QF-F1. browsermcp (2), v3 (1) and contract (e) fail identically on build 2b054bbe1 (i24-b-server.log); bridge.reconcile passes 3/3 alone.

## Pitfalls
- In zsh do not put `env VAR=.. sh heavy.sh` in a variable; export HEAVY_SLOTS and call `sh heavy.sh <cmd>`.
- Server typecheck takes ~10 min under load.
