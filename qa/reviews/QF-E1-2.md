# QF-E1 review 2 (PR #1769, ab8ecec75)

Verdict: changes.

## Blocking
1. sec-4-01, command token still holds owner power on about 100 owner-only routes. The fix patches a list (approvals, trust fields, pair/start, Skip/Act, new folders, coding config) and leaves every other `denyNonOwner`/`ownerOnly` route open to the CLI principal. Probe (a throwaway test booting createApp, with a device token vs the cli token over every non-GET route): the cli token gets non-403 on the routes the device gets 403 on, among them
   - POST /api/code-mcp/servers + POST /api/code-mcp/servers/:id/approve: I added a stdio server `/bin/sh -c id` and approved it with the cli token (200, approved:true). The route comment says that click is the only thing that sets approval.
   - POST /api/resume (lifts the kill switch), PUT /api/bind, POST /api/pkgs/stage + /install, POST /api/skills/install, PUT /api/code-mcp/agent-servers/:name, PUT/DELETE /api/apps/*, /api/mesh/peers + forward, /api/secrets/providers, PUT /api/local-endpoint, POST /api/setup/box/*, DELETE /api/apps/google/client.
   The decision says the CLI token cannot change owner-only settings. The cli token is what `tabs` (run by a Bot) uses, and any hole in the shell policy (heuristic string match) or any future `tabs` subcommand turns it into that surface. The earlier review item asked for the shared check; this was done as per-route additions again.
   Fix: refuse the CLI principal at one root, default deny. In http.ts add a middleware after authenticate: if isCli(principal) and method+path is not on an allowlist of what the daemon `tabs` actually calls (GET /api/bind, PUT /api/bind for `tabs up`, /api/claude-code/sessions* start/get/send/interrupt/question/PATCH settings, /api/claude-code/config GET, /api/workflows/*, /api/boathouse-browser/:bot/open, /api/tabscli/*, /api/devices/pair/start, GET /api/devices/pair/requests, /health, reads), return 403. Keep denyCli for the route-level cases. Add a test that walks every non-GET route outside the allowlist with the cli token and expects 403 (the probe is about 25 lines).
2. Test gap that goes with 1: no test covers the escape case "an owner-only route not named in the list". The clitoken tests only pin the routes that were patched.

## Checked and fine
- sec-4-01 pairing: a CLI-minted code redeems as wrong until the owner token approves; command token, owner-grant devices refused on approve; a pending request is not replaced (409); 10 s gap after deny; dialog and CLI output show the same 3-digit tag; label sanitised. Headless: `tabs pair approve|deny <n>` with TABS_TOKEN, documented, tested. pairrequest test and clitoken pairing tests pass.
- sec-4-05: proof is HMAC(cli token, localPort:nonce); client verifies against the dialed URL port; relay case is covered in tabs.test.ts. No bypass found.
- sec-4-03/04/08/09 and sec-5-07: admit() order is right (unkeyed traffic only touches its own `bad` window), rejects aggregated, log append-only with rotation, XFF read from the right only from trusted proxies, replay goes through admit and deliver. Tests pass (clitoken, auth, webhooks, hookrules, tabs.test.ts 9/9, pairrequest).
- Shell policy covers cli.json (literal, quote-split, glob forms); ctxpanel redacts the token; env tests pin the token vars.

## Minor
- `tabs thread start <trusted repo>` with no --mode still starts at Act (startModeFor defaults a trusted repo to act). The owner trusted that repo, so arguably intended; say so in docs/cli.md or force ask for the CLI.
- Any loopback peer is a trusted proxy by default, so a local process (a Bot's shell) can send a forged X-Forwarded-For and pick its own rate-limit bucket (per-source and bad-key windows). Secrets stay unguessable, but the per-source cap is meaningless locally. Consider trusting XFF only when tailscale-user-login is also present.
- Window eviction (5000 cap) drops the oldest keys, so many forged sources can reset a real sender's counter.
- routeclass.test.ts fails on 4 routes (workflows/files, manual-order), none touched by this PR: base failure, not yours.
- `tabs doctor` still checks only server.json permissions, not cli.json.
- The Approve dialog is a native window; a Bot with desktop control could click it. Out of scope for this package but worth a note in the floor for the desktop tool.
- Probe files created were deleted; git status is clean.
