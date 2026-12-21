# QF-E1 review 5 (PR #1769, 0c338437d)

Verdict: pass.

Closed item: /events bypasses the command-token allowlist.
- /events middleware now refuses isCli(p) with 403 after authenticate, before the principal is set. A ticket cannot carry the command token because POST /api/events/ticket is off CLI_ALLOWED (403) and the header, when present, wins over ?ticket=.
- Plugin routes mounted outside /api (/mcp, /uc/*, /capture, ...) refuse the command token with 403 in the per-path middleware. Pre-auth public routes (/health, /hooks/:id, /pair/complete, /claude-code-hook/:id, /mcp/up/:name, /open) authenticate themselves.
- WebSocket upgrades (term, view, peek, relay, display, voice, ports) call makeAuthenticate without cliToken, so the command token is a 401 there.

Probes (deleted, git status clean): command token against /events, /events/, //events, /events?x=1, /events?ticket=bogus, /events%2F, /events;a, /Events, /./events, /api/../events, /%65vents, /events/., double-space bearer, ticket route and its trailing-slash form: none returned 200; ticket mint 403.
Test fails without the fix (reverted http.ts/auth.ts to the parent: 'not ok'); with the fix clitoken.test.ts 11/11 pass.

Minor: no test for header+ticket mix or the spelling variants above; line 176 still has the inline refusal duplicating cliRefused; the outside-/api loop skips wildcard routes (/uc/* is covered by the plugin middleware anyway).
