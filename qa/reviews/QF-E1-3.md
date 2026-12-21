# QF-E1 review 3 (PR 1769, head c801d4675)

Verdict: changes (one blocking-class item kept small; see below).

Earlier asks
1. Default-deny root for the command token: DONE. http.ts /api/* middleware refuses isCli(p) unless cliMayCall(method, path) (GET/HEAD or allowlist). Probes with the cli token: /api/resume (with/without trailing slash, %72esume), workflows/store/ and %73tore (the encoded form is refused), PUT /api/bind/ , pair/start/, sessions/x/send/ : all 403; //api/resume and /API/resume 404; GET/HEAD/OPTIONS on a POST-only route 404/204. Non-/api routes (/mcp, /capture, /mcp/pair) reject the cli token (401). The terminal/shell/display WebSockets authenticate with makeAuthenticate without the cli token, so the command token cannot drive a terminal. Allowlist regex is anchored, ids are [^/]+.
2. Route-walk test: DONE (clitoken.test.ts last test walks createApp routes, asserts 403 for every non-GET non-allowlisted route, plus named spot checks). Fails before the fix by construction (cliMayCall did not exist; the review reproduced 200s on resume/code-mcp approve).

Probe files were deleted; git status is clean.

Existing tests: clitoken, auth, webhooks, hookrules pass; daemon tabs.test passes (9/9). routeclass.test.ts fails on 4 routes the PR does not touch (workflows/files/:file x3, sessions/manual-order): pre-existing from the base merge, not this PR.

Remaining hole (reads leak webhook secrets)
- GET /api/routines/:id/webhook returns /hooks/:id?k=<secret>, and /webhook/config + /webhook/deliveries (request bodies) are readable, because the allowlist lets the command token GET everything and these routes use only denyNonOwner. A Bot shell with the command token can then fire the routine as an external caller (subject to allowWebhooks). Also GET /api/devices/phone returns the ntfy topic. Fix: add denyCli to those three webhook GETs (and phone topic), or make cliMayCall GET a read allowlist/denylist for secret-bearing reads. Treated as blocking-light: it is a credential disclosure to the principal this PR is meant to contain, but not a path to owner approvals or trust settings.

Minor
- PUT /api/bind is allowed for the command (tabs up): a Bot shell can open the tailnet listener. Pair codes still need app approval, so low.
- Add a test asserting the command token gets 403 on GET /api/routines/:id/webhook once fixed.
