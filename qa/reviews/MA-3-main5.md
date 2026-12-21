# MA-3 main-session note after four reviews (feat/ma-3-caps, a606bd537)
Verdict: changes.

The main session wrote this note on 2026-12-21 at about 04:10, after reviews 1–4 in wf_9944b577-15b.

Review 4 (qa/reviews/MA-3-4.md) closed review 3's two visual items. Its two blocking items are both about the base:
- the branch now conflicts with build;
- nothing has been verified on a merged tree.

The branch is 87 commits behind build 05f2bb194. The server source has not changed since review 2, so the no-fix proofs from rounds 1–2 still describe the unmerged code.

## Blocking

1. **Merge origin/build 05f2bb194.**
   - Run `git fetch origin`, then merge with a merge commit. Never rebase.
   - `git merge-tree --write-tree --name-only origin/build a606bd537` reports conflicts in:
     - packages/server/src/plugins/local/index.ts
     - packages/server/src/plugins/local/runtime.ts
   - The build side of both comes from MA-2, which has landed (#1808):
     - 6919b1906 "hosted OpenAI-compatible servers through Other server";
     - 95ad3438f "a saved key stays only on the same origin".
   - **Keep both sides' behaviour:**
     - MA-2's hosted presets, its merged model list and endpoint handling, and its rule that a saved key stays on the same origin;
     - MA-3's pass-through of `abilities()`, `vision` and `tools` from the runtime listings (MA-3-4).
   - The merge also auto-merges openai.ts, wire.ts, settings.ts, usage.ts and usage.test.ts. Read those results too.
   - Name every combined hunk in the handoff note.
2. **Prove nothing was lost, on the merged head.**
   - **These pass:**
     - MA-2's own tests: plugins/local/hosted.test.ts, hostedBehaviour.test.ts, endpointkey.test.ts and complete.test.ts;
     - MA-3's tests: caps.ma3, wires.ma3, usage, computer-tool, routeclass, and the local runtime tests;
     - capChips.test.ts and ModelSelect.test.ts;
     - the typecheck of every package;
     - `pnpm test:scoped --no-e2e`.
   - **Re-prove failure without the fix** for each MA-3 test whose hunks the resolution changed. Use a scratch copy of the parent files, as round 1 did.
   - **Run e2e/pr/feat-ma-3-caps.spec.ts** with small-dark and large-light.
   - **Build's own failures**, for build 05f2bb194, whose tree is INT-1225's merged tree:
     - /private/tmp/claude-501/i25-m-server.names (62 names);
     - /private/tmp/claude-501/i25-m-desktop.names (11 names).

     A failure on that list is pre-existing. For any other red test, run the file alone in P/wt.noindex/int-1225 (build's tree, already installed; only run tests there, never change files) and on the merged head, and compare. snapshot.golden.test.ts is not on build's list, so it must pass on the merged head, or you show why it fails on build too.
3. **Two of the minor items carried since review 1 make a model's abilities wrong. Fix them now, each with a test that fails without the fix:**
   - **Gemma sizes.** `^gemma-?3` reads `gemma3:1b` and `gemma3:270m` as vision models, but those two sizes are text-only. 4b, 12b and 27b take images.
     - Narrow the rule.
     - Test each size.
     - Any other name the rule matches today (for example gemma3n) keeps its current reading; list those names in the handoff note.
   - **Image results.** `imageResults` must follow the resolved vision after the owner's correction, not the host list's `l?.vision`.
     - When the owner marks a model as not taking images, tool results with images are not sent to it, and the reverse.
     - Test both directions.

## Also

- If `useEffortSupport` can start from a known value in a line or two, do it, so the effort control does not flicker on first mount. If not, leave it and say so.
- Leave `offersScreen`'s provider argument and the "Test this model" button as they are; both are in the PR body.
- **The PR body** (P/audit-1219/prs/MA-3.md) must say:
  - `GET /api/providers/caps` with no model returns an array;
  - the select CSS change applies to every select (min-width 0, overflow hidden, ellipsis, nowrap);
  - which locale catalogs the i18n test requires, and that they are filled. The other catalogs fall back to English, per DECISIONS.md "Locale catalogs are soft files".
- Update the handoff note `P/audit-1219/handoff/MA-3.md`. Write files only with the Write and Edit tools.

## For review 5

- Check the two conflicted files hunk by hunk against both parents. Run MA-2's hosted tests and the local runtime tests on the head yourself.
- Check the gemma and imageResults fixes, and their failing-before proofs.
- When MA-3 passes, MA-4 and MA-5 start, stacked on its head.
