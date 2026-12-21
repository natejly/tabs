# QF-A2 handoff (round 4, fix/qa-qf-a2, cdd551533 plus a final tests-only-docs commit if any; code is at cdd551533)

Applies to cdd551533 (round 3 = 6f141c737, round 2 = 47747700f, round 1 = 9a3d86340, parent 398b27ed1 = QF-A round 11). Worktree P/wt.noindex/qf-qf-a2. Spec: P/audit-1219/qa/fix-QF-A2.md (Rounds 1 to 4). PR body: P/audit-1219/prs/QF-A2.md. Reviews: QF-A2-1.md to QF-A2-3.md.

## Round 4 (one blocking item, packages/server/src/destructive.ts)
- New `gitDirDyn` (just above `writeVars`) reads leading git globals -C, -C<dir>, --git-dir, --work-tree (spaced and = forms) with the same `dynamic` test as other words. `writeVars` git branch: `(cdDyn || a.dyn || gitDirDyn(args, dynamic)) && gitWriteTargets(...).length` sets dyn.
- Corpus 'A2-4 variable write targets' (src/qfa2.corpus.ts) has 5 new spellings; policy2.test.ts literal-variable test asserts them not `run` at full and workspace, and `git -C $D status` / `git -C sub diff --output=b` still `run`.

## Earlier rounds (still true)
- Round 3: dynamic cd/pushd before git write option sets dyn. Round 2: `>|`, `>>|`, `>& word`, `<>` handled; `gitWriteTargets` exported and shared by `gitWritesOutside` and `writeVars`; policy.ts unchanged (`checkPaths(wv.lits)`).

## Commands (from P/wt.noindex/qf-qf-a2/packages/server; export PATH node 22 first; heavy.sh HEAVY_SLOTS=3)
- `npx tsx --test --test-timeout=120000 src/qfa2.test.ts src/plugins/botcomputer/policy2.test.ts ...`
- qfa2+policy2: 17 of 17 (r4.log). Plus qfa6..10 and botcomputer.test: 64 tests, 63 pass, 1 skipped, 0 fail (r4b.log).
- Failure proof (committed; checkout 6f141c737's destructive.ts): 3 fail, 14 pass (proof4.log). Restored with `git -C <worktree> checkout HEAD -- <file>`; status clean.
- tsc `pnpm -C packages/server exec tsc --noEmit`: exit 0 (tsc4.log). `pnpm test:scoped --no-e2e` from root: 443, 436 pass, 6 skipped, 1 fail = remote.integration.test.ts "a Bot whose computer lives on a linked computer", pre-existing (scoped4.log).
- scratchpad = /private/tmp/claude-501/s/466517303421/scratchpad/qfa2

## Pitfalls
- heavy.sh can queue 15 to 25 minutes; run long jobs in the background.
- Tool guard blocks git checkout unless folder literal (use `git -C <worktree> checkout`), and any heredoc, even by accident. BSD sed rejects `\n` in replacements: use Edit.
- Never edit destructive.ts during a failure-proof run. Use plain relative names in policy tests.

## Left
- Review 1 minors: `make -e`, `nix run nixpkgs#hello`, `python3 -m pip install --user`, A2-6h. Full server suite not run (merge batch does).
