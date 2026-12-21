# INT-4 review 2 (feat/int-4-oauth-life, 3b6468d6e)
Verdict: pass.

Base: origin/build (05f2bb194) and origin/feat/int-3b-connect (50671b35c) are both ancestors of HEAD. `git merge-tree --write-tree origin/build HEAD` is clean. Tree clean at start and end (probe removed).

## Closed items (review 1 blockers)
1. routeclass: `PUT /api/apps/mcp/servers/:id/trust` is now classified owner. routeclass.test.ts passes in my run; scoped run exit 0.
2. Stale account label: oauth.ts finishSignIn uses `accountLabel(seen)` only. The new test fails on the parent files and passes at HEAD. My extra probe (Alpha, lapse, re-sign-in with Beta in the token response) gives `Beta`, and the lapse notice is gone after the sign-in.
3. Lapse notice on disconnect: `onServerGone` retracts `integration-lapse:<id>` for integration records. The new test fails on the parent files and passes at HEAD. My probe (lapse, then `forget`, the generic Remove path) also leaves no notice.

Round 1 closed items were not re-read beyond the diff: the round 2 diff is 4 files (+26/-1), and it touches nothing else.

## Blocking items
None.

## Minor (carried over from review 1, unchanged, not blocking)
- `checkPorts` falls back instead of refusing; `cleanLabel` leaves markup alone; Slack ports 48721-48723 sit in the harness range; disconnect has no fetch cap; no boot ping.
- The trust route line in routeclass.test.ts also belongs to INT-2; keep one copy on merge.

## Commands and results (logs in /private/tmp/claude-501/s/466517303421/scratchpad)
- i4r2rev-verify.sh via heavy.sh: server tsc exit 0; lifecycle + routeclass 50/50; `pnpm test:scoped --no-e2e` exit 0 (server 185/185, desktop 12/12) (i4r2rev-status.txt, i4r2rev-test.log, i4r2rev-scoped.log).
- i4r2rev-proof.sh: parent oauth.ts and integrations/index.ts checked out over HEAD, lifecycle.test.ts: both new tests fail (plus my probe), 28 pass / 3 fail; files restored with `git checkout HEAD` (i4r2rev-proof.log).
- i4r2rev-probe.sh at HEAD: 31 pass, 0 fail including the probe (i4r2rev-probe.log). The probe was then removed.
- Not run: web typecheck and screenshots (no UI changed).
