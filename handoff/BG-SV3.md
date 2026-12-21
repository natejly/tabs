# BG-SV3 handoff (round 2, fix/bg-server-plugins, head bbcdf9398; merge commit 40797c19c)

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/bg-sv3. Spec qa/fix-BG-SV3.md (Round 1 and Round 2). Review qa/reviews/BG-SV3-1.md. PR body prs/BG-SV3.md.

## State
- Round 1 (9ed828b47): stale tests updated, core's plugin knowledge moved behind hooks (hookroute.ts via publicRoutes, setCliChatStatus, sandbox/bindirs.ts, protocol predicates), cli-chat scanner exemption, guide docs.
- Round 2: merged origin/build (59 commits ahead). Conflicts: http.ts import line (union), migrate.test.ts and oneguide.test.ts (build had fixed the same tests, took build), devicepanel/index.ts (build's collections + short description), snapshot.golden.json (build's; UPDATE_GOLDEN=1 on merged tree gives zero diff vs build, so the package owns no golden hunk).
- Cosmetic: slots.test.ts comment, hookroute.ts doc comment placement.

## Verified on the merged tree (logs under the session scratchpad sv3r2/ and /private/tmp/claude-501/s/sv3r2-*.log)
- 19 owned files, tsx --test --test-timeout=120000: 217 pass, 0 fail (owned.log).
- tsc --noEmit server and protocol: 0.
- pnpm test:scoped --no-e2e: 256 pass, 0 fail.
- Full server suite (pnpm test): 6694 tests, 6636 pass, 18 fail; 15 of 17 failing names are in baseline i21-m-server.names (none owned by BG-SV3). The other two (importscan "scan ...", readopt "the daemon refuses the attach") are re-run alone, see spec/PR.

## Pitfalls
- A TMPDIR containing "r1" or "scratch" breaks importscan, readopt, outside, codex steer tests: use a neutral TMPDIR for full suites.
- The tool guard blocks commands naming over 24 test files (globs included): use `pnpm test` in packages/server for the full suite.
- heavy.sh can wait 10+ minutes (pressure level 2); run long jobs in background.
- Fail-without-fix proofs from round 1 (6 fail on parent sources) were not re-run: the merge changed no fixed source file other than the http.ts import line.
