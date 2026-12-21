# sec-4: plugins scope guard, device panel (#1584), webhooks (#1592, #1623), tabs CLI (#1690)

Read-only review at c097eee6255e813d75991559adf86019947834d7 (snapshot wt.noindex/qa-read). Nothing was run. Paths are under packages/.

| id | sev | area | title |
|---|---|---|---|
| sec-4-01 | high | tabs CLI | `tabs` reads the owner token itself, so a Bot or coding-agent shell can use it without naming server.json (`tabs pair --owner`) and skip the owner-data floor |
| sec-4-02 | medium | scope guard | plugins-core-01 confirmed: safety-key lists omit keys the HTTP layer treats as owner-only |
| sec-4-03 | medium | webhooks | One client flooding burns the shared global ceiling and 429s every other sender (the #1623 scenario is only half fixed) |
| sec-4-04 | low | webhooks | not_found / too_large / bad_signature rows are still one audit row per request, and audit.jsonl is never pruned |
| sec-4-05 | low | tabs CLI | "Server owns this data root" is a public hash, so any local listener on the port receives the owner token |
| sec-4-06 | low | device panel | readOnly `device_list` on an SSH source runs `brew install` / `pipx install` on the remote Mac with no approval |
| sec-4-07 | low | device panel | Paired-phone input route: no approval, no audit row, any paired iOS device (opt-in) |
| sec-4-08 | low | webhooks | Delivery log rewrites up to 3 MB per request (64 KB x 50 rows) |
| sec-4-09 | low | webhooks | clientKey trusts the first X-Forwarded-For entry; spoofable if the proxy appends (unverified) |

## sec-4-01 (high) tabs CLI is a token-holding deputy for any process of the owner

- `daemon/src/tabs/client.ts:24-31,36-45` (`readToken`, `connect`): the CLI finds the data root itself (`resolveDataRoot`, `~/.boathouse` by default), reads `server.json` and sends the owner bearer to 127.0.0.1:4000. No prompt, no TTY check, no marker that says "this is a Bot's shell".
- The owner-data floor for coding sessions is textual: `server/src/plugins/claude-code/policy.ts:58-75` (`touchesOwnerData`) matches `server.json`, the data root path, `$HOME`/`~`, or an argument that resolves under the root. A command line `tabs pair --owner` contains none of them (grep of policy.ts finds no `tabs` rule).
- `packages/protocol` clishim + `desktop/src/main/index.ts` (`installOnFirstLaunch`) put the shim on PATH (`~/.local/bin/tabs`) on every packaged first launch, so the deputy exists on every install.
- Scenario: a coding session (any engine, including under Skip) or a Bot with a shell is steered by injected page/repo text and runs `tabs pair --owner --json`. `serve.ts:62-67` calls `POST /api/devices/pair/start` with `grant:'owner'` and prints the code and join link. The model reads it from stdout; whoever holds it on the tailnet joins as an owner device ("full control") and can approve floor cards the session could never approve. `tabs up` (default, `serve.ts:109-111`) additionally binds the server to the tailnet IP and mints a code. `tabs thread start --mode ... --option k=v` starts further sessions with arbitrary options, `tabs thread send` steers other sessions, `tabs browser open` navigates a Bot browser, `tabs doctor --fix --force` VACUUMs the live DB, `tabs theme set <file>` restyles every window. All with the owner token the vault floor was meant to keep from the session. Unsure only whether every engine's shell sees the real HOME (Cursor's private HOME would fail to find server.json), but Claude Code and Codex shells do.
- Fix (smallest): (1) in `touchesOwnerData`, treat a command word of `tabs` (and `bin/tabs`, `tabs.mjs`) as owner data (vault floor), including after `;`, `&&`, `|`, `env`, `sh -c`; (2) have the engine launchers export a marker (e.g. `TABS_AGENT_SESSION=1`) and make `connect()` refuse to read server.json when it is set; (3) make `pair --owner` and `up` require a TTY with `[y/N]` (or approve in the app).

## sec-4-02 (medium) plugins-core-01: scope guard lists are shorter than the HTTP owner lists

