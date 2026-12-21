## QF-F1: Remote, relay and phone routes on the server

Fixes all fourteen findings from the sec-5, sec-9 and sec-2 audits that were assigned to this package. None were left out.

### sec-5-01 (medium): a paired phone acted as the owner on a linked server
- **Was wrong:** a linked server holds an owner-grant token for the other server. The relay forwarded a phone's request with that token, so the linked server saw the owner: "Always" became a standing grant, the "plan too long for a phone" guard was skipped and the `sessions` attach guard never ran.
- **Fix:** `relay()` marks every request whose caller is not the owner with `x-tabs-relayed-phone`. The receiving server maps a link token that carries the mark to its own device principal (`kind: 'device'`, the link's device id, `platform: 'ios'`, the link's scope), never the owner (`relayedAsPhone` in `auth.ts`, applied at all three places the server authenticates a request). Any value of the mark counts (fail closed). A client cannot send the mark itself: the relay builds its own headers, and the SSH relay strips `x-tabs-*`. `ownerOrPhone` accepts that principal only if its device row exists and is not revoked.
- **Test:** `plugins/devices/qff1.test.ts` (link token with and without the mark through a real server; the mapping function; the phone and owner checks), `plugins/claude-code/peers.relayphone.test.ts` (the home side sets the mark for a device, not for the owner, and ignores one a client sends).

### sec-5-02 (low): the Join checkbox was pre-ticked for any `*.ts.net` host
- **Fix:** `joinPrompt()` in `desktop/src/main/pairing.ts` always starts unticked. `tailnetUrl` is gone.
- **Test:** `desktop/src/main/qff1.test.ts` (reads the source: Electron cannot be imported in a unit test).

