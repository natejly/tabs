## QF-E1: owner token, pairing codes and webhooks

Fixes all seven findings from the sec-4 and sec-5 audits (sec-4-01, 03, 04, 05, 08, 09 and sec-5-07). None were left out.

### sec-4-01 (high): a Bot's shell could mint an owner pairing code with `tabs pair --owner`
- **Was wrong:** the `tabs` command read the real owner token from `server.json`. Any Bot or coding shell can run `tabs`, so it could mint a working owner code, approve floor cards and change trust settings.
- **Fix:** the command now has its own token in `cli.json` (0600). The server maps it to an owner principal with `via: 'cli'` (`CLI_VIA`), which the existing owner-grant-device rules already treat as weaker (no secrets codes, not "direct", audit-stamped).
  - A pairing code minted with the command token is inert until the owner approves it in the app. It redeems as a wrong code until then. The app shows a native Approve/Deny dialog (default Deny), driven by a new `pairrequest` SSE event that carries no code. Approval is `POST /api/devices/pair/requests/:id`, owner token only; the command token and owner-grant devices are refused.
  - Approving a card is refused for the command token at the single root, `Approvals.resolve` (so plan, prompt and every other route that settles a card is covered). Deny is still allowed. `makeRule` and `PUT /api/settings` trust fields are refused for it as well.
  - Bot exec environments already drop every `*TOKEN*` variable (`childEnv`, the daemon's `scrubEnv`). Tests now pin `TABS_TOKEN`, `TABS_CLI_TOKEN`, `BOATHOUSE_*`. The shell policy treats `cli.json` like `server.json` (`touchesOwnerData`, secret-file samples), and the context-panel redactor knows the token.
- **Tests:** `server/src/clitoken.test.ts` (inert code, command cannot approve, replaced and denied requests, card/rule/settings refusals, owner token still approves, policy and env); `daemon/src/tabs/tabs.test.ts`.

### sec-4-03 (medium): flooding exhausted the global webhook ceiling
- **Was wrong:** `global.hit` ran before the per-source limit and the secret check, so one source's 300 requests a minute starved every real sender.
- **Fix:** new `routines/hookgate.ts` (`admit`) checks in order: switch, per-source limit, routine and secret, then the global ceiling, then the routine's own windows. Unknown or wrong-key requests never count against the global window.
- **Test:** `webhooks.test.ts` "sec-4-03" (20 hostile sources, 600 requests, then the real sender still gets 202; the global ceiling still holds for keyed traffic).

### sec-4-04 (low): rejected-webhook audit rows scaled with request count
- **Fix:** every rejection reason (not_found, too_large, bad_signature, rate_limited, dropped) is counted per source and written as one `webhook_rejected` row per source per minute, with a count and a reason breakdown (`flushRejects`, unref'd timer, 1000-source cap then one shared row).
- **Test:** `webhooks.test.ts` "A36" (400 hostile requests, 0 rows until flush, then 1 row with count 400).

### sec-4-05 (low): the CLI trusted a public data-root id before sending its token
- **Fix:** `GET /health?proof=<nonce>` (loopback only) answers HMAC(command token, nonce). `connect()` sends nothing until the answer verifies and the data-root id matches. The owner token is never read by the command.
- **Tests:** `tabs.test.ts` (squatter echoing the public id, wrong key, wrong root, no token fallback to `server.json`; the challenge carries no Authorization); `clitoken.test.ts` (proof is keyed on the command token, absent through a proxy and for oversized nonces).

### sec-4-08 (low): the delivery log rewrote up to 3 MB per request
- **Fix:** deliveries are appended to `webhook-log/<routine>.jsonl`; the file rotates to `.1` at 512 KB; a logged body is capped at 8 KB. The old in-document log moves over on the next delivery. The noisy-entry cap is kept at read time.
- **Test:** `hookrules.test.ts` "sec-4-08" (append only, bounded size over 700 deliveries, legacy log migrated, hostile id stays inside the folder).

### sec-4-09 (low): clientKey trusted the first X-Forwarded-For entry
- **Fix:** X-Forwarded-For is read only when the TCP peer is a configured proxy (default: loopback, i.e. the local tailscaled; `BOATHOUSE_TRUSTED_PROXIES` overrides, empty means none). It is read from the right, skipping proxy addresses, and only if the entry is a real IP address.
- **Tests:** `auth.test.ts` and `webhooks.test.ts` "sec-4-09" (rotating the front of the header does not change the bucket).

### sec-5-07 (low): held-webhook replay skipped the key check, rate limits and allowWebhooks
- **Fix:** `replayHeld` calls the same `admit` as the live route (source `replay`), then the same `deliver` tail. The relay must send `k` in each item's query; it is stripped before logging or templating. Items the limits refuse come back `rate_limited`.
- **Test:** `hookrules.test.ts` "sec-5-07" (switch off, missing, wrong, truncated, upper-cased and padded secrets, unknown routine, minute window, `k` absent from log and prompt).

### What the QA round should check
- On a real Mac: run `tabs pair`, `tabs up` and `tabs serve --pair`, see the Approve/Deny dialog in the app, confirm the code works only after Approve and that Deny kills it. The dialog (`desktop/src/main/pairing.ts`, `events.ts`) is device-untested; Electron was not run.
- First launch after update: the server creates `cli.json`; an already-running old server has none, so `tabs` says to restart Tabs.
- `tabs` against a server on another port or data root still works (proof is per data root).
- Behind `tailscale serve`/funnel: webhook limits still separate clients (header read from the right). Tailscaled's header behaviour was not verified here.
- Behaviour changes to know: an oversize `Content-Length` with a wrong secret is now a 404, not a 413; replay with the same relay is limited to 30 items a minute per source.
- Known leftovers: a deleted routine leaves its `webhook-log` file behind (bounded at 1 MB); `tabs thread start --option` and other owner-only routes still work with the command token (outside this package).

### Adversarial review round (applied after the first push)
- **Command token keeps owner power (sec-4-01):** new `denyCli` (auth.ts) beside `denyNonOwner`. The command token is now refused on `POST/PATCH /api/agents` trust fields (skipPermissions, autonomy, autoMode, allowTools, approvalModes, ...), `POST /api/claude-code/sessions` with mode `skip` or `act`, and on a folder the owner has not approved (`addRepo(..., existingOnly)`), `PATCH /sessions/:id/mode` to skip/act, `POST /api/claude-code/repos` and `PUT /api/claude-code/config`. Test: `clitoken.test.ts` "the command token cannot raise a Bot or a session". Side effect: `tabs .` and `tabs thread start <new dir>` now need the folder added in the app first (the error says so). A start on a linked peer computer (`machineId` of a peer) is not covered.
- **Pair approval not bound to what the owner ran (sec-4-01):** a three-digit request number, random and not part of the code, is printed by the command and shown in the app's dialog. A pending command request is never replaced (409 "already waiting"); a denied request blocks a new ask for 10 s, so the dialog cannot be spammed. Tests: `clitoken.test.ts` (waiting request, denied gap), `pairrequest.test.ts`.
- **Relayable identity challenge (sec-4-05):** the HMAC now includes the server's own socket local port; the client uses the port of the URL it dialed. Tests: `tabs.test.ts` relay squatter on another port is rejected; `clitoken.test.ts` proof differs by port.
- **Headless pairing (sec-4-01):** `tabs pair approve|deny <number>` answers a request with the owner token (`TABS_TOKEN`), which the command's own token cannot do. The command output and `docs/cli.md` say so. Test: `tabs.test.ts` refuses without the owner token.
- **Minor, done:** shell policy now flags `cl*.json`, `c?i.json`, `[cs]*.json`, `'cli'+'.json'`, `c''li.json` (a bare `*.json` is not flagged: the data folder itself is caught by its path). Dialog label is flattened to one plain line without quotes or line breaks (`pairtext.ts`). The desktop reads the waiting request when its event stream (re)connects, so a missed one-shot event no longer leaves an inert code; each request is asked once. Webhook: wrong-key requests are limited on their own window, so 30 bad requests from the shared `loopback` key no longer lock out keyed senders; the per-source window is capped at 5000 entries (oldest dropped); replay skips the per-source cap for keyed items (the routine's 60 a minute and the global window still apply; refused items come back `rate_limited`). Test: `hookrules.test.ts` "sec-4-03 ... shared source".
- **Not done:** X-Forwarded-For from a local process can still be set freely (a Bot shell can rotate its own bucket); memory is bounded now, the rotation is not stopped. Whether tailscaled appends its own entry is still unverified. `routeclass.test.ts` fails the same way on the base (workflow files, manual-order).

Checks: server, daemon and protocol typecheck clean; desktop typecheck has only the two `actions.ts` duplicate-identifier errors already on origin/build. New and touched test files pass; the full server suite shows only failures unrelated to this change (latency, kiro, B12 and others that fail under load or on the base).

QA-prep fix package; adversarial review before merge, full QA round before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

### Adversarial review round 2
- **Command token default-deny (sec-4-01):** `cliMayCall` (auth.ts) plus one check in the `/api/*` middleware in http.ts: the command token gets 403 on every non-GET route that is not on a short allowlist of what `tabs` calls (pair start, bind PUT, coding session start/send/interrupt/question/model/PATCH, repos and config (still refused per route unless the folder is approved), workflows store/signal, boathouse-browser setup/open, tabscli reclaim/feedback, themes environment, approval resolve (the root still refuses any approve), events ticket). `POST /api/resume`, `/api/code-mcp/*`, `/api/pkgs/*`, `/api/skills/install`, `/api/apps/*`, `/api/mesh/*`, `PUT /api/settings`, agent edits and the rest are closed in one place. Per-route `denyCli` stays for the allowed routes. Side effect: `tabs` can no longer edit Bots or settings.
- **Test:** `clitoken.test.ts` "default deny" walks `app.routes` (over 100 non-GET `/api` routes), calls each one outside the allowlist with the command token and asserts 403. With the middleware disabled it fails (resume, stop-all, agents create return 200/201); with it, it passes.
- **Minor, done:** `tabs thread start` with no `--mode` starts at Ask for the command token (trusted repos no longer start at Act). Webhook window: at 5000 keys new sources share one overflow bucket instead of evicting old ones, so forged sources cannot reset a real sender's counter (test in `hookrules.test.ts`). `tabs doctor` checks `cli.json` permissions like `server.json`.
- **Minor, not done:** requiring `tailscale-user-login` for the forwarded-for header would not help, since a local process can forge that header just as freely as X-Forwarded-For (a local process stays able to pick its own rate-limit bucket; the damage is bounded by the global ceiling and the overflow bucket). `routeclass.test.ts` failures (workflows/files, sessions/manual-order) are on the base. The native Approve dialog being clickable by a Bot with desktop control is the floor of the design: desktop control is its own approval-gated capability, noted for QA.

### Adversarial review round 3 (after merging origin/build)
- **Merge:** origin/build merged in (no rebase). Conflicts in hooks.ts, hookrules.ts/.test.ts and tabs.test.ts: build made webhook secrets references read at use (`hookSecret`, async). `deliver` and `replayHeld` are now async and read the secret once, then run through the same gate as before. Both sets of tests kept.
- **Command token reads are an allowlist (sec-4-01):** `cliMayCall` no longer lets every GET/HEAD through. Only what `tabs` itself reads is listed (tabscli info/db/trace/feedback/usage, health summary, bind, agents, themes environment, browser setup, usage limits/range, coding summary/default-engine/config/sessions, workflows view/runs/store). `GET /api/routines/:id/webhook`, `/webhook/config`, `/webhook/deliveries`, `/api/devices/phone`, `/api/settings` and every GET nobody named give 403. HEAD is judged as GET. The `/api/*` middleware also refuses a path that is not the normalized one the router will use (dot segments, encoded slashes), so a crafted raw path cannot be judged as one route and routed as another.
- **PUT /api/bind removed from the allowlist:** opening a tailnet listener is an app action. `tabs up`/`tabs serve --tailscale` turn a 403 into a message saying so. Workflow run start/cancel/signal stay allowed; answering a run's question and resuming are not (a person's call).
- **routeclass.test.ts:** the failures came from the base merge: C9 #1772 added `workflows/files/:file` (PUT, DELETE, check) and C5 #1758 added `sessions/manual-order`; sourcecontrol token/check routes were also unclassified. Workflow definition files are code that runs, so all five `/api/workflows/files` routes are now owner-only (`denyNonOwner`, were `denyNonApp`); manual-order and sourcecontrol are owner (already gated). The table now passes.
- **Tests:** `clitoken.test.ts` "sec-4-01: the command token reads only an allowlist" (403 on the secret-bearing GETs and HEAD, owner still 200, walks every GET `/api` route outside the allowlist, raw unnormalized paths, PUT /api/bind). Fails with GET allow-all restored, passes now. Server and daemon typecheck clean; touched server tests (clitoken, routeclass, auth, pairrequest, routines, workflows, sourcecontrol) and daemon tabs.test.ts pass.
- **Not done / for QA:** `tabs workflow answer`/`resume` now say 403 for the command token (use the app or the owner token). `GET /api/agents` stays readable (the command needs it to find the main Bot).

## Round 4 (review: /events bypass)
- The command token's allowlist lived only in the /api/* middleware. Closed the class: the /events middleware and the auth middleware on plugin routes outside /api now refuse the command token (403); POST /api/events/ticket removed from the allowlist. Test in clitoken.test.ts walks the non-/api routes too.
