# QF-E1 review 1 (PR #1769): verdict CHANGES

Existing tests for touched modules pass (clitoken, auth, webhooks, hookrules, approvals, devices, policy, daemon tabs). routeclass.test.ts fails 1 test, same as baseline (workflow files / manual-order routes), not this PR.

## Blocking
1. sec-4-01 (a): the command token still holds nearly all owner power. Probe (CLI token, PATCH /api/agents/:id) returned 200 for {skipPermissions:true}, {autonomy:'high'}, {allowTools:['box_shell']} and the agent state changed. Also reachable by the `tabs` command itself: `tabs thread start <any dir> --mode skip` (ownerstart.ts: denyNonOwner passes for CLI; path auto-approved via addRepo; mode skip), PATCH /api/claude-code/sessions/:id/mode, `tabs project add`, PUT /api/claude-code/config. A Bot shell gets unattended Skip sessions without ever approving a card. Only approvals.resolve/makeRule, PUT /api/settings trust fields, and pair/start are blocked. Fix: make CLI refusal one rule (e.g. denyNonOwner/touchesOwnerFields treat isCli as non-owner for trust fields: skipPermissions, autonomy, autoMode, allowTools, approvalModes, planMode; refuse mode skip/act and new-folder approval in session start and mode PATCH for CLI, or require an app-side approval), with tests per route.
2. sec-4-01 (b): pair approval is not bound to what the owner ran. The dialog shows no code or fingerprint; a newer start() replaces the live code. A Bot that mints right after the owner runs `tabs pair` replaces the owner's code; the owner sees one dialog, approves, and the Bot (which knows its own code) redeems it with owner grant. Fix: show the last 2-3 digits (or a short word) of the code in the dialog and in the CLI output, and do not let a pending CLI code replace another pending one (refuse with "a request is already waiting"); add a test.
3. sec-4-05: the challenge is relayable. Probe: a loopback squatter that forwards /health?proof=<nonce> to the real server was ACCEPTED by connect() (token then sent to the squatter). The proof does not bind to the endpoint dialed. Fix: HMAC over nonce plus the server's own socket local port (c.env.incoming.socket.localPort) and the client verifies with the port of the URL it dialed; add the relay probe as a test.
4. Headless regression to decide on: `tabs serve --pair` / `tabs up` with no desktop app now produces codes nobody can approve (no fallback, pairrequest event only goes to the desktop). Either print how to approve or document; not tested.

## Minor
- Shell policy: `cat cl*.json`, `cat c?i.json`, python `open('cli'+'.json')` are not flagged by touchesOwnerData (same weakness as server.json before).
- Dialog label comes from the Bot (slice 100) and goes into the message text; strip newlines/quotes.
- pairrequest is a one-shot SSE event: a missed event (reconnect) leaves a code inert with no dialog; no rate limit on repeated CLI starts (dialog spam).
- X-Forwarded-For read from the right is only safe if tailscaled appends; if it passes the client header untouched a remote client still chooses its key (PR says unverified). Any local process can set XFF freely, so a Bot shell can rotate source keys (perSource Window prunes only expired entries; memory grows within a minute). Unknown-key and no-XFF requests share one 'loopback' key: 30 bad requests/min lock out all local senders.
- Replay: all items share source 'replay', 30/min, so a 200-item batch loses 170 with rate_limited; relay behaviour unknown.
- A hostile delivery log id sanitiser maps distinct ids to one file (no hostile ids reachable, fine).

## Per finding
- sec-4-03: closed (admit order verified, test present). sec-4-04: closed (one row per source per minute, 1000-source cap). sec-4-08: closed (append-only, rotation, 8 KB bodies). sec-4-09: closed for the stated threat, with the tailscaled caveat above. sec-5-07: closed (replay uses admit, same checks; secret variants tested).
- sec-4-01 and sec-4-05: not closed, see blocking.

## Bypasses tried
policy glob/concat reads (partly pass, minor); XFF forms (spoofed front, trailing proxy, ::ffff:, junk, IPv6 alias) all keyed correctly or fell back; relay squatter (works, blocking); CLI token on PATCH agents / PUT bind (agents works, bind refused); resolve allow/always/always-chat and rule (403, ok); pair self-approval with CLI token (403, ok).
Probe files deleted; git status clean.
