# INT-4 handoff (round 2, feat/int-4-oauth-life, head = the round 2 commit on top of 3b6468d6e's parent de08667e8; see git log)

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/intg-4. Spec with Round 1 and Round 2: audit-1219/qa/fix-INT-4.md. PR body: audit-1219/prs/INT-4.md. Review: audit-1219/qa/reviews/INT-4-1.md.

## Base
- Cut from origin/feat/int-3b-connect (50671b35c); INT-1..3b are not in build. origin/build (05f2bb194) merged as c06eb86bd. Merge origin/feat/int-3b-connect again if it moves, then origin/build. Never rebase.
- Push only `git push -u origin feat/int-4-oauth-life`.

## Round 1 (de08667e8): see the spec. Round 2 (3b6468d6e) fixed the three blocking items of review 1:
- mcp/oauth.ts finishSignIn: label = accountLabel(seen) only (no prev.account carry-over).
- integrations/index.ts onServerGone: retract integration-lapse:<id>.
- routeclass.test.ts: PUT /api/apps/mcp/servers/:id/trust = owner (INT-2's route; same line should also go into INT-2, keep one on merge).
- Tests in integrations/lifecycle.test.ts (two new).

## Commands (logs in /private/tmp/claude-501/s/466517303421/scratchpad)
- i4r2-verify.sh as one heavy.sh job: server tsc 0; lifecycle+routeclass tsx --test 50/50; test:scoped --no-e2e exit 0 (i4r2-status.txt, i4r2-test.log, i4r2-scoped.log).
- i4r2-proof.sh: parent oauth.ts and integrations/index.ts checked out over HEAD, the two new tests fail (0 pass, 2 fail, i4r2-proof.log); restored, tree clean.

## Pitfalls
- heavy.sh can stall for many minutes: run it in the background or bundle commands in one script. A foreground call over 10 min is moved to the background.
- No heredocs, even in a no-op call (tool-guard blocks them).
- Fake AS `st.extra` is mutable between sign-ins (tokenExtra). `st.authorizes` only records GET /authorize.
- Mini Hono apps in tests need `onError` for HttpError (lifecycle.test.ts `mk`).
- Edit/Write turn a typed U+2028 into a real separator in regexes: use `\u{2028}` with the u flag.

## Not done / next
- Minor review items: checkPorts fallback, cleanLabel markup, Slack ports 48721-48723 vs harness range, disconnect fetch cap, boot ping.
- UI (INT-5a): reads redirectPorts, grantedScopes, byo, AppRow reachable/reachClass/account, start `ports`, disconnect `wording`/`docs`.
- Real-service QA stays with the owner: Q1, Q2, Q4, Q5, Q6, D2. Slack scopes and URL UNVERIFIED.
