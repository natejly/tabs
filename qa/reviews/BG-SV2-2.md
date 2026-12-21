# BG-SV2 review 2 (fix/bg-server-safety, 02e8a8976)
Verdict: pass.

Merge round: origin/build bbd7b0f67 merged into the package, which passed review 1 at bddaba534.

## Base
- `git fetch origin`: HEAD..origin/build is 0 commits, so the branch is current. `git merge-tree --write-tree --name-only origin/build HEAD` gave a clean tree (826b5a09...).
- Worktree clean before and after my runs.

## Closed items
- Conflict resolution, hunk by hunk: `git diff HEAD^1 HEAD -- contract.test.ts` shows the settings probe object and the agent probe loop took build's side, a superset. Build has runOn 'mac' where the package had 'x', plus customProviders, allowUnsignedPlugins, workflowsEnabled, pluginCatalog, webhooks, autonomy, autonomyOverride, autoMode and skills. Nothing the package added is lost.
- `keyRe` (build's `[{,]` prefix, `readonly string[]`) is kept once.
- `git diff origin/build HEAD` is 16 files: the 14 test files, the golden and digest.ts. contract.test.ts holds only the package's additions (buildDigest import, the (e) scan with RAW_CTX_SITES, the (e) probes). No other file differs from build, so scope is unchanged.
- The 15 BG-SV2 test files pass on the head under BOATHOUSE_FAKE_PROVIDER=1, with a short TMPDIR: 317 pass, 0 fail (/private/tmp/sv2rev-r2fake.log).
- digest.ts fix still fails without it: with digest.ts restored to origin/build, contract.test.ts fails 2 of 13 ((e) scan and (e) probes). Restored with `git checkout HEAD --`, status clean (/private/tmp/sv2rev-r2proof.log). On build itself part (e) fails, so the package fixes build.
- Typecheck: `pnpm -C packages/server typecheck` through heavy.sh, exit 0 (scratchpad r2/tc.log).
- `pnpm test:scoped --no-e2e` from the worktree root through heavy.sh: 316 pass, 0 fail, exit 0 (scratchpad r2/sc.log). The handoff's note of 4 server and 2 desktop failures in v3, slots and privateAllow does not reproduce in my run. Those files are unchanged against build, so they are outside this package.
- No core or shared plumbing file changed, so the full suite was not run, as the spec states.

## Blocking items
None.

## Minor items
- The handoff reports scoped failures (v3.test.ts, slots.test.ts, two desktop files) that I could not reproduce. The note should not claim them without a log.
- Review 1's minors still stand: the (e) scan is line-based, and the loop.ts probe is a source-text regex.
- INT-2 also edits contract.test.ts. Whichever lands second resolves the conflict.
- I did not rebuild the review-1 fail-at-base proof for the other 13 edited test files, since the merge did not touch them. Only contract.test.ts differs from review 1.

## Commands
- `sh audit-1219/tools/sv2-review-run.sh r2fake /private/tmp/sv2r2a fake`: 317 pass.
- `pnpm -C packages/server typecheck` and `pnpm test:scoped --no-e2e` via heavy.sh: both exit 0.
- Revert-and-restore of digest.ts, then contract.test.ts: 2 fail, tree restored.
- No probe files were written.
