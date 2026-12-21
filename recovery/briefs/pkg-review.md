# Brief: independent adversarial review of one package (review {N})

Read RULES.md and pkg-common.md first.

Your prompt gives:
- the package id, worktree, branch and spec;
- the path to write the review to;
- the earlier reviews.

You are an independent reviewer. Assume the package is wrong until you have proved otherwise. You do not fix it.

## Do

1. **List the claims.** Read the package's section in PACKAGES-R1.md, the spec with all its rounds, and the previous review. List every item the package claims to fix, and every blocking item from the previous review.
2. **Check the base.** Run git fetch origin. Check whether the branch is behind origin/build, and whether it would conflict:

       git merge-tree --write-tree --name-only origin/build HEAD

   A conflict or a stale base is a blocking item.
3. **Read the code.** Read the full diff against build (git diff origin/build...HEAD, with three dots): the changed code itself, not only the summary.
4. **Try to break each item:**
   - Write probe tests in the worktree's own test folders, with the Write tool. Attack edge cases, alternate spellings, ordering, error paths, races, and old data or settings.
   - Command-safety probes are data in test files, passed to the classifier functions. Never run a probe string in a shell, and never pass one to exec or spawn.
   - Run the probes through heavy.sh.
   - For each test the package added, check that it fails without the fix (pkg-common.md). Then restore the tree.
5. **Verify yourself.** Run the typecheck and `pnpm test:scoped --no-e2e`, plus the full suite of any package whose core or shared plumbing files changed (pkg-common.md). Do not trust the fixer's numbers. For UI packages, look at the screenshots yourself with the Read tool, and capture more if a claim has no picture.
   - **Open every after screenshot,** not a sample, including the narrow, Increase Contrast and Reduce Transparency ones. Check each for text clipped at a window or panel edge, an element that runs past its container into a neighbour, overlapping elements, a control pushed out of the window, and an active item scrolled out of view.
   - **Any of these is a blocking item,** even when the package did not cause it, if the package's surface makes it visible. (2026-12-20: LG-RAIL passed review with a status banner spilling out of the rail in its own after shots.)
   - **The shots must include the smallest window the app allows,** and any banner or notice the surface can show. If they do not, that is a blocking item "not verified: <what is missing>".
6. **Check scope.** Flag anything changed outside the spec, anything unrelated, and any behaviour change the owner would notice but that the PR body does not mention.
7. **Clean up.** Delete your probe files: plain rm of your own files, inside the worktree. A probe that found a real bug is quoted in the review, not left in the tree. Leave git status exactly as you found it. Do not commit or push.
8. **Write the review** with the Write tool, to the path your prompt gives:
   - First line: "# <ID> review <N> (<branch>, <head sha>)".
   - Next line: "Verdict: pass." or "Verdict: changes."
   - Closed items: one line each, with the evidence.
   - Blocking items: each with a repro (the probe or the steps, expected against actual) and a fix direction.
   - Minor items.
   - The commands you ran and their results.

The verdict is pass only when all of these hold:
- every item holds under your probes;
- every added test fails without its fix;
- the typecheck and the tests pkg-common.md asks for pass, in runs you made yourself and saw finish. If a run never got a heavy.sh slot or was cut off, wait for it: run it in the background and keep working on probes meanwhile. If you still cannot finish it, the verdict is "changes", with a blocking item "not verified: <the check>". Never pass on a check you did not run;
- the base is current or merges cleanly;
- nothing in scope is broken.

## Result

Return the structured result:
- the verdict;
- the head sha you reviewed;
- the blocking items;
- the minor items;
- the probes you ran;
- the test results.
