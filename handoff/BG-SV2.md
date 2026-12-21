# BG-SV2 handoff (round 2, fix/bg-server-safety, head = the merge commit of origin/build bbd7b0f67; see git log)

Round 2 = the merge round named in qa/reviews/BG-SV2-merge.md. No product code changed this round.

## What the package is (round 1, commit bddaba534)
- 17 server safety tests fixed (spec qa/fix-BG-SV2.md, "Round 1" has the per-test table).
- One product fix: packages/server/src/plugins/botcomputer/digest.ts (scoped ctx has no .approvals; the digest now uses rawCtx). Proof: reverting digest.ts to bf76608f6 makes contract.test.ts fail 2 ((e) scan and (e) probe).
- approvaltable.golden.json regenerated; reviewed in round 1.

## Round 2: merge of origin/build (bbd7b0f67)
- Only conflict: packages/server/src/plugins/contract.test.ts, test (d), two hunks. Resolution:
  1. Settings safety probe object: took build's side (superset). It has customProviders, allowUnsignedPlugins, workflowsEnabled, pluginCatalog, allowWebhooks, holdWebhooks, routineGateScripts, agentSchedules, runOn: 'mac', instanceName, modelOverrides, usageConfig, usageSources, reviewerModel, fallbackModel. BG-SV2's side only added `runOn: 'x'`, which build's `runOn: 'mac'` already covers, so nothing of BG-SV2 is lost.
  2. Agent safety probe loop: took build's side (runOn: 'mac', autonomy, autonomyOverride, autoMode, skills added). Same reasoning: it includes BG-SV2's `runOn` probe.
- Auto-merged (no conflict) and kept: build's `keyRe` change (`readonly string[]`, `[{,]` prefix) next to BG-SV2's (e) rewrite (RAW_CTX_SITES allow-list, scanClosure, probe test). The merged file has `keyRe` once, used by the "(e) safety-key writes" test.
- Check: `git diff origin/build -- packages/server/src/plugins/contract.test.ts` shows only BG-SV2's additions (buildDigest import, (e) scan and probes).

## Verified (logs in /private/tmp/claude-501/s/466517303421/scratchpad)
- `pnpm -C packages/server typecheck` (via heavy.sh): clean (tc.log).
- `pnpm test:scoped --no-e2e` (sc.log): server 633 pass, 4 fail; desktop 257 pass, 2 fail; web 9 pass.
  - contract.test.ts: all pass, including (d), both (e) tests and the safety-key test. All 15 BG-SV2 files pass.
  - 4 server failures, all outside BG-SV2: v3.test.ts "plugins: built-ins are plugins..." and slots.test.ts (3 tests: provider joins with consumer; two consumers; agent-slot provider). Both files and the plugin list code are identical to origin/build (git diff origin/build --name-only on them is empty), so they fail on build. Cause: build added plugins (code-mcp, cursor-cli, grok-cli, acp-engine, workflows) the expectations do not list.
  - 2 desktop failures: privateAllow.test.ts and privatePopupAllow.test.ts, mock.module missing in test:scoped flags: the known BG-TS issue.
- (e) import-closure part: passes on this head, so BG-SV2 fixes part (e) that fails on build.

## Left / pitfalls
- v3.test.ts and slots.test.ts expectations are stale on build: belong to another package (BG-SV3 plugin tests).
- INT-2 also edits contract.test.ts; whichever lands second resolves it.
- scoped run takes about 8 minutes under heavy.sh load; run it in the background.
