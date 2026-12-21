# Brief: pre-merge integration test (2026-12-20)

Read RULES.md and pkg-common.md (both in this folder) first. These parts of pkg-common.md apply:
- the Node PATH prefix;
- heavy.sh, with HEAVY_SLOTS=3;
- the test ports and data roots.

The git rules in pkg-common.md do not apply, because you push nothing at all.

**P** = /Users/natejly/Desktop/personal-agent.

## Goal

Test the exact tree that `build` will have after three reviewed PRs merge, before they merge.

| Order | PR | Branch | Head |
|---|---|---|---|
| 1 | #1769 QF-E1 | fix/qa-qf-e1 | 750802b5e |
| 2 | #1775 QF-H | fix/qa-qf-h | 5181a048f |
| 3 | #1784 QF-D1 | fix/qa-qf-d1 | bf6caabfa |

## Steps

1. **Check the inputs.** Run git -C P/app fetch origin. Confirm that origin/build is f1961cda9 and that each branch head on origin matches the table (git ls-remote origin). If anything differs, stop and report.
2. **Create the worktree:** git -C P/app worktree add --detach P/wt.noindex/int-1220 origin/build.
3. **Merge the three heads in order,** using git merge --no-ff --no-edit <head>. These merges stay local in the detached worktree and are never pushed.
   - After each merge, record the commit sha and the tree sha (git rev-parse HEAD^{tree}).
   - If a merge conflicts, run git merge --abort, stop, and report the conflicted files.
4. **Install:** pnpm install --frozen-lockfile, through heavy.sh.
5. **Typecheck** every package with the repo's own typecheck script, through heavy.sh.
6. **Run the unit suites** of server, desktop, protocol and daemon, one at a time, through heavy.sh.
   - Use a reporter that prints pass, fail and skip counts.
   - If a suite starts servers, give it its own port and data root as HARNESS.md describes.
7. **Classify each failing test.**
   1. Run the failing test's file alone.
   2. If it still fails, create P/wt.noindex/int-base-1220 at origin/build (detached), run pnpm install there, and run the same file.
   3. Label the failure:
      - "introduced": it fails on the merged tree and passes on build;
      - "pre-existing": it fails on both;
      - "flaky": it passes when run alone.
8. **Leave both worktrees in place.** Do not remove them.

## Never

- Push anything, or open or merge PRs.
- Touch the PR branches or their worktrees.
- Use port 4000, ~/.boathouse or ~/.grokbot-clone.

## Report

Write P/audit-1219/recovery/INT-1220.md with the Write tool. Include:
- the three merge commits and their tree shas;
- the typecheck result per package;
- the pass, fail and skip counts per suite;
- every failure, with its label and the first lines of its error;
- the commands you ran.

Return the structured result.
