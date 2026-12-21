# QF-D1 review 4 (fix/qa-qf-d1, bf6caabfa)
Verdict: pass.

Closed items
- Base: 0 commits behind origin/build (f1961cda9); git merge-tree --write-tree origin/build HEAD is clean.
- Hand-resolved merge 8441849b6 (git show --remerge-diff), all three files keep both sides:
  - code-mcp/index.ts: import has ownRefs (branch) and warmCodeMcpRefs (build). check() keeps `await warmEnv(); await warmCodeMcpRefs(ctx)` and expands the URL through ownRefs(ctx, r, lookupEnv()).
  - code-mcp/model.ts wireOf: `ex` uses ownRefs (branch). build's `unread` set, secret-ref dereference through `refs` and `parseSecretRef` are kept, and rememberSecret(x) is kept. parseSecretRef is imported and `refs` is declared (model.ts:7, 179).
  - mcp/servers.ts: connectClient keeps the branch's strict wrapper on a function auth and build's headerOf(auth) for bearer/header. peek keeps the `strict` parameter and build's `endClient(c)`. connectFirst keeps `pkgGuard(rec)` and the strict flag (`!!rec.source`) plus build's headerAuth(rec, derefSecret(...)).
  - QF-D2 #1778 is intact: acceptChanges(ctx, id, reviewed) still refuses unless reviewed === rec.pending.hash (servers.ts:512), and the route passes input.hash. connectFirst still compares the approved hash. C10 #1783 changes (endClient, headerOf, warmCodeMcpRefs, refs) are intact.
- bf6caabfa (mcppkgguard.test.ts) is the right expectation and not a weakening. acceptChanges checks the reviewed hash before it reaches peekRec/pkgGuard. Without 'h1' the first test would fail on the hash error, not /private or local/. The test seeds pending.hash 'h1' and passes 'h1', so it still reaches the host check and still asserts the private-address rejection and that no request left (hits empty). The redirect test's `assert.rejects` had no pattern, so without the hash it would pass vacuously on the hash error. It now passes 'h1' and checks the hit log, so it is stronger.
- Earlier items (sec-3-01 to 3-11) unchanged since review 3 apart from the merge. The PR's own suites pass (below). Scope: 23 files, all within the spec's areas. Merge conflict resolution added nothing outside it.

Blocking: none.

Minor
- Full server suite shows 58 failures in my run. None are in this PR's code. I re-ran the suspect ones: src/mcp.test.ts passes in isolation (a "Connecting timed out after 1 s" under load). The other four MCP-adjacent failures (browsermcp.test.ts x2, toolrefs.test.ts, oneguide.test.ts) fail identically on a clean origin/build checkout (f1961cda9). The rest are Cursor not installed, EPIPE/timeouts under load, and the ratchet/prompt-budget/route-class tests, the same families as audit-1219/baseline/test-server.log (44 failures at an older base). The owner or main session should treat the build suite as red independent of this PR.

Commands run
- git fetch origin; git merge-tree --write-tree --name-only origin/build HEAD: clean.
- git show --remerge-diff 8441849b6; git show bf6caabfa; git diff origin/build...HEAD --stat.
- pnpm -C packages/server typecheck (heavy.sh): exit 0.
- pnpm -C packages/server test (heavy.sh): 6550 tests, 6448 pass, 58 fail, 40 skipped. Failures are not in this PR's files; see Minor.
- Targeted run (mcp.test, browsermcp, toolrefs, oneguide, mcppkgguard, mcp-apps, elicit, viewsec, code-mcp): 104 tests, 100 pass, 4 fail. The 4 are the same ones that fail on origin/build.
- Baseline run on a temporary detached origin/build worktree (removed afterwards): browsermcp, toolrefs, oneguide give the same 4 failures.
- No probe files added; git status clean.
