# QF-K: split out the workflow files (main session, 2026-12-20)

Verdict: changes. This is not a numbered review. Review 1 (QF-K-1.md) passed at 4ba110e4e.

## Why
The push to GitHub was refused: "refusing to allow an OAuth App to create or update workflow `.github/workflows/ci.yml` without `workflow` scope". The gh login has no workflow scope, and adding one is the owner's call. GitHub Actions is blocked by billing anyway, so the workflow edits change nothing that runs today.

## Blocking
1. **Take every change under .github/ out of fix/qa-qf-k,** in four files: ci.yml, pr.yml, release.yml and the fourth one that `git diff --stat 2548415c6...4ba110e4e -- .github` lists.
   - Save the exact diff of those files as a patch: P/audit-1219/recovery/patches/QF-K-workflows.patch. Write it with the Write tool, using the diff output you read. Check that it applies with `git apply --check` on a scratch worktree of origin/build, and say so.
   - Add one new commit on the branch that restores those files to origin/build's content. Never rewrite history, rebase or force-push.
   - Push the branch. The push must succeed without the workflow scope.
2. **Nothing else changes.** `git diff 4ba110e4e <new head> --stat` lists only .github files.
3. **Notes.** In P/audit-1219/qa/fix-QF-K.md, add a line saying the workflow findings are carried by the patch and wait for the owner. Name their ship ids.

4. **Merge build.** origin/build is now 2548415c6, with QF-E1 #1769 and QF-D1 #1784 merged.
   - A trial merge conflicts in packages/server/src/http.ts. Merge origin/build in; never rebase.
   - Resolve http.ts so that QF-E1's owner-token and command-token rules and QF-K's change both hold.
   - List exactly what you kept from each side.
   - Run the QF-E1 tests (owner token, pairing, command-token allowlist) as well as QF-K's.

## Review 2
- It checks that the only difference from the passed head is the .github removal.
- It checks that the patch holds exactly the removed changes and applies cleanly.
- It re-runs the typecheck and the scoped tests.
