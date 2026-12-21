# QF-F1 leftover failures check (fix/qa-qf-f1, 69fe66b41)
Verdict: none from QF-F1.

Worktree P/wt.noindex/qf-qf-f1: HEAD 69fe66b41, `git status` clean before and after. No tracked file was changed (no restore test was needed).

Method: each file alone, 3 runs, `HEAVY_SLOTS=3 sh heavy.sh npx tsx --test --test-timeout=120000 <file>` from packages/server. Own PORT (48501-48503), TMPDIR, BOATHOUSE_DATA_ROOT, user-data dir under P/wt.noindex/qa-tmp/f1-left. Runner: qa-tmp/f1-left/run.sh. Logs: qa-tmp/f1-left/a-<file>-<n>.log, summary.txt.

Correction to the brief's known facts: i24-b-server.log (build 2b054bbe1, tree int-base-1224) DOES contain the browsermcp.test.ts failures (log lines 46269 and 46347). Totals there: 6590 pass, 62 fail.

## browsermcp.test.ts
- Runs: 41 pass / 2 fail, in all 3 runs.
- Failing: "wiring: SDK gets only the boathouse server next to strictMcpConfig ..." and "a session whose Bot has the browser tool off gets the host with the orchestration tools only ...". Both: actual tool list has an extra `continue_on_machine`.
- Build: the same 2 tests fail in i24-b-server.log (not ok 2091, 2092) and in i24-m-server.log (2128, 2129), same diff.
- Verdict: pre-existing (the test's expected tool list lacks `continue_on_machine`, which build added). `git diff --name-only 2b054bbe1...69fe66b41` touches no browsermcp file.

## v3.test.ts
- Runs: 40 pass / 1 fail, in all 3 runs. Failing: "plugins: built-ins are plugins, catalog states, defaults, migration, PATCH validation, not-connected index" (extra ids code-mcp, cursor-cli, grok-cli, acp-engine).
- Build: same test fails (not ok 6539 in i24-b-server.log; 6619 in the merged log), same extra ids. INT-1223 also lists it.
- Verdict: pre-existing.

## contract.test.ts
- Runs: 11 pass / 1 fail, in all 3 runs. Failing: "(e) the import closure of each plugin only touches approvals, gate, bridge and vault it is allowed to".
- Build: same test fails (not ok 4361 in i24-b-server.log; 4400 in the merged log). The set of reported violations is identical: 605 unique +/- lines, line numbers stripped, `diff` of the build block vs the QF-F1 run is empty (qa-tmp/f1-left/b.txt, q.txt). Violations are in browsermcp.ts, delegate.ts, outside.ts, digest.ts and others, none from QF-F1 files. QF-F1 changes contract.test.ts only in (d) (adds the two owner keys to the probe), not (e).
- Verdict: pre-existing.

## bridge.reconcile.test.ts
- Runs: 7 pass / 0 fail, in all 3 runs. The earlier failure was a load flake in the scoped run.
- Verdict: passes (flaky only under load).

## Result
No file fails on QF-F1 that passes on build, so the extra 3 runs and the restore-one-file proof were not needed. No fix needed.
