# QF-E1 review 4 (PR 1769, head 3fae4cba0)

Verdict: changes (one blocking hole).

Closed: GET read allowlist under /api (webhook, webhook/config, deliveries, devices/phone, settings all 403 for GET and HEAD; every unlisted GET route 403 by route walk), PUT /api/bind 403 (tabs up prints the app message), routeclass passes (workflow files, manual-order, sourcecontrol tokens classified owner). Probes with raw sockets (encoded letters, ;, #, //, backslash, %2f, dot segments, method-override and X-Forwarded-For headers, all six methods) found nothing open under /api besides GET /api/bind (on the list on purpose). Tests: clitoken, routeclass, auth, webhooks, hookrules (51) and daemon tabs.test (11) pass. Probe files deleted; git status clean.

Blocking
- /events is outside the allowlist. The cli check lives only in the /api/* middleware; the /events middleware (http.ts ~197) authenticates the command token and never calls cliMayCall, and POST /api/events/ticket is on the allowlist. Probe: command token GET /events -> 200 (event stream), and ticket mint -> 200 then /events?ticket= -> 200. The stream carries every Bot's chat entries, tool output and approval cards, so a Bot shell reads all other Bots' conversations and anything secret-bearing in them: the same class as sec-4-01, reached by a route the allowlist never sees. The daemon never uses /events or the ticket route (grep of packages/daemon/src), so nothing needs it.
  Fix: in the /events middleware refuse isCli(p) with the same 403 (and drop 'POST /api/events/ticket' from CLI_ALLOWED); add a test that the command token gets 403 on GET /events, on /events?ticket= and on the ticket route.

Minor
- The workflow files routes use ownOnly = denyNonOwner, which the command token passes (it is kind owner). They are closed only by the root allowlist. Add denyCli there so the comment ("not the tabs command") is true on its own.
- Same for sourcecontrol tokens and manual-order classified owner: root-only for the command token.
- The route-walk tests cover only /api/*; add one for non-/api authenticated mounts (/events) so this class cannot return.