### sec-5-03 (low): route racing sent the device token to whichever address answered `/health` first
- **Fix:** three layers.
  - `cleanRoutes` applies the pairing rule: https anywhere, plain http only to this computer or a Tailscale address (100.64.0.0/10). `.ts.net` names are not special.
  - `pickHomeRoute` never races a saved address that breaks that rule.
  - Before an address can win, `verifyDevice` asks it for `GET /device-proof?k=<12 hex of sha256(token)>&nonce=<random>`. The server answers HMAC-SHA256 keyed on the whole hash, which only the token's holder and the server that issued it know, so the stranger on a saved LAN address cannot answer and nothing sent can be turned into the answer. The new route is in the devices plugin (`publicRoutes`), answers only for live (not revoked, not expired) device rows and takes 12 hex characters plus a 16 to 64 character hex nonce. QF-E1's `/health?proof=` (PR #1769, still open) is keyed on the command token and loopback only, so it cannot serve a remote route; this is a separate route and does not touch that line.
- **Tests:** `desktop/src/main/connection.test.ts` (route rule, proof accepted, wrong server, 404, echo, thrown error, a faster stranger skipped); `plugins/devices/qff1.test.ts` (the route: right answer, unknown prefix, bad input, revoked row).

### sec-5-04 (medium): SSH environment pairing was refused by `/pair/complete`
- **Was wrong:** the relay adds `x-forwarded-for`, so the daemon's request was not loopback, not tailnet and had no Tailscale login: 403, and the add always ended in "The host could not join this server".
- **Fix:** the SSH relay adds a per-process secret header (`x-tabs-relay`, random, never leaves the server process). `/pair/complete` opens for a request that carries it only while the live code was minted for the SSH setup (`mintPairCode`, `Pairing.relayLive()`). The code is still required and rate limited.
- **Test:** `qff1.test.ts` runs the real relay in front of a real server: the SSH code redeems through it; a normal code, a guessed mark, a straight-to-server request with a guessed mark and a wrong code are all refused.

### sec-5-05 (low): a co-tenant on the SSH host could forge `tailscale-user-login` and read the code from `ps`
- **Fix:** the relay drops `tailscale-*`, `x-forwarded-*`, `forwarded`, `x-real-ip`, `via` and `x-tabs-*` from what a client sent before adding its own (the Tailscale header stays trusted only from `tailscale serve` on loopback, which is not the relay). The pairing code no longer goes in a command line: `joinCommand()` reads it from ssh's stdin into `BH_JOIN_CODE`, and `boathouse-daemon join <url>` takes the code from that variable (`parseTargets`).
- **Tests:** `qff1.test.ts` (forwarded headers, the spoofed login through a relay, the relay's own mark replaced), `sshenv.test.ts` (runs the join command under `sh` with a fake daemon: no code in either call's arguments, both attempts see it in the environment), `daemon/src/join.test.ts`.

### sec-5-06 = sec-9-04 (medium): `file/range` and `file/raw` ignored "Let a paired phone review code"
- **Fix:** both use `ownerOrReviewPhone`, like `file`, `files`, diff and commits.
- **Test:** `plugins/claude-code/phonefiles.test.ts` (owner, phone with the switch off and on, a non-phone device, for `file`, `file/range`, `file/raw`).

### sec-5-08 (low): `autoUpdateProviders` and `providerUpdateChecks` were changeable by any paired device
- **Fix:** both added to the device-restricted list in `PUT /api/settings`.
- **Test:** `qff1.test.ts` (a device gets 403 for each; the owner can).

### sec-5-09 (low): a device's platform was whatever it said at pairing
- **Fix:** `ios` is what grants phone powers, so a code now has to be minted as a phone code (`phone: true` on `pair/start`) before it can create one; `/pair/complete` answers 403 for an `ios` claim on any other code and does not spend the code. The desktop's Settings > Devices code and the "Add a phone" QR set it, and so does `pnpm pair --phone`. Codes from `pnpm pair` without the flag, the daemon, the SSH setup and link codes cannot make a phone. The other platform names are display labels that grant nothing beyond `denyNonApp`'s existing list (see "Not changed").
- **Test:** `qff1.test.ts`; the existing pairing tests now mint phone codes where they pair an iPhone (`phone: true`).

### sec-5-10 (low): the body cap applied only to JSON content types
- **Fix:** every `/api/*` body is capped at 64 MB except `multipart/form-data` (streamed to disk), which has a 2 GiB ceiling inside `readUpload`.
- **Tests:** `qff1.test.ts` (a 65 MB body under four content types is refused with 413), `files/upload.stream.test.ts` (an upload past the ceiling leaves no temp file).

### sec-5-11 (low): ungated reads and unbounded writes
- **Fix:** host pressure and leases need an app client (`denyNonApp`: owner or a paired phone or computer app, not the web side panel or a bridge). Lease scopes are capped at 500 live names. Live Activity token routes and the config read need an app client, the Bot must exist, and rows are capped at 200.
- **Test:** `qff1.test.ts`.

### sec-5-12 (low): the machine `auth_failure` limiter was keyed on the caller's own id
- **Fix:** one audit line per id per minute stays, and each source address gets at most five a minute.
- **Test:** `qff1.test.ts` (100 fresh ids from one address write at most five rows; one id still writes once a minute).

### sec-5-14 (nit): the Live Activity push carried the Bot name and phase
- **Fix:** new plugin setting "Hide Bot names and status on the lock screen" (on by default). Hidden, the push carries the name `Tabs`, `running` or `completed`, and "Working" or "Done". The activity still starts and ends. There was no such setting before, so it is new, in the plugin's own settings.
- **Tests:** `liveactivity.test.ts` (body with and without; `onAgent` follows the setting).

### sec-5-15 (nit): the update feed named another repo
- **Fix:** the feed (`updater.ts`) and `electron-builder.config.mjs` now name `natejly/tabs`, the repository the releases page and the CLI manifest already use.
- **Test:** `desktop/src/main/qff1.test.ts`.

### sec-2-07 (low): the phone watch socket survived turning "watch" off
- **Fix:** the Browser view feed keeps a per-socket check (`watchPrincipal`) and asks it on every 500 ms tick; a socket that fails is closed with code 4403. The owner's sockets have no check.
- **Tests:** `view.test.ts` (closed once, owner untouched), `phonegate.test.ts` (the check turns false when the switch goes off or the device is revoked).

### Not changed, and limits
- Linked servers that are not updated yet do not understand the relay mark, so they still treat a relayed phone as the owner. Update both ends.
- A server without `/device-proof` is never chosen as a faster route (the primary address keeps working).
- `denyNonApp` still trusts the claimed platform name for the non-phone platforms. It only separates app clients from the web side panel and bridges, so nothing powerful depends on it, but it is a claim.
- sec-5-13 (shell scrollback) and sec-5-07 (webhook replay) belong to other packages (sec-5-07 is QF-E1).

### What the QA round should check
- Pair a real iPhone from Settings > Devices and from the "Add a phone" QR (both now send `phone: true`); pair a computer from `pnpm pair` and the daemon, and try `pnpm pair` with an iPhone (it must say the code cannot pair a phone).
- Link two servers, then answer an approval card for a session on the linked server from the phone with "Always": it must be allow-once on both.
- Add an SSH environment against a real host (the feature had never completed before; the relay mark, the stdin code and `BH_JOIN_CODE` are tested against fakes only).
- Save a LAN route, move networks and check the app stays on the home address; Join dialog: the box is unticked.
- Turn "Let a paired phone watch Bot browsers" off while the phone is watching: the picture stops within a second.

## Round 1

- **Start point:** the WIP snapshot (612ae4430, 44 files) checked against this spec: every file belongs to QF-F1, no stray files. Merged origin/build (5 commits) with no conflicts (sshenv/tunnel.ts merged cleanly).
- **Bug found and fixed (sec-5-10 side effect):** the all-content-types body cap used Hono's `bodyLimit`, which buffers a body with no Content-Length whole before the route runs. That undid the meetings chunk route's own 5 MB early stop (`meetings.test.ts` "chunk route ... caps a body with no Content-Length" read all 40 MB). `http.ts` now uses a streaming cap: Content-Length over 64 MB gives 413 at once; otherwise the body passes through a counter that errors the stream with a 413 past 64 MB. Multipart is still skipped.
- **Tests:** `meetings.test.ts` (existing) is the proof: with the WIP `http.ts` restored it fails (37 run, 1 failed); with the fix it passes. Added a streamed-body case to `qff1.test.ts` (it does not distinguish the two versions; the meetings test does).
- **Suites (through heavy.sh, machine heavily loaded):** typecheck clean for server, desktop, daemon, protocol. Full server suite: 6299 pass, 55 fail, of which about 150 file-level 120 s timeouts and flaky fetch failures came from machine load. Re-running the failing files alone, then the same files on a clean origin/build checkout, left only failures that also fail on build (approval table golden, routeclass, contract, coreimports, stdio creation paths, ownergate maxSessions, browsermcp wiring, delegate owed-wake, and similar) plus the meetings one fixed above. Desktop: 2684 pass, 33 fail (design-tokens, i18n, uiRatchet, shortcuts etc.; BH-3 and i18n drift, none in files this package touches). Daemon: 216 pass, 5 fail (spawn and stall tests, not touched here). Protocol: 222 pass, 0 fail. I did not re-run the desktop and daemon failures on build; they are in areas this package does not change (connection, pairing, server, updater tests pass).
- **Behaviour changes to note:** `pnpm pair` codes need `--phone` to create an iPhone; linked servers not yet updated still treat relayed phones as the owner (both unchanged from above).
- **Left out:** nothing from the spec.

## Round 2

- **Body cap bypass (blocking 1):** `http.ts` skipped the cap for any `multipart/form-data` Content-Type, but JSON routes read `c.req.json()` whatever the type. The exemption now applies only to paths registered with `allowStreamedUpload(path)` (new generic registry in `uploads/multipart.ts`, so `http.ts` names no feature). The files plugin registers `/api/files/upload` and `/api/attachments`, the two routes that call `readUpload`. `/capture` is outside `/api/*`. Files: `http.ts`, `uploads/multipart.ts`, `plugins/files/upload.ts`.
- **E2E (blocking 2):** `e2e/pr/fix-handoff-device-gates.spec.ts` mints its code with `phone: true`. No other e2e file pairs or redeems an iOS code (grep of `e2e/`: one `pair/start`, one `'ios'`).
- **Test:** `plugins/devices/qff1.test.ts`, "a multipart Content-Type on a JSON route does not skip the cap" (POST /api/agents, 66 MB, two spellings of the type, Content-Length and chunked: 413). Proof: with the parent `http.ts` restored it fails (9 pass, 3 fail, the new test among them); with the fix all pass.
- **Minor, not changed:** a PR-body note that relayed phones on a linked server fail the stored-row platform checks (they fail closed); `relayJson` callers without the mark were not audited one by one.
- **Decision:** path registry over a flag set by the helper, because the cap runs before the route.

## Round 3

- **Stale base (blocking 1):** merged origin/build (2548415c6, QF-E1 #1769, QF-D1 #1784 and others) as bedca6416. Four conflicts, all kept both sides: `protocol/src/index.ts` (`PairStartRequest.phone` plus build's `pendingApproval`, `requestId`, `tag`, `CLI_VIA`), `server/src/http.ts` (imports: build's `ensureCliToken`, `appOwner`, `cliMayCall`, `isCli`, `denyCli`, `localPort` plus our `relayedAsPhone`; the unused `bodyLimit` import dropped because the streaming cap replaced it), `devices/index.ts` (`appOwner`, `isCli`, `fromSshRelay`; `pair/start` keeps build's approval flow and passes `{ phone }`), `devices/pairing.ts` (`start(..., scope, kind: { phone?, relay? } = {}, needsApproval = false)`, `cur` holds both `approved` and `phone`/`relay`).
- **Proof (blocking 2):** run after the merge, with `git checkout cdb8159a7 -- packages/server/src/http.ts` (the checkout was allowed this time) and `qff1.test.ts`: 11 pass, 1 fail, the failure being "sec-5-10: a multipart Content-Type on a JSON route does not skip the cap". Restored with `git checkout HEAD -- ...`; tree clean.
- **Verification (blocking 3):** typecheck clean for protocol, server, desktop and daemon. `pnpm test:scoped --no-e2e`: all pass. Devices tests, auth, clitoken, meetings, phonefiles, upload.stream: 131 pass, 0 fail. Full server suite (http.ts and protocol are core): 6526 pass, 59 fail; the failures are the same families as round 1 (approval table golden, B12 retries, latency, prompt budget, coreimports ratchet, snapshot golden, WeakMap rule, delegate, cursor attended-only, creation paths, ownergate maxSessions) in files this package does not touch, plus load flakes (ownergate "Always on a trusted-site card" waitFor timeout). Not re-run on a clean build checkout this round.
- **Left out:** nothing.

## Round 4

- **Command token escape (blocking 1):** `relayedAsPhone` (`auth.ts`) now returns the principal unchanged when `p.via === CLI_VIA`, so `x-tabs-relayed-phone` cannot turn the `tabs` command token into a device principal; `cliMayCall` and `cliRefused` still run. Only a `via` that is a link's device id is mapped. The comment on the function says so.
- **Test:** `plugins/devices/qff1.test.ts`, "the relay mark does not turn the tabs command token into a device (it stays refused)": real `createApp` server with `ensureCliToken`; GET `/api/devices/me`, `/api/settings`, `/events` with the command bearer, with and without the mark: all 403; plus a unit check that `relayedAsPhone` returns the CLI principal as is. Proof: with the parent `auth.ts` restored it fails (12 pass, 1 fail, the new test); with the fix 13 pass.
- **Daemon test (blocking 2), `bridge.reconcile.test.ts` "a daemon restart with a live spawn ends the server-side stream instead of hanging (bootId changed)":** it is in the server package (not the daemon), and the only `bridge.ts` change on this branch is the per-address auth_failure audit limiter, which that test never reaches (no audit sink, no 401). Evidence: it failed three times in a row on this head while the machine was under heavy-slot pressure (6.2 s timeout, test waits 6 s), and the same unchanged head then passed alone (7 of 7) and inside the exact 29-file scoped group (241 pass, 0 fail). A variant of the head with only a logging middleware added passed too, and a run with `bridge.ts` from origin/build passed. I could not make it fail on a clean build under the same load, so the cause is load-timing, not this package: the test has a hard 6 s wall-clock wait. Not changed.
- **Verification:** server typecheck exit 0. `pnpm test:scoped --no-e2e`: server group 240 pass and 1 fail (the test above) on the first run; the identical file list re-run through heavy.sh: 241 pass, 0 fail. Daemon 9/0, desktop 25/0, scripts 12/0.
- **Minor:** documented that the mark applies to every link `via`, not the CLI one. Review 1 and 2 minors stand (PR body notes them).
- **Left out:** nothing else.

## Round 5 (merge round, reviews/QF-F1-merge.md)

- **Merge:** merged origin/build (2b054bbe1 and later) with a merge commit; one conflict, `server/src/http.ts` E22 check. Kept build's `OWNER_SETTINGS_KEYS.some(...)`; added `'autoUpdateProviders'` and `'providerUpdateChecks'` to `OWNER_SETTINGS_KEYS` in `protocol/src/ownerKeys.ts`. A device PUT is still refused and plugins are now refused too (both in `SETTINGS_SAFETY`).
- **Tests:** `plugins/scopeowner.test.ts` asserts both keys are in `OWNER_SETTINGS_KEYS` and `SETTINGS_SAFETY`; `plugins/contract.test.ts` (d) probe list gained the two keys (it compares the probe against `SETTINGS_SAFETY` and failed without them: this is the proof that the list change reaches the guard). The existing `qff1.test.ts` sec-5-08 test (device 403 for each key, owner 200) passes after the merge.
- **Not touched:** QF-M. No QF-F1 behaviour or test dropped. PR text names `OWNER_SETTINGS_KEYS`.

QA-prep fix package; adversarial review before merge, full QA round before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
