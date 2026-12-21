# BC-4 handoff (round 3, feat/bc-4-a11y, head fc44ca902; round 2 was 4900469cf, round 1 ec9ad5c4b, parent fc115b7fe = origin/feat/bc-3-input-windows)

## Round 3 (review BC-4-2)
- P/password.ts: `withCap` raises a non-leaf node's verdict to at least send when truncated (click, focus); password guard returns unknown for a non-password node when truncated. Test a11y-tool.test.ts "BC4-6".
- Proof: git -C wt checkout 4900469cf -- password.ts: BC4-6 fails (scratchpad bc4r3b-proof.log); restored. a11y + a11y-tool 35 pass (bc4r3b-t.log); typecheck clean (bc4r3b-tc.log); scoped 143 pass, 3 slots fail as on build (bc4r3b-scoped.log).
- Pitfall: a panel named Sign in is login already; Enter on a plain entry is send by kindOf, so assert against the non-truncated result, not undefined.
- Not verified: box-a11y, image (owner QA, in PR body). Rounds 1-2 notes below still true.

## State
- Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/bc-4. Spec Round 1 and Round 2: audit-1219/qa/fix-BC-4.md. PR body: audit-1219/prs/BC-4.md. If BC-3 moves, git merge origin/feat/bc-3-input-windows, never rebase.
- P = packages/server/src/plugins/computer, D = packages/server/docker/box-display. Round 1 file list and decisions: see spec Round 1 (unchanged, still true).

## Round 2 changes (review BC-4-1)
- P/password.ts: nativeClickKind asks the box as bot and screen when no known window covers the point (registry only skips windows that all have no tree); nativeFocusKind asks as bot unless the registry shows an active bot window with no tree; no answer = send; truncated with no node = send; nativePasswordGuard: truncated with no node = unknown.
- D/box-a11y: focus and at return truncated; at tries the active window first with a budget per window; snapshot walks the active window first.
- Tests: a11y-tool.test.ts "BC4-5"; a11y.test.ts coordinate test now expects send outside known windows.

## Commands and results (PATH node 22.23.5, from packages/server, heavy.sh HEAVY_SLOTS=3; logs in scratchpad /private/tmp/claude-501/s/466517303421/scratchpad)
- pnpm --filter @boathouse/server typecheck: clean (bc4r2-tc.log).
- tsx --test --test-timeout=120000 a11y, a11y-tool, input-actions, computer-tool, windows, clickprobe, refusals tests: 116 pass, 1 fail (the old a11y.test.ts expectation, then fixed); rerun a11y + a11y-tool: 34 pass, 0 fail (bc4r2-t2.log).
- pnpm test:scoped --no-e2e from the root: 142 pass, 3 fail = the slots tests that fail on build (bc4r2-scoped.log).
- Failure proof: committed, then git checkout ec9ad5c4b -- password.ts: tests 8, 9, 30 fail (bc4r2-proof.log); restored with git checkout HEAD, tree clean.

## Left
- No Docker or AT-SPI here: box-a11y only py_compile checked. Gated a11y.docker.test.ts not written. Owner QA list is in the PR body.
- Each guard still walks the whole window (4 s cap); a point query is a later optimisation. With no registry a click now costs up to two helper calls.

## Pitfalls
- Use git -C <worktree> for checkout: the tool guard blocks a plain git checkout whose folder it cannot tell.
- New test fakes with execArgv must answer box-a11y calls; non-JSON answers make the guards refuse.
- py_compile writes __pycache__ next to the helper: delete before git add.
