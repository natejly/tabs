# QF-M handoff (round 7, fix/qa-qf-m, head: see git log; code commit follows 33184ede5)
Spec: qa/fix-QF-M.md (Round 7). Review: qa/reviews/QF-M-main7.md.

## Round 7
- contract.test.ts passes (13/13) on 33184ede5 and on the round-7 head; the review's claim that QF-M breaks (e) is not reproducible (schedtools.ts is in claude-code, which has the gate capability; (e) judges by owning plugin). No change made. Log: wt.noindex/qa-tmp/qfm9/contract.log.
- Stage text: projectactions.ts setupPlan; wtsetup.ts queueSetupActions(names, setup, waiting); runner.ts line ~1776. Test in projectscripts.test.ts.
- Verified (logs in wt.noindex/qa-tmp/qfm9/): tsc server clean (tsc.log); projectscripts+schedtools+wtlifecycle+contract 31/31 (t1.log); failure proof proof.log; plugins folder run plugins.log; test:scoped scoped.log.
- No desktop file changed: round-6 e2e and shots stand.

## Merge with build acd7a00bc (2026-12-21) - NOT PUSHED
- Local merge commit 8dcb69f33 in wt.noindex/qf-qf-m (origin/fix/qa-qf-m still 997c33577). Only conflict: runner.ts git.js import line; kept build's list (readEnv, repoExecPairs, ...) plus projectfile import, dropped NO_EXEC (gone from git.ts, no other user). Stage-text code at ~1776 merged without conflict.
- git diff --check origin/build clean; no conflict markers.
- Typecheck (heavy.sh, pnpm --filter @boathouse/<p> typecheck): protocol 0, desktop 0, server FAIL: routeclass.test.ts(119,3) TS1117 duplicate key 'PUT /api/apps/mcp/servers/:id/trust'. Same duplicate is on origin/build acd7a00bc (lines 116 and 119), so not caused by the merge. Log: scratchpad tc-server.log. Fix needs one line removed on build (INT-4 merge); push held per brief.
- Review item 1 of QF-M-main7.md (contract.test.ts (e), ctx.gate.ask in schedtools.ts) left for later.

## Still true
- sec-7-07/08/09 in place and tested. Minor left: pins kept when switch off.

## Pitfalls
- zsh does not word-split vars: inline the heavy.sh command. tool-guard blocks >24 script files on a command line: quote the globs ('src/plugins/*/*.test.ts').
- Plugins folder run takes >10 min; run it in the background.
- e2e build: node scripts/build-canvas-kit.mjs from packages/desktop, then pnpm exec electron-vite build.
