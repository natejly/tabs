# sec-5: Remote access and phones (read-only review)

Snapshot: /Users/natejly/Desktop/personal-agent/wt.noindex/qa-read at c097eee6255e813d75991559adf86019947834d7. Paths below are relative to `packages/`.
Scope read: #1565, #1625, #1617, #1631, #1674, #1533/#1544/#1642/#1629/#1657 (phone routes), #1750, #1711, #1724, #1729, #1721, plus the SSH-environment plugin they sit beside. Nothing was run or built; every claim below is from reading code.

## Findings

| id | sev | area | title |
|---|---|---|---|
| sec-5-01 | medium | linked servers / phone | A paired phone acts as the owner on a linked server through the relay (Always grant, `sessions` guard, device guard) |
| sec-5-02 | medium | join consent (#1565) | "Run commands and access files" box is pre-ticked for any `*.ts.net` host, including someone else's Funnel host |
| sec-5-03 | medium | environments (#1674) | Route racing sends the device token to whichever extra address answers `/health` first; plain http to any host is accepted |
| sec-5-04 | medium | SSH environments | Pairing through the sshenv relay is refused by `/pair/complete` (feature cannot complete; likely never tried on a real host) |
| sec-5-05 | medium | SSH environments | Anyone on the SSH host can read the pairing code from `ps` and redeem it through the tunnel with a forged `tailscale-user-login` header |
| sec-5-06 | low | phone gate (#1629) | `file/range` and `file/raw` use `ownerOrPhone`, so they ignore "Let a paired phone review code" |
| sec-5-07 | low | webhooks (#1750) | Held-webhook replay never checks the `k` secret, stores and logs it, can put it in the prompt, and skips the rate limits |
| sec-5-08 | low | settings (#1724) | `autoUpdateProviders` and `providerUpdateChecks` are not in the device-restricted settings list |
| sec-5-09 | low | devices | A device chooses its own `platform` at pairing, and `ios` is what grants phone powers |
| sec-5-10 | low | http (#1625) | JSON body cap applies only when the content type contains "json"; uploads have no cap |
| sec-5-11 | low | misc routes | Ungated reads and unbounded writes by any paired device: host pressure, Live Activity tokens/config, lease |
| sec-5-12 | low | bridge (#1617) | Machine `auth_failure` audit limiter is per claimed machine id, so rotating ids floods the audit log |
| sec-5-13 | low | shell scrollback (#1631) | Terminal output now persisted in clear to disk, kept 24 h after a restart, no redaction |
| sec-5-14 | nit | live activity (#1721) | Bot name and phase go to Apple in the push, against the "no names" rule used for the ntfy ping |
| sec-5-15 | nit | updater (#1724) | Feed points at `natejly/boathouse` while the release page and the repo are `natejly/tabs` (unsure) |

## Details

### sec-5-01 medium: phone through the relay becomes the owner on the linked server
- Where: `server/src/plugins/claude-code/routes.peers.ts:23-24` (`ownedElsewhere`) and `:70-76` (`/peers/:id/relay/*`); `server/src/plugins/claude-code/peers.ts:176-198` (`relay`, forwards the body and the link's owner-grant token); receiving side `server/src/http.ts:432-436`, `server/src/approvals.ts:607,623-632`, `server/src/plugins/claude-code/routes.sessions.ts:218-224`.
- Scenario: the owner has a linked server (owner-grant token). A paired iPhone (platform `ios`) POSTs `/api/approvals/<id>/resolve` with `resolution: "always"` through `/api/claude-code/peers/<id>/relay/...`, or POSTs `/sessions/<peer session>/send` with `sessions: [...]`/`files: [...]`. On this server both are the phone's: "Always" from a device is downgraded to allow-once with no standing grant (`approvals.ts:626,632`), and `send` with `sessions` is refused for a non-owner (`routes.sessions.ts:220`). On the peer the request arrives with the link token, which resolves to an owner principal, so `by === 'owner'`: the Always becomes a standing grant (`alwaysByOwner`), `deviceGuard` (the "plan too long for a phone" refusal, `approvals.ts:607`) is skipped, and the `sessions` attach guard never runs. A lost or stolen phone therefore gets stronger approval powers on the peer than on the home server.
- Fix: in the relay handlers, when the caller is a device (not owner), refuse or rewrite: for `approvals/*/resolve` map `always`/`always-chat` to `allow-once`; for `send` reject bodies with `sessions`. Smallest form: one check in `relay` callers that parses the JSON body for device principals before forwarding. (Alternative: forward a header the peer honours only on owner-grant tokens, `x-bh-by: device`, and make `approvals.resolve` take `by='device'` from it.)

### sec-5-02 medium: consent checkbox pre-ticked for any `*.ts.net` name
- Where: `desktop/src/main/pairing.ts:67` (`tailnetUrl`) and `:76` (`checkboxChecked: nodes.every(tailnetUrl)`).
- Scenario: `.endsWith('.ts.net')` is true for every Tailscale name, including Funnel hosts anyone can publish on the open internet (`x.tailnet-1234.ts.net`). An attacker sends a `boathouse://join?...` link to their own Funnel host. The dialog shows the origin, the checkbox is already ticked, and "Cancel" is the default button, but one click on Join gives that server credentials to run commands and read/write files on the Mac (the dialog's own wording). The intent in the code comment is "off unless every server is on your Tailscale network".
- Fix: pre-tick only for `100.64.0.0/10` literals (`isTailnetBindHost`), or for names that match the user's own tailnet suffix from `tailscale status`; otherwise leave unticked.
- Unsure: whether the owner would ever click Join on a link they did not make; the dialog does warn.

### sec-5-03 medium: route racing hands the token to an unverified address
- Where: `desktop/src/main/connection.ts:13-22` (`raceRoutes`, probes with no token and treats any 2xx on `/health` as up), `desktop/src/main/server.ts:198-204` (`pickHomeRoute` replaces `remote.url` with `best`, token unchanged), `desktop/src/main/backends.ts:82-97` (`cleanRoutes` accepts any http or https URL; no plain-http rule, unlike `isPairableUrl`).
- Scenario: the owner saves a LAN address as an extra route (`http://192.168.1.20:4000`). On another network (cafe Wi-Fi, hotel) that address belongs to someone else. They answer `GET /health` with 200 quickly; it wins the race (a faster route beats the preferred one by more than 50 ms), and the app then sends the paired device token (owner-grant when paired that way) in every request to that host, over plain http. The same applies to any http route to a host the owner does not control. There is no check that the route is the same server (the `/health` identity fields are loopback-only, `http.ts:152`).
- Fix: apply `isPairableUrl` to routes in `cleanRoutes` (https anywhere, http only loopback or 100.64/10); before switching, probe the candidate with the token (`/api/devices/me`, which a stranger cannot answer 200 to) and require the same `deviceId` as the primary.

### sec-5-04 medium: SSH-environment pairing cannot get through its own relay
- Where: `server/src/plugins/sshenv/tunnel.ts:10-15` (relay adds `x-forwarded-for`), `server/src/auth.ts:32-36` (`isLoopback` is false when that header is present), `server/src/plugins/devices/index.ts:144-146` (`/pair/complete` needs loopback, tailnet socket, or `tailscale-user-login`), `daemon/src/join.ts:55` (the daemon sends none of those), `server/src/plugins/sshenv/index.ts:78-80`.
- Scenario: provisioning runs `boathouse-daemon join http://127.0.0.1:<port> <code>` on the host. The request reaches the server from the relay with `x-forwarded-for: 10.255.255.254`: not loopback, not 100.64/10, no Tailscale header, so `/pair/complete` answers 403 "Pair from the same computer or over Tailscale." and the add ends in "The host could not join this server". The tests use a fake and never hit the real gate (`sshenv.test.ts:63-65` only checks the header is added). Fails closed, so this is a functional bug, but the obvious workaround ("trust the relay") must not reopen sec-5-05.
- Fix: have the relay add a per-run secret header (for example `x-bh-relay: <random>` known to the sshenv plugin) and let `/pair/complete` accept it as "came through our own tunnel"; keep the code requirement.

### sec-5-05 medium: co-tenant on the SSH host can steal the pairing code
- Where: `server/src/plugins/sshenv/index.ts:78-80` (code in the remote command line), `server/src/plugins/sshenv/tunnel.ts:15` (relay spreads all client headers, including `tailscale-user-login`), `server/src/auth.ts:45-48` (`tailscaleLogin` trusts that header from any loopback socket, and the relay's socket is loopback), `server/src/plugins/devices/index.ts:144-146`.
- Scenario: on a shared host (lab server, shared dev box) another unix user runs `ps aux` while provisioning is running (up to 90 s) and sees `join http://127.0.0.1:47xxx 123456 ...` with both the port and the code. They POST to that loopback port with `tailscale-user-login: x`; the relay forwards the header, `login` is truthy, the gate in `/pair/complete` opens, and the code redeems into an unscoped device token for this server, with a `platform` of their choosing (see sec-5-09). Because of sec-5-04 the legitimate daemon never uses the code, so it stays valid for the 5 minutes. They then have a paired device on the owner's Mac server (chat-level controls, and phone powers if they claim `ios`). Needs a hostile local user on the SSH host; unsure how often that applies.
- Fix: relay deletes `tailscale-user-login`, `forwarded` and `x-forwarded-*` from client headers before adding its own; deliver the code to the remote daemon on stdin or in a 0600 file, not argv; mint the code with a `scope` or at least `by` so it is not a full device.

### sec-5-06 low: two file routes ignore the phone review switch
- Where: `server/src/plugins/claude-code/viewroutes.ts:134` (`file/range`) and `:140` (`file/raw`), against `:109` and `:127` which use `ownerOrReviewPhone`; `ownerphone.ts:16-20`.
- Scenario: "Let a paired phone review code" is off (default). A paired iPhone calls `GET /sessions/<id>/file/range?path=src/app.ts&offset=0` and `GET .../file/raw?path=<image or media>` and gets the file content, while `file` and `diff` return 403. Secret paths are still refused (`resolveIn`/`secretReason`), and the phone can already send prompts to the session, so the gain is limited; the gate is simply inconsistent.
- Fix: use `ownerOrReviewPhone(ctx, c)` on both routes.

### sec-5-07 low: held-webhook replay skips the secret check
- Where: `server/src/plugins/routines/hookrules.ts:190-199` (`replayHeld`), `server/src/plugins/routines/index.ts:137-143`, versus live path `server/src/hooks.ts:70-75`.
- Scenario: a relay buffers deliveries while the Mac is off and later POSTs them with the owner token. The live route verifies `?k=` against `webhookDigest` and strips `k` from the query; replay does neither. (1) Anything the relay accepted is trusted without the secret unless an HMAC secret is set. (2) `query` is passed through with `k` inside it; `logDelivery` stores it (`hookrules.ts:142`, visible in the Deliveries dialog) and a template using `{{query.k}}` or `{{request}}` puts the webhook secret into the prompt. (3) Replay bypasses `perMin`, `perHour`, global and per-IP limits and the `allowWebhooks` check; up to 200 items per call can start model runs through `admit`. Off by default (`holdWebhooks`), owner-token only.
- Fix: in `replayHeld`, require `sha256(h.query.k)` to equal `r.webhookDigest`, delete `k`, and require `allowWebhooks`; apply the per-routine minute and hour windows.

### sec-5-08 low: new core settings can be changed by any paired device
- Where: `server/src/http.ts:467` (device-restricted list) versus `server/src/settings.ts:127-128` and `server/src/plugins/providerupdates/service.ts:99-113`.
- Scenario: `holdWebhooks` was added to the list in the same release, but `autoUpdateProviders` and `providerUpdateChecks` were not. A paired phone or other unscoped device PUTs `/api/settings` with `autoUpdateProviders: true`; the server then runs `npm i -g`, `brew upgrade` or the CLI's own update for Claude Code, Codex, Cursor and Grok unattended (releases at least a day old), with no owner action. It can also set `providerUpdateChecks: false` to hide advisories. Commands are fixed and come from official packages, so impact is limited to an unwanted install or update.
- Fix: add both keys to the list at `http.ts:467`.

### sec-5-09 low: `platform` is client-asserted
- Where: `server/src/plugins/devices/index.ts:133,172` (`completeBody` takes `platform`, stored as is), consumed by `plugins/claude-code/ownerphone.ts:8` and `auth.ts:117-122` (`denyNonApp`).
- Scenario: anything that holds a device code (for example the SSH host in sec-5-05, or a Chrome side-panel pairing) can say `platform: "ios"` and gets every route `ownerOrPhone` opens: send, steer, interrupt, model, attachments, approvals resolve, thinking text. The comment that "other device tokens (the side panel) stay out" rests on the pairing client being honest.
- Fix: let the minting side fix the platform class (`pair/start` carries `platform`; mint with `ios` only from the phone QR), and ignore the redeemer's claim for gating.

### sec-5-10 low: body cap and upload limits are bypassable by content type
- Where: `server/src/http.ts:148-149`.
- Scenario: the 64 MB cap runs only when the Content-Type contains "json". An authenticated device sends `Content-Type: text/plain` with a huge JSON body to a route that does `c.req.json()` (which ignores the type) and the server buffers it. Uploads stream to disk with no cap by design (comment). Needs a valid token, so it is a resource-exhaustion issue only.
- Fix: apply `bodyLimit` to every non-multipart `/api/*` request, not just JSON ones, and add a per-file cap on the streaming upload routes.

### sec-5-11 low: routes any paired device can read or fill
- `server/src/plugins/health/index.ts:98`: `GET /api/health/pressure` has no owner check; it returns coding-session titles (120 chars), pids and process memory for every computer. `:105` `POST /api/health/lease` accepts unlimited scope strings (each call is an O(n) map scan, `background.ts:30`).
- `server/src/plugins/liveactivity/index.ts:61-67`: any device can PUT or DELETE a Live Activity token for any `agentId` (no check that the agent exists, so rows grow without bound), and GET the APNs team id, key id and bundle id. A device holding its own valid push token for the owner's app would receive Bot name and phase pushes.
- Fix: `denyNonOwner` (or `ownerOrPhone`) on pressure; validate `agentId` against `ctx.agents` and cap rows on the token routes; cap `scopes` string length and map size.

### sec-5-12 low: audit flood limiter keyed on attacker-chosen id
- Where: `server/src/bridge.ts:573-584`.
- Scenario: the `/uc` auth failure audit is limited to one line a minute per `x-machine-id`, but the id is whatever the unauthenticated caller sends, and the map is cleared at 1000 entries. A peer on the tailnet (or via sec-5-05's tunnel) sending a fresh id each request still writes one audit row per request.
- Fix: add a global one-per-second cap (or per source address) on top of the per-id limit.

### sec-5-13 low: terminal scrollback persisted unredacted
- Where: `server/src/plugins/claude-code/shell.ts` (`saveShell`, `restoreAll`, `KEEP_RESTORED_MS`) as added by #1631.
- Scenario: whatever a terminal printed (tokens from `env`, `cat .env`, pasted keys) is written in clear to `<dataRoot>/shells/<id>.json` (0600, dir 0700) after every output burst and reloaded for 24 h after a restart; a server crash leaves files for sessions that no longer exist until the next sweep. Files are owner-only, so exposure is backups, disk images and data-root copies. `restoreAll` also spreads unvalidated JSON fields (`...d`) into the shell record, which matters only if something else can write that directory.
- Fix: run saved text through `redactSecrets` as the log and webhook paths do; pick fields explicitly in `restoreAll`; delete files at session delete and at boot for sessions that are gone.

### sec-5-14 nit: names in the Live Activity push
- `server/src/plugins/liveactivity/apns.ts:31-35`: `content-state` carries the Bot name, phase and headline to Apple. The ntfy path (`devices/index.ts:101-102`) deliberately sends neither names nor text. Plugin is off by default and says so in its description; consider a generic name option.

### sec-5-15 nit: update feed repo name (unsure)
- `desktop/src/main/updater.ts:43` uses `owner: 'natejly', repo: 'boathouse'` while `RELEASES` (`updaterLogic.ts`) and `MANIFEST_URL` (`providerupdates/index.ts:21`) use `natejly/tabs`. If the repo was renamed, updates work only through GitHub's redirect and the token's reach; if someone later creates a repo with the old name under another owner they cannot, but a rename back would break updates. Confirm which repo ships releases. Also `docs/cli-manifest.json` is fetched unsigned from `main`; it only drives advisory text and `updateRequired` badges (`compat.ts`), never a command.

## Checked, no finding
- `/api/ssh/*` routes: `ownerDirect` plus the off-by-default `enabled` gate; askpass is loopback plus one-run secret; hosts and users validated and placed after `--`; remote strings quoted with `shq`.
- Phone media, tool-image and attachment reads: name regexes are strict (`toolimages.ts:14`, `sendmedia.ts`), files are served with nosniff and a sandbox CSP.
- `PHONE_SESSION_PATH` and `PHONE_APPROVAL_PATH` anchor and exclude `/`; a `%2e%2e` segment could shift the peer path by one level but only to non-sensitive `/api/*` routes with a fixed suffix (not worth a finding).
- `browserGuard` (#1625): host regex is anchored; `*.ts.net` Host cannot be pointed at 127.0.0.1 by an attacker; blind cross-site POSTs without a bearer are refused.
- Phone Bot-browser and device-panel gates (`phonegate.ts`, `devicepanel/routes.ts:37-45`): default off, `ownerOrPhone` applied after the setting, input schemas bounded.
- Live Activity APNs key is sealed at rest, config write is `denyNonOwner`.
- CLI install and update (`providerupdates`): argv and scripts are constants from `catalog.ts`; route group is `ownerOnly`.
- Join link parsing (`protocol/src/joinlink.ts`): plain http limited to loopback and 100.64/10, code format checked, 16 node cap.
