# mcp-packages audit, round two (checkout fcaede318, read-only)

Round-one ids touched: plugins-mcp-V1 (not re-reported), V4 (mcp-packages-09 builds on it only for the accept flow? no: not re-reported), V5 (not touched).

## Findings

### mcp-packages-01 (high, security/sandbox) macOS profile leaves signals, LaunchServices and cfprefsd open
plugins/mcp/sandbox.ts:37 `(allow default)` then only file, unix-socket, one loopback port and six mach names are denied.
Measured here with sandbox-exec and the module's own `sandboxArgv()` (scripts in $TMPDIR/sbx):
- A sandboxed `/bin/kill -9 <pid>` of an unsandboxed `sleep` killed it (exit 0, victim SIGKILL). The server can therefore kill Tabs itself, the Electron app, the reaper, other MCP servers, or any user process.
- `lsappinfo list` and `open -b/-a` reach launchservicesd from inside the sandbox (same output as outside). `open <file>` of a scratch file with an executable handler (`.command`, `.app`, `.terminal`) runs it outside the sandbox. Not executed here (would launch Terminal on the owner's desktop); LS reachability is shown.
- `defaults read com.apple.finder` works sandboxed: cfprefsd serves any app's preferences domain, bypassing the `deny file-read*` on ~/Library/Preferences.
Held: file reads of $HOME, Apple events (System Events: "Application isn't running"), pasteboard, security, launchctl submit (marker never created), loopback to the Tabs port on 127.0.0.1 and the LAN IP.
Docs (docs/PLUGINS.md:179) claim only what is held, so this is a profile gap, not a false sentence.
Fix: `(deny signal (target others))` (allow self and children), add `com.apple.coreservices.launchservicesd`, `com.apple.lsd.*`, `com.apple.cfprefsd.daemon` and `com.apple.cfprefsd.agent` to DENIED_MACH (check npx/uvx still start), and consider `(deny process-exec (literal "/usr/bin/open"))`.
Repro: stdio.test / sandbox test, macOS only: start `sleep 300` outside, run `sandboxArgv(...)` + `/bin/kill -9 pid`, assert the victim is still alive. Fails today.
Confidence: high for signal and cfprefsd, medium for the `open` escape (LS reachable, launch not run).

### mcp-packages-02 (medium, security) Remote MCP URL with a key in its query is sent to every client as `homepage`
plugins/mcp/servers.ts:317 `homepage: rec.url` (full URL). apps.ts:25 copies `m.homepage` into every AppRow; `GET /api/apps` (apps.ts:68) has no `denyNonOwner`, and `/api/plugins/manage` is open too. `shown()` (servers.ts, "keys in them must not reach approval cards, the renderer or the audit log") exists for exactly this and is used everywhere else.
Scenario: owner adds `https://mcp.example.com/mcp?api_key=sk-abc`; checkUrl accepts a query. Any paired phone or device, and the renderer, gets the key in the apps list.
Fix: `homepage: shown(rec.url)`. Also reject or strip query keys at add time and prefer the token field.
Repro: add a server with `?key=SECRET` (peek stubbed), `GET /api/apps` as a paired principal, assert no row contains `SECRET`. Fails today.
Confidence: high.

### mcp-packages-03 (medium, approval bypass/race) Outside-agent "3 live starts then ask" cap is a check-then-act race
plugins/claude-code/outside.ts:224-225. `live` counts `s.live || state==='queued'` from stored records, but `create()` (runner.ts createAdmitted) awaits git worktree work and only then puts the record. `asking` guards only the card path. With `scopes.start === 'auto'`, N parallel `start_session` calls (30/min allowed, clients issue parallel tool calls) all read `live` < 3 and start with no card. delegate.ts solves the identical problem with a `starting` counter; outside.ts has none.
Fix: reserve a slot synchronously (a per-token `starting` count added to `live`), release in finally.
Repro: token with start 'auto', stubbed slow `create`; fire 8 `callTool('start_session')` together, assert at most 3 are admitted without `gate.ask`. 8 today.
Confidence: medium-high.

### mcp-packages-04 (low-medium, safety valve) closeSession clears the per-minute call window
plugins/mcp/servers.ts:241 `l.calls.delete(id)` in `closeSession`, which every failed call triggers (servers.ts:311, hook failures at :230).
Scenario: a looping Bot keeps calling a paid or send-like tool that throws (protocol error, timeout, dropped connection). Each failure rebuilds the session and empties the 30/min window, so the limit never trips. For stdio it also kills and respawns the process each time.
Fix: delete `calls` only in `forget`; do not close the session for a JSON-RPC error that is not a transport failure (McpError with a code other than ConnectionClosed/RequestTimeout).
Repro: stub client whose callTool rejects; 40 sequential calls; expect "Rate limit" by call 31. Never fires today.
Confidence: high on code, medium on impact.

### mcp-packages-05 (low-medium, breaks a Bot) Duplicate tool names from one server give duplicate model tool names
plugins/mcp/servers.ts:259-267 `toolNames`: the second `x` gets a hash suffix, but `out.set(t.name, n)` overwrites the first mapping, so `manifestFor` gives both ToolDefs the second name. `listTools` does not dedupe and nothing in registry/loop dedupes (grep). Providers reject a tools array with repeated names (400), so every turn of every Bot that enables the server fails until the owner removes it. A hostile or buggy server needs only to be added once.
Fix: dedupe by name in `listTools` (keep first, add to `skipped`).
Repro: toolNames('s', [{name:'x'},{name:'x'}]) then assert `new Set(manifestFor(...).tools.map(t=>t.name)).size === 2` or that one is dropped. Fails today.
Confidence: medium (provider behaviour inferred, code path traced).

### mcp-packages-06 (low, perf) Package integrity re-hashes the whole package on every status() call
plugins/packages/store.ts:78-85 `intact` does `readDir` + sha256 synchronously, and nothing caches it. `status()` runs it for the package and, through `manifestFor.status` (servers.ts:~330), for each of its MCP servers; `skillOk` runs it per skill; `buildSystem` (snapshot.ts:286), `activeFor` and `appRows` call these every turn or request. A 10 MB package with 5 servers and 20 skills is dozens of synchronous full reads per prompt build on the event loop.
Fix: cache by directory mtime/size signature (or hash once per minute and on write), keeping the audit-on-flip behaviour.
Repro: count `fs.readFileSync` calls across one `buildSystem` for a package with 20 skills; expect O(1) per package. O(20+) today.
Confidence: medium.

### mcp-packages-07 (low, DoS) Unbounded stdout buffer from a local MCP server
plugins/mcp/stdio.ts:194,220 `ReadBuffer` appends every chunk until a newline arrives; no cap, no kill. A sandboxed (or merely buggy) server printing endless bytes without `\n` grows Tabs' own memory until it dies. The sandbox is meant to contain the server.
Fix: cap the buffer (say 8 MB), then kill the group and report.
Repro: fixture server that writes 1 GB of 'a'; assert the transport closes with a "too large" error and RSS stays bounded.
Confidence: high.

### mcp-packages-08 (low) Automatic starts ignore the app's own off switch
(a) plugins/mcp/index.ts:105 boot connects every approved HTTP server unless its *package* is off; a standalone server turned off in Apps (`mcp:<id>` off) is still contacted, bearer token sent, at every boot, and its HTTP session is never closed (the sweep at :107 is stdio only).
(b) plugins/mcp/servers.ts:185 the crash `retry` hook calls `session()` without checking `isOff` or idleness, so a stdio server turned off during backoff is respawned once.
Fix: check `ctx.plugins.isOff(pluginId(id))` in both, and in `session()` for non-owner-initiated paths.
Repro: set `disabledPlugins: ['mcp:x']`, run `start(ctx)` with a counting server; expect zero connections. One today.
Confidence: high.

### mcp-packages-09 (low) Accepting a changed tool list does not echo the hash the owner reviewed
servers.ts:339-341 and `acceptChanges` (:~395): accept re-peeks and compares to `rec.pending.hash`, but `pending` is rewritten by any Bot-triggered `session()`. Add flow echoes `hash`; accept does not. If the server flips between the owner opening the diff and clicking Accept, and a Bot call refreshes `pending` in between, the owner approves tools they never saw.
Fix: require `input.hash === rec.pending.hash` on accept.
Repro: pending=A, call `session()` against a server now serving B, then connect({step:'accept'}) with the hash of A; expect rejection. Accepted today.
Confidence: medium.

### mcp-packages-10 (low) Package hooks skip the Ask policy and the comment says they do not
plugins/packages/hooks.ts:14 "Same gates as a model call". Model calls to a package MCP tool are `write: true`, so Ask by default; runHooks only refuses `block`, halted, send-like and unapproved (hooks.ts:31). A tool the owner set to Ask in Apps runs from a Stop hook with no card.
Fix: skip hooks whose tool policy is not `allow`, or state in the install preview and the comment that hooks bypass Ask.
Repro: set toolPolicy[name]='ask' (default), fire Stop, assert the tool was not called. It is called today.
Confidence: medium (may be intended; the install preview lists hooks).

### mcp-packages-11 (low) Stale tab-cap check across the approval wait in coding-session browser
plugins/claude-code/browsermcp.ts:235-247 computes `live` (open tab count) before the approval card; `tab_new` runs after the card, possibly minutes later. Two parallel `tab_new` calls, or the Bot opening tabs meanwhile, pass the cap check and the second open evicts the LRU tab, which the comment says may belong to another session or the Bot.
Fix: re-count after approval (or hold a reservation), as delegate.ts does for helpers.
Repro: MAX_TABS-1 tabs open; two simultaneous tab_new calls; assert only one opens. Both open today.
Confidence: medium.

### mcp-packages-12 (low) Claude Code `.mcp.json` custom auth headers are mapped to a Bearer token
plugins/packages/claudeplugin.ts:423 `auth: headers present ? 'bearer'`. The client always sends `Authorization: Bearer <token>` (servers.ts connectClient). A server that wants `X-API-Key` or `Authorization: Basic` is imported as "needs a bearer token" and then fails to connect with whatever the owner pastes.
Fix: skip the server with a reason when any header other than `Authorization: Bearer ...` is present.
Repro: import a plugin whose .mcp.json has `headers: {"X-API-Key": "..."}`; expect it listed as skipped. It is imported today.
Confidence: high.

## Checked and found sound
- Seatbelt: file read/write confinement (home listing denied, scratch rw only), loopback to the Tabs port denied on 127.0.0.1 and the LAN IP while other ports connect, Apple events, pasteboard, security, launchctl submit (marker not created), params passed as -D not spliced, installPrefixes never grants home. Folder grants refuse `/`, anything holding or inside the data root, a cwd outside grants.
- stdio: empty env, process group kill plus sh reaper, restart backoff and stopped state, redacted logs, owner-only routes (denyNonOwner on local/edit/restart/log); sealed env never returned.
- Zip handling, path checks, signature pinning and domain separation, install conflict checks before disk writes, `.old-` swap, staged hash echo, download redirect handling (round one verified; I re-read, nothing new).
- claude-plan/mcphost.ts: random token, hashed compare, strict Host check, one session replaced by initialize, 127.0.0.1 only.
- outside.ts: token hash compare, loopback+no-Origin+Host check, revoke aborts waits and cards, per-token card serialisation, denials auto-pause start, worker text wrapped and NFKC-escaped (except branch/cwd in `detail`, left as noted below).
- delegate.ts: child limits reserved before any await, never broader taint, one level deep, wake once-only logic.
- skills.ts: names regex-bound so no traversal, symlinks skipped, pin re-hash before use, skill_file limited to the pinned list.

## Not covered
- Live runs of hostile MCP servers against the SDK (redirects, SSE), real `open`-based escape, real signed-package flow, Windows/Linux paths, renderer pages, `scope.ts` (round one V5), sendmedia.ts/renametool.ts, the `Repo:` line in outside.ts `detail()` printing s.cwd/s.branch without `safe()` (likely server-made names, not verified), `session()` re-putting a removed record via `servers.get(id) ?? r` (narrow race, not reproduced).
