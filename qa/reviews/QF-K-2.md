# QF-K review 2 (fix/qa-qf-k, ff0ae7925)
Verdict: changes.

Round 2 took the .github/workflows edits out of the branch and put them in recovery/patches/QF-K-workflows.patch. Review 1 passed 4ba110e4e. I re-checked the base and the new head. I did not repeat the full test suites, because two blocking items already stop a pass.

## Blocking items

1. **The branch conflicts with origin/build (14 commits behind).**
   - Repro: `git fetch origin; git merge-tree --write-tree --name-only origin/build HEAD` reports `CONFLICT (content): Merge conflict in packages/server/src/http.ts`.
   - Cause: the package changes the `/health` line to add `...buildInfo()`. build changed the same line to add `...(proof ? { proof } : {})` after `pluginHealth(ctx)`.
   - Fix direction: `git merge origin/build`, and keep both changes: `dataRootId`, `...buildInfo()`, `...pluginHealth(ctx)` and `...(proof ? { proof } : {})`. Then re-run sessions-auth.test.ts (the /health version and commit test) and the server typecheck.

2. **`scripts/workflows.test.mjs` fails 4 of 7 on the branch as committed.**
   - Repro: `node --test scripts/workflows.test.mjs` gives pass 3, fail 4: tests 2 (permissions), 3 (pr.yml timeout and concurrency), 4 (release preflight) and 5 (release create, clobber, feed upload).
   - The fixer's round 2 note admits this. A branch that adds a red test cannot pass `pnpm test:scoped`, and `scripts/` is part of the repo's CI.
   - Fix direction, either of these:
     - Move the test into the patch, or add it to the patch's follow-up, and drop it from the branch.
     - Keep the test, but make it skip until the workflow edits exist. A skip that watches a marker would hide a regression, so the first option is better.
   - The workflow items ship-07, ship-08, ship-09, ship-14 and ship-V2 are then not on the branch. The PR body must say that plainly and list the patch as an owner action.

## Closed items
- ship-02, 03, 04, 05, 06, 10, 11, 12, 13: unchanged since review 1 (only .github was removed in ff0ae7925). Review 1's evidence stands. Re-verify after the merge in blocking item 1.
- The patch exists at recovery/patches/QF-K-workflows.patch. I did not re-apply it. Review 1 confirmed the same workflow changes.

## Minor items
- Review 1's minor items still stand: no static guard that `cleanupAfterInstall` runs after `waitActiveHealth`; first-install macOS rollback leaves a half-copied app.
- The patch is the only source of the workflow fixes. Nothing tracks that it is still pending, so add it to the PR body's owner actions.

## Commands and results
- `git fetch origin`: branch 14 behind; merge-tree reports the http.ts conflict.
- `git diff origin/build...HEAD --stat`: 17 files, no .github files. http.ts has the 2-line buildInfo change.
- `node --test scripts/workflows.test.mjs`: pass 3, fail 4.
- `git status`: clean before and after. No probe files were created.
- Full server and desktop suites and typechecks not re-run, since the base needs a merge first. Verdict is not a pass on those checks.
