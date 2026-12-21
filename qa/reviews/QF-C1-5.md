# QF-C1 review 5 (fix/qa-qf-c1, 4d2b4e6c1)

Verdict: changes.

Base: 0 commits behind origin/build; git merge-tree reports a clean merge.

## Closed (review 4 items)
- cancelled map pruning: `noteCancelled(wc)` is the only writer and hooks `wc.once('destroyed')`; confirmFileLink only calls it (read in pageDialogs.ts; wiring test in htmlCsp.test.ts). Closed by reading.
- will-navigate/will-redirect no longer call shut in htmlPages.ts; did-start-navigation shuts, did-stop-loading calls `GuestNet.settle` using `wc.getURL()` (last committed URL) and the registration's net flag. Logic checked by reading: prevented navigation never fires did-start-navigation, so a net-on page keeps its network; a never-committed navigation gets the old answer back; unknown or dropped guest stays shut. Not run live (e2e not run, see below).

## Blocking
1. Regression: popups.ts now imports `./pageDialogs` (confirmFileLink). pageDialogs imports `./web`, which imports `session` from electron, and web.ts imports popups.ts, so this is also an import cycle. src/test/privatePopupAllow.test.ts mocks electron without `session`, so both of its tests now fail:
   - "Private popup Always allow is memory only; Default list is neither read nor written"
   - "a Default-allowed site still blocks from a Private tab"
   Both fail with "The requested module 'electron' does not provide an export named 'session'".
   Repro: in packages/desktop run `pnpm exec tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test src/test/privatePopupAllow.test.ts`. On the branch both fail. With `git checkout origin/build -- src/main/popups.ts` both pass (# pass 2, # fail 0); I restored the file afterwards.
   Fix direction: pass confirmFileLink into popups as an injected callback (installPopups option or a setter) or move it to a module with no web.ts import, so popups.ts does not import pageDialogs. Re-run the test, which must pass.
2. Not verified: desktop typecheck (`pnpm typecheck`, started through heavy.sh) never finished during this review (machine load about 150-200, heavy.sh stayed at its cap), and I swapped popups.ts briefly while it ran, so any result would be tainted anyway. The e2e spec was also not run. The fixer must show a finished typecheck and the e2e result.

## Minor
- The desktop `pnpm test` run (finished, 2735 tests, 2700 pass, 35 fail). The ones I opened were environmental or repo-wide checks not touching this change (noShims relative import of daemon/THIRD_PARTY files, EISDIR in the pop-out set test, appChords etc.). Only the two privatePopupAllow failures were checked against build and traced to this branch. The other 33 were not compared against a build run: the fixer should list the same set on origin/build to show nothing else is new (the pop-out channel test 2023 touches the canvasSnippet channel, worth confirming it also fails on build).
- Round 5 tests were not proved to fail without the fix by me (the machine load made a second full run impractical). The wiring/GuestNet tests assert on settle and on the absence of shut on will-navigate, which cannot pass against 0e8ac32a6.

## Commands
- git fetch origin; git rev-list --count HEAD..origin/build gave 0; git merge-tree clean.
- pnpm test (desktop, via heavy.sh): 2735 tests, 35 fail, log at $TMPDIR/c1r5-test.log.
- privatePopupAllow.test.ts alone with popups.ts from origin/build: 2 pass. On the branch: fails.
- Probe file written and removed; git status clean at 4d2b4e6c1.