- `server/src/plugins/scope.ts:20-21`: `SETTINGS_SAFETY = ['halted','autonomy','autonomyOverride','approvalModes','toolPolicy','trustedDomains','autoReview','disabledPlugins','capabilities','agentBox','runOn']`, `AGENT_SAFETY = ['skipPermissions','allowTools','approvalModes','agentBox','runOn']`. Compare `http.ts:37` (`AGENT_OWNER_FIELDS` adds skills, autoMode, autonomy, autonomyOverride, plugins, codeRunsOn, codingEngine, codingModel) and `http.ts:439` (adds customProviders, allowUnsignedPlugins, workflowsEnabled, pluginCatalog, allowWebhooks, holdWebhooks, routineGateScripts, agentSchedules, instanceName, modelOverrides, usageConfig, usageSources, reviewerModel, fallbackModel, loop.*, assistant.danger/decide).
- Verified `agents.ts:111-115`: `patch.autonomy` and `patch.skipPermissions` land in the same state, so `ctx.agents.update(id,{autonomy:'high'})` is the Skip switch and `guard()` (scope.ts:46-57) does not look at it.
- Scenario: any scoped built-in with a code path that forwards model/route input to `ctx.settings.put` or `ctx.agents.update` can set `allowUnsignedPlugins`, `allowWebhooks`, `reviewerModel`, or `autonomy:'high'` with no PluginScopeError. No concrete caller found today (first-party only), so this is a missing backstop, not a live exploit.
- Fix: one shared constant exported from protocol and used by both http.ts and scope.ts. Note `plugins/packages/index.ts:63` legitimately writes `pluginCatalog` from an owner route, so give the guard an explicit per-plugin allow (or keep `pluginCatalog` out of the plugin-side list). Repro test as in the audit (scopewire.test.ts).

## sec-4-03 (medium) global webhook ceiling is burned by one client

