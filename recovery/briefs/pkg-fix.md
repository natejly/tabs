# Brief: build or fix one package (fix round {ROUND})

Read RULES.md and pkg-common.md first.

Your prompt gives:
- the package id, worktree, branch and spec;
- the latest review, if there is one;
- the round number.

Read these in full before you change anything: the package's section in PACKAGES-R1.md, the spec with all its rounds, and the latest review.

## Do

1. **Start point.** Bring the worktree to a clean, committed starting point, as the package notes describe. Some worktrees hold uncommitted work or an unfinished merge. Never throw work away: commit it first, or stop and report if you cannot tell what it is.
2. **Merge build.** If the branch is behind origin/build, merge it in (see pkg-common.md).
3. **Fix.**
   - With a review: fix every blocking item it lists, plus every minor item that is cheap and safe. For each item, say how it was fixed.
   - Without a review: finish the spec's scope.
4. **Test.** Add a test for each fixed item, and prove it fails without the fix (pkg-common.md).
5. **Verify through heavy.sh:**
   - the typecheck of every package you touched;
   - `pnpm test:scoped --no-e2e` from the worktree root (the repo's own per-PR rule: it runs the unit tests related to your changed files), plus every test file you added or changed; if you changed a core or shared plumbing file (loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts, slots.ts, wire.ts, router.ts, protocol types), also the full unit suite of that package. Full suites for every package run on each merge batch in the main session's integration check;
   - for UI work, the few e2e specs that cover the change (HARNESS.md);
   - for native-Mac work, the after screenshots described in the package notes.
6. **Record.** Append a "Round {ROUND}" section to the spec with:
   - what changed and the files;
   - the tests and the proof that each fails without the fix;
   - anything left out, and why;
   - decisions you made.

   Then update the PR body (pkg-common.md).
7. **Finish.** Commit with git commit -F and push the branch. The worktree must end clean.

## Never

- Lower the bar.
- Change files far outside the package's scope. If a fix needs that, report it instead.
- Touch P/app or another worktree.

## Result

Return the structured result:
- the head commit you pushed;
- the files changed;
- the tests added;
- each test command, with its pass and fail counts;
- the items fixed;
- the items left, with reasons;
- owner calls, if any.
