# QF-C1 review 6 (fix/qa-qf-c1, 822a9e909)

Verdict: changes.

## Base
Branch is 14 commits behind origin/build. `git merge-tree --write-tree --name-only origin/build HEAD` reports a content conflict in packages/server/src/mcp-apps.test.ts (build changed it in the QF-D1 commits fe7b7f941, 2192ef7ca, bbfd9ab55; the branch changed it for the sec-3-08 2 MB view cap). This is blocking.

## Closed (review 5 items)
- Import cycle / privatePopupAllow failures: popups.ts no longer imports pageDialogs; web.ts passes `confirmLink: confirmFileLink`. privatePopupAllow.test.ts + htmlCsp.test.ts together: 21 pass, 0 fail (my run).
- New wiring test (htmlCsp test 18) fails without the fix: with popups.ts and web.ts checked out from HEAD~1, 18 pass, 3 fail (the wiring test and both privatePopupAllow tests); restored with `git checkout HEAD -- ...`, git status clean.
- Desktop typecheck (`pnpm -C packages/desktop typecheck`, tsconfig.node and tsconfig.web) via heavy.sh: finished, exit 0.
- Fail-closed when no callback: read in popups.ts, a file page link opens nothing without `confirmLink`.

## Blocking
1. Stale base with a conflict. Repro: `git fetch origin && git merge-tree --write-tree --name-only origin/build HEAD` gives "CONFLICT (content): Merge conflict in packages/server/src/mcp-apps.test.ts". Fix direction: `git merge origin/build`, keep every build change (QF-D1 taint, SSRF/CSP, link owner tests) and the branch's 2 MB cap and `checkViewSize` tests, then re-run typecheck (server, protocol, desktop) and the mcp-apps, htmlCsp, privatePopupAllow tests on the merged head.
2. Not verified: the e2e spec e2e/pr/feat-html-files-as-pages.spec.ts (including the UDP/WebRTC and prevented-navigation checks) has not been run by the fixer or by me since round 3. The heavy.sh queue made an Electron run impractical in this review. Round 6 is wiring only, but the earlier rounds' behaviour claims (GuestNet settle, switch lifting the block) rest on it. Run it with HEAVY_SLOTS=2 once load allows, after the merge, and report the result.

## Minor
- `pnpm test:scoped --no-e2e` exits 1 on one failure: thumb.test.ts "pdf and docx first page via Quick Look (macOS only)" (ERR_ASSERTION). The spec says it fails identically on origin/build; I did not re-run it against build myself. Everything else in scoped: 55+1+48 tests, all other pass.
- The 33 other full desktop suite failures noted in review 5 are still not compared against origin/build.
- Round 5 tests (GuestNet settle, no shut on will-navigate) were proved by the fixer; I did not repeat that proof this round, only the round 6 wiring proof.

## Commands
- git fetch origin; git rev-list --count HEAD..origin/build -> 14; merge-tree -> 1 conflict (above).
- privatePopupAllow + htmlCsp (tsx --test, timeout 120000, heavy.sh): 21 pass, 0 fail.
- Same with popups.ts/web.ts from HEAD~1: 18 pass, 3 fail; restored, git status clean.
- pnpm -C packages/desktop typecheck (heavy.sh): exit 0.
- pnpm test:scoped --no-e2e (heavy.sh): one failure, the Quick Look pdf/docx test.
- No probe files were created; git status clean at 822a9e909.