- `hooks.ts:62`: `global.hit('all', 300, 60_000, now) || perIp.hit(peer(c), 30, 60_000, now)`. `global.hit` is evaluated first and counts every request, including ones the per-client limit then rejects (webhooks.test.ts:87-88 says so on purpose).
- Scenario: through tailscale funnel/serve, one client sends 300 requests in a minute (about 5 per second, to any id, no secret needed). After the 30th each is 429 by perIp but all still count against `global`; from the 301st request every other sender (the owner's real GitHub/Stripe deliveries) gets 429 until the window rolls, repeatable forever. This is exactly the #1623 QA case ("one flooding must not 429 the other"); only the per-client half was fixed.
- Fix: swap the order, `perIp.hit(...) || global.hit(...)`, so each client can add at most 30/min to the global count.

## sec-4-04 (low) rejected-webhook audit rows still scale with request count

- `hooks.ts:55-56`: only `disabled` (not logged) and `rate_limited` (once per minute per client) are bounded. `not_found`, `too_large`, `bad_signature` log one audit row per request (`audit.log` also appends to audit.jsonl, `audit.ts:~44`). Retention `audit.ts:29-30` prunes the table only at construction (boot), and the jsonl file is never pruned.
- Scenario: unauthenticated caller sends wrong-secret POSTs at the limiter ceiling (up to 300/min across IPs, 30/min per IP): about 430k rows/day and about 80 MB/day of audit.jsonl, until disk fills (a 30-day table prune only runs at restart).
- Fix: route all `webhook_rejected` reasons through the `logged` once-a-minute window (add a count), and prune on a timer or cap audit.jsonl by rotation.

## sec-4-05 (low) CLI sends the owner token to anything that echoes a public hash

- `client.ts:42-45` compares `/health`'s `dataRootId` to `dataRootId(dataRoot)`. `protocol/src/dataroot.ts:~38` defines it as `sha256(resolve(root)).slice(0,12)` and says "not secret".
- Scenario: a process that can bind 127.0.0.1:4000 but cannot read `~/.boathouse/server.json` (another macOS user, or a sandboxed helper) listens while Tabs is down (or `PORT` differs), answers `/health` with the computed id, and receives `Authorization: Bearer <owner token>` on the next `tabs ...`. Same-user malware can just read the file, so this needs a cross-user or sandbox position; unsure it is practical.
- Fix: prove possession instead: `GET /health?nonce=<random>` returns HMAC(token, nonce) (loopback only) and the CLI checks it before sending the bearer.

## sec-4-06 (low) read-only tool installs software on a remote Mac

- `devicepanel/backends.ts:33-41`, `sources.ts:120-125` (`ensureHelpers`): the first `list()` of an SSH source runs `brew install facebook/fb/idb-companion && (pipx install fb-idb || pip3 install --user fb-idb)` when idb is missing (`installHelpers` defaults true, `sources.ts:30`). `device_list` is `readOnly` (tools.ts:30) so it needs no approval, and it accepts `source`.
- Scenario: owner enables Use devices, Agents can use devices and Remote device sources, and adds an SSH source. A Bot (or text injected into it) calls `device_list {source:'<id>'}`; the remote host gets Homebrew and pip installs, 10 min timeout, no card. Three off-by-default toggles gate it, so low.
- Fix: only run `ensureHelpers` from the owner routes (sources test / list), never from the tool path; or mark `device_list` non-readOnly when `source` is set.

## sec-4-07 (low) paired-phone device input has no approval or audit

- `devicepanel/routes.ts:41-53`: with `phoneDevices` on, any non-revoked paired iOS device can POST taps, swipes and typed text (`drive`) on any booted simulator, and read frames, with no audit row and no approval, while the Bot tools ask per action. Default off and documented; sources are not reachable (phone routes use `simBackend(runner.run)` only). Noting it because every other phone-reachable write in this codebase leaves an audit row.
- Fix: `ctx.audit.log('device_phone_input', ...)` and rate-limit; optionally limit to the principal that paired as "phone devices".

## sec-4-08 (low) webhook delivery log write amplification

- `hookrules.ts:~85-90,137-145`: each delivery (including `rate_limited`, `duplicate`, `filtered`) `coll.put`s the whole doc with up to 50 entries of up to 64 KB body each (about 3 MB), under the secret URL. At the 60/min per-routine ceiling that is up to 190 MB/min of SQLite writes and JSON re-serialisation on the event loop. Needs the secret (or a GitHub-style sender), so low.
- Fix: cap the logged body at about 2 KB, or store each delivery as its own row.

## sec-4-09 (low, unverified) clientKey takes the first X-Forwarded-For hop

- `auth.ts:57-61`: from a loopback socket (tailscale serve/funnel) it uses `x-forwarded-for.split(',')[0]`. If the proxy appends to a client-sent header rather than replacing it, a caller sets its own first entry. Then `perIp` is bypassed by rotating values, one client can burn another's bucket, and `Window.w` grows with attacker-chosen keys (the prune only runs when size exceeds 5000, O(n) per hit). I could not confirm tailscaled's behavior from the repo.
- Fix: use the last entry (the one the local proxy added), or only the `tailscale-user-login`/proxy-set header.

## Checked, no finding

- Device panel owner routes all call `denyNonOwner` plus `need()`; phone routes check the principal; udid is validated (`UDID` regex), SSH args are shell-quoted per arg and the host/user regexes block option injection (`--` before host); push/permission bodies are zod-fixed. Plugin is `defaultEnabled:false` and every toggle defaults false.
- Webhook secret compare is timing-safe on SHA-256 digests with a dummy for unknown ids; `k` is removed from the logged query; auth-like headers and `x-hub-signature*` are dropped from logs; bodies are run through `redactSecrets`; template values are neutralised and wrapped in a nonce tag; coalesced fires re-check state, halted and the pending cap in `admit`. Config, log and replay routes are `denyNonOwner`.
- `/api/tabscli/*` is `ownerOnly` for the whole prefix; the CLI refuses to send the file token to a non-loopback URL.
- Nit: routeclass.test.ts lists `PUT/DELETE /api/tabscli/theme`, which no longer exist.
