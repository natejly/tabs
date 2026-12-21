# INT-4 review 1 (feat/int-4-oauth-life, de08667e8)
Verdict: changes.

Base: origin/build is 05f2bb194 and is an ancestor of HEAD. `git merge-tree --write-tree origin/build HEAD` is clean (rc 0). The branch is stacked on origin/feat/int-3b-connect (50671b35c, contained). The tree was clean when I started and is clean now (my probe file is deleted).

## Closed items (read in the diff and covered by the package's tests or my probes)
- Strategies (byo, public, cimd, dcr) in `startSignIn`. The entry chooses, and only a byo entry reads clientId/clientSecret from the request. Probe 3: a byo re-sign-in reuses the sealed client without retyping (every client id the AS saw was `my-app`).
- Revoke result: a typed `RevokeResult`, never throws, reads no body. The refresh token is tried first, then the access token.
- Disconnect route: owner only. Probe 4: `confirm: 'true'` as a string gives 400, and an unknown id gives 404. The record stays on the 400.
- Keep-alive job, lapse seam (`lapse()` fires once per transition), `refreshDue`, `reachClass`, `redirectPorts` / `checkPorts`, and the manifest route all read correctly. The Slack scopes and URL are flagged UNVERIFIED by the package itself.
- Typecheck: server, protocol and desktop node all exit 0 (I ran them; `i4r1-status.txt`).
- Desktop loopback tests: 12 pass in the scoped run.

## Blocking items

1. **`pnpm test:scoped --no-e2e` fails at HEAD** (`routeclass.test.ts` "every mutating route is classified": `PUT /api/apps/mcp/servers/:id/trust` is unclassified).
   - That route comes from INT-2 (commit 990492618) and is not in origin/build. The fixer called it a baseline. It is not a baseline of build, it is a failure of this stack.
   - It is owner-gated in `plugins/mcp/index.ts:53`, so the fix is one line: add it to the owner list in routeclass.test.ts.
   - It must pass before this package can pass, and it is better fixed in INT-2. Ask the main session where to put the fix.
   - Server scoped run: 187 tests, 184 pass. The three failures are this one and my two probes below.

2. **A stale account label survives a sign-in as another account.**
   - Cause: `finishSignIn` has `accountLabel(seen) ?? prev?.account?.label` (oauth.ts, about line 285). `integrationAccount` then skips because `rec.oauth.account` exists, so the account tool is never re-read. The spec says the tool runs "after a re-sign-in" and the label is kept only when the token response gave one.
   - Repro (probe, scratchpad `i4r1-probe.log`): connect with token extra `team.name = 'Alpha'`. Make the refresh fail (400) so it lapses. Make the next token response carry no label. Sign in again.
   - Expected: `Connected <date>`. Actual: `Alpha`, so the owner is shown the wrong workspace.
   - Fix direction: do not carry `prev.account` over on a re-sign-in. Drop it when the new response has none, then let `integrationAccount` re-read.

3. **Disconnect leaves the lapse notice behind.**
   - Repro (probe): lapse (400 refresh), so `inbox.get('integration-lapse:kit1')` exists. `POST /api/integrations/kit1/disconnect {confirm:true}` returns 200, and the "needs you to sign in again" notice is still there. Its link points at a service that is no longer connected.
   - Fix direction: in the `onServerGone` handler of the integrations plugin, or in `disconnectIntegration`, call `ctx.inbox.retract(lapseId(id))`. Add a test.

## Minor
- `checkPorts` ignores bad `ports` and falls back to any port. For a fixed-port service the sign-in then fails at the vendor with an unclear error. Reject instead of falling back, as the spec's "refuses" says.
- `cleanLabel` leaves markup alone. The spec says "escaped" and the test only checks control and bidi characters. The renderer's text node makes this safe today, but a push or inbox surface would not be.
- Slack `redirectPorts` 48721-48723 are inside the harness test range 48000-48989.
- Disconnect hangs for up to three 15 s fetches (discovery plus two revokes) if the vendor is slow. The route gives the owner no progress or cap.
- The boot ping is not done (known, stated by the fixer). `reach` is set only by the next session attempt or the retry route.
- Failure proof: the fixer's proof is import-level only (the files fail to load). Each behaviour test was not proved separately. I did not re-run it.

## Commands and results
- Verify script (`i4r1-verify.sh`, one heavy.sh job): server tsc 0, protocol tsc 0, desktop node tsc 0 (`i4r1-tsc-*.log`).
- `pnpm test:scoped --no-e2e`: server 187 tests, 184 pass, 3 fail (the routeclass trust route plus my two probes, which were in the tree at that time). Desktop 12/12 pass. The log is `i4r1-scoped.log`.
- Probe run (`i4r1-probe.log`): 4 probes, 2 pass (byo re-sign-in, confirm string and 404), 2 fail (the stale label, the disconnect notice). Both failures are real defects, not probe errors.
- Not run: web typecheck, the per-test failure proofs, and the screenshots. No UI changed in this package (INT-5a does the UI), so there are no screenshots to check.
