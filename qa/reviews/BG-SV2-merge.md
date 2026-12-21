# BG-SV2 merge-round note (fix/bg-server-safety, bddaba534)
Verdict: changes.

Written by the main session on 2026-12-21 at about 02:35. BG-SV2 passed review 1 at bddaba534 (qa/reviews/BG-SV2-1.md), but it no longer merges with build.

## Blocking

1. **Merge origin/build. It conflicts in `packages/server/src/plugins/contract.test.ts`** (checked with `git merge-tree` against build bbd7b0f67).
   - Run `git fetch origin`, then merge origin/build with a merge commit, never a rebase.
   - Keep both sides: build's changes to the contract tests and BG-SV2's.
   - Read what each side's hunks test before you combine them. Name every combined hunk in the handoff note.
   - INT-2 (feat/int-2-tool-risk, not landed) also edits contract.test.ts. Do not merge INT-2; whichever lands second handles that.
2. **On the merged head, prove nothing was lost:**
   - contract.test.ts passes, or fails only in the build failures named below;
   - BG-SV2's own tests pass;
   - the server typecheck passes;
   - `pnpm test:scoped --no-e2e` passes.
   - Compare with build bbd7b0f67, where contract.test.ts part (e) (the import closure) already fails. If BG-SV2 fixes part (e), say so and show it.

## Also

- Write or update the handoff note `P/audit-1219/handoff/BG-SV2.md`. Add a line for this round to `P/audit-1219/prs/BG-SV2.md`.
- Write files only with the Write and Edit tools.

## For review 2

- Check the conflict resolution hunk by hunk against both parents, and rerun contract.test.ts on the head.
- When BG-SV2 passes, it joins the next merge batch.
