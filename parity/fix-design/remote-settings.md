# Fix design: remote settings (remote servers and devices, pairing, iOS app, Settings pages, secrets vault, notifications, locale formatting)

Designer: remote-settings area. Code read at build commit bf76608f6 from git objects only. Inputs: merged-rows-3.json (rows `remote-devices-*` and `settings-misc-*`), t3-drift-final.json (the 16 keys given), the gaps, inventory and check reports, DECISIONS.md, inflight-files.json, PACKAGES-R1.md and design/*.md (for not-started packages).

Path prefixes used below: R = packages/desktop/src/renderer/src, M = packages/desktop/src/main, T = packages/desktop/src/test, SH = packages/desktop/src/shared, S = packages/server/src, P = packages/protocol/src, D = packages/daemon/src.

## How to read this

- Fix packages are PRS-1 to PRS-19 (PRS-R1 is a hold-only package for four rows that BG-DL already owns). Test packages are PRS-T1 and PRS-T2.
- "Fails on bf76608f6" is stated for every fix test. A fix test imports a new function or route, or asserts a new result, so it cannot pass on the old code.
- Every package follows the repo rules: plugins first; no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts (no package here needs to touch them); shortcuts only in SH/appChords.ts; `Select` for known option sets; the words "Dev mode"; settings through the registry with ids and per-row reset.
- Account-gated or outside-service parts are built against fakes, off by default and labelled "unverified" (DECISIONS answer 3). Parts that open shells, files or sessions to other devices or to agents are off by default behind an owner setting and the existing pairing and approval gates (DECISIONS "Rows marked needs accounts ..." and the last bullet of the section on section 3).
- waitsFor in each section is computed from inflight-files.json (any in-flight package whose branch changes one of the package's files) plus not-started packages whose planned files overlap (INT-5a/5b and TAB-6 add Settings pages and registry rows; MOS-4/5/8 are in design/models-orchestration-settings.md and not yet in PACKAGES-R1; NM-I1 and NM-F3 own settingRow.tsx and the Settings page frame; GP-7 and INT-8 touch ios/BoathouseKit). NM-K (mass migration of raw buttons, selects and title attributes) runs last on one branch and merges origin/build, so it waits for these packages, not the other way round; it is not listed.
- Order inside this area (not a waitsFor, same program): PRS-3 before PRS-16's iOS sub-item; PRS-7 before PRS-19; PRS-17 before PRS-12 (both edit R/lib/uploads.ts). (PRS-5 before PRS-15 is gone: PRS-5 moved to ownerOptions.) PRS-1 and PRS-2 before PRS-24 (all edit devices/index.ts, pairing.ts or SettingsDevices.tsx); PRS-20 and PRS-24 before PRS-T1.

---

### PRS-1: Connection routes, version notice and pairing management

PLAN.md note: no package in the plan waits on a MOS id (MOS-5, MOS-8 and the rest are removed from every waitsFor in this file). Ordering against the MOS packages is the main session's job.

Covers: remote-devices-12, remote-devices-14, remote-devices-24; drift web-b:3d39b55f54.

Confirmed at bf76608f6: routes race only at launch (M/server.ts:197-202); probe.ts has no identity check; Environments.tsx:88 says route changes apply at next start; SettingsDevices.tsx revokes per row only; no version or protocol notice (only a comment at lib/net.ts:5); M/join.ts:8 LOOPBACK holds only localhost, 127.0.0.1, [::1] while M/previewGuard.ts:42 `isLoopbackHost` is the fuller check.

Sub-items (all build):
1. remote-devices-12a: re-race a backend's routes while the app runs (on a timer, on network change and on wake), not only at launch.
2. remote-devices-12b: verify a route answers as the expected server before using it (`/api/devices/me` returns the server's instance id; a route that answers as another server is dropped and reported).
3. remote-devices-12c: learn LAN and Tailscale routes automatically (from the linked server's `/api/bind` hosts and the mesh addresses), kept apart from the owner's manual list and marked "learned".
4. remote-devices-12d: return to the preferred (earlier) route once it answers again (ROUTE_SLACK_MS hysteresis stays).
5. remote-devices-12e: a saved route list applies without a restart (replace the "next start" sentence in Environments.tsx).
6. remote-devices-14a: "Revoke all other clients" (owner only, confirm, never the caller, never the local owner token).
7. remote-devices-14b: list of open pairing codes ("pairing links") with revoke (codes are never returned, only label, grant, scope and expiry).
8. remote-devices-24: version and protocol mismatch notice that names the side to update ("this app" or "the server on X"), shown in Environments and Settings > Devices. The server adds its version and protocol number to the authenticated `/api/devices/me` answer.
9. drift web-b:3d39b55f54: skip the pairing link and QR for loopback and wildcard hosts (0.0.0.0, ::, 127.0.0.0/8, *.localhost, IPv4-mapped forms). Extract `isLoopbackHost` into a pure M/loopbackHost.ts used by both previewGuard.ts and join.ts.

Files: M/connection.ts, M/connection.test.ts, M/probe.ts, M/server.ts, M/join.ts, M/previewGuard.ts, M/loopbackHost.ts (new), M/backends.ts, M/backends.test.ts, T/join.test.ts, R/plugins/devices/Environments.tsx, R/plugins/devices/SettingsDevices.tsx, R/plugins/devices/devices.ts, S/plugins/devices/index.ts, S/plugins/devices/pairing.ts, S/plugins/devices/devices.test.ts.

Tests (each fails on bf76608f6):
- T/join.test.ts "mintJoinBundle skips 0.0.0.0, 127.0.0.2, a.localhost and [::ffff:127.0.0.1]" (today they get a code in the QR).
- M/connection.test.ts "watchRoutes re-races on tick, wake and network change and switches to the faster route" and "returns to the preferred route when it recovers" (the function does not exist).
- M/connection.test.ts "a route that answers with another instance id is rejected" and "learnRoutes: tailnet and LAN hosts from bind and mesh are learned, deduped, below manual routes".
- M/connection.test.ts "compatNotice names the side to update for an older server, an older app and a protocol gap".
- S/plugins/devices/devices.test.ts "revoke others keeps the caller and the owner chain" and "pending pairing list never contains a code and revokes one".

Blocking review items: a token is never sent to a route that failed the identity check; pairing code text never appears in the list route; revoke-all cannot revoke the caller; the new routes are owner-only (ownerOnly stays above them); no edit in http.ts.

waitsFor: QF-F1 (backends.ts, connection.ts, connection.test.ts, join.ts, server.ts, devices index.ts, pairing.ts, devices.test.ts), NM-S1 (SettingsDevices.tsx).

---

### PRS-2: Linked computers: access levels, link requests, safe continue, agent rename

Covers: remote-devices-28; drift server-a:b082c8812c 88dd2b8920 5a4a5920ec; drift server-b:e973890169.

Confirmed at bf76608f6: PeerRow has `scope` only (S/plugins/claude-code/peers.ts:15) and RELAYABLE is one regex (routes.peers.ts:14); no agent link-request tool; `acceptContinue` (movecode.ts:107-155) makes a new session on every POST and `continueOnMachine` (movecode.ts:172-190) is one POST whose failure says "unchanged"; rename is owner UI only (S/plugins/devices/index.ts:323, S/bridge.ts:249).

Sub-items (all build):
1. remote-devices-28a: per-link access level (read-only, ask, full). Read-only relays list and read of sessions only; ask turns start, steer, approve and stop into approval cards; full is today's behaviour. Set when linking and changeable in PeersSettings.
2. remote-devices-28b: agent link-request card: tool `environment_link_request` (the agent names a computer; the owner gets a card, enters the pairing code in the card, the agent never sees the code; one request open per computer).
3. Drift b082c8812c...: the receiver dedupes on the sender's session id (a stored map sender-id to created session id; a repeated POST returns the same id with no second worktree). The sender retries once with the same body when the reply is lost, and says "may have arrived" instead of "unchanged" when the answer is unknown.
4. Drift e973890169: agent tool `environment_rename`. T3 treats this as owner-only; Tabs follows DECISIONS ("features that open ... to agents ship off by default, behind an explicit owner setting and the existing approval gates"): off by default, one owner switch "Let agents rename computers", and an approval card for every call.

Files: S/plugins/claude-code/peers.ts, peers.test.ts, routes.peers.ts, movecode.ts, movecode.test.ts, delegate.ts, delegate.test.ts; S/plugins/devices/index.ts, devices.test.ts; S/bridge.ts; R/plugins/claude-code/PeersSettings.tsx, R/plugins/claude-code/api.ts; R/plugins/devices/SettingsDevices.tsx.

Tests (each fails on bf76608f6):
- peers.test.ts "a read-only link relays reads and refuses start, steer and stop" and "ask level raises a card"; routes test for the level change.
- delegate.test.ts "environment_link_request raises one card, never returns the code, refuses a second open request".
- movecode.test.ts "accept-continue twice with one sender id makes one session" and "a lost reply is retried with the same id and does not duplicate".
- devices.test.ts "environment_rename is absent while the switch is off, asks a card when on, and audits the old and new name".

Blocking review items: the link code is never in a tool result, audit line or log; the level is enforced on the server, not only in the UI; the idempotency map survives a server restart; the rename tool is not registered while the switch is off.

waitsFor: QF-F1 (S/bridge.ts, peers.ts, devices index.ts, devices.test.ts), QF-M, NM-S1 (SettingsDevices.tsx).

---

### PRS-3: Machines: often-offline uptime flag and the computer_load tool

PLAN.md split (items A and B), revised in revision 1 (review tf-rs item 2): this package keeps sub-item 22 (uptime flag, `computer_load`) AND takes sub-item 25 (SSH editor targets) back from PRS-21, which is folded in here because both put a field in the daemon hello and on the machine row and share machines.ts, mesh.ts and the hello code. Sub-item 23a (Move to a roomy computer, HostPressure) stays in PAT-10, which owns HostPressure and waits for this package (it reads the load data `computer_load` exposes). Size is now M.

Covers: remote-devices-22, remote-devices-25 (remote-devices-23 is PAT-10's).

Confirmed at bf76608f6: no uptime measurement (machines.ts, balance.ts); HostPressure.tsx has Force stop and Roomy (new sessions only) but no "move this thread" and there is no agent tool for load; `remoteEditorUrl` and `openRemoteEditor` exist but the address is typed per machine into localStorage (R/lib/editorPref.ts:28-31, R/components/OpenInEditor.tsx:29,36) and fileLink.test.ts tests only the URL builder.

Sub-items (all build):
1. remote-devices-22: each server measures its own online hours per day; "often offline" is set when it was online under 22 hours on most days after two days. The flag rides in the daemon hello and the machine row, so the machine list, `pickFreest` (last resort only) and the iOS list can use it. No setting.
2. (remote-devices-23a, Move to a roomy computer: PAT-10, not built here.)
3. remote-devices-23b: read-only agent tool `computer_load` returning HostLoad of this and linked computers (the data `pickFreest` already reads), so an agent can pick the least loaded one.
4. remote-devices-25: the daemon advertises SSH targets in its hello (Tailscale MagicDNS name, `.local` name) only when sshd answers on localhost; the machine row carries them; "Open in" on a remote session uses the advertised target and falls back to the typed address.

Files (revision 1): S/plugins/claude-code/machines.ts, machines.test.ts, balance.ts, balance.test.ts, delegatemachine.ts (the `computer_load` tool); S/plugins/health/host.ts, host.test.ts; SH/remoteEditor.ts, R/lib/editorPref.ts, R/components/OpenInEditor.tsx, T/fileLink.test.ts, T/openInEditorTarget.test.ts (new); packages/daemon/src/main.ts (the hello is built at line 122); D/mesh.ts, D/load.ts, D/sshtargets.ts (new), D/sshtargets.test.ts (new); new `packages/protocol/src/machineHello.ts` carrying the new hello and machine-row fields (`oftenOffline`, `sshTargets`) plus one export line in P/index.ts, so `UcHelloRequest` (index.ts:2166) is not edited. HostPressure.tsx, hostPressure.ts and its test belong to PAT-10 and are no longer listed here.

Revision 2 (review tf-rs A): the server side of the hello. The daemon hello reaches the server at `server/src/bridge.ts:591` (`app.post('/hello')`) and `Bridge.hello()` (bridge.ts:172-188) builds the `Machine` row from NAMED hello fields only (`bootId`, `caps`, `capabilities`, `localToolPermissionCeiling`, each copied by hand), so a new hello field is dropped there and `machines.ts`, `balance.ts` and the iOS list would never see it. `packages/server/src/bridge.ts` is therefore in this package's files (QF-F1 holds it in flight, so the tool gates PRS-3 on QF-F1; PRS-2 lists it too and the tool orders them). The change: `hello()` copies the two new optional fields `oftenOffline` and `sshTargets` into the row, typed through `P/machineHello.ts` (`MachineHelloExtra`, a new file plus one export line; the `Machine` interface in protocol/index.ts is NOT edited, the row type is `Machine & MachineHelloExtra` where it is built), and a hello without them leaves the row exactly as today. The test is a new file `S/bridge.hello.test.ts` (not bridge.test.ts, which other packages extend): "a hello with oftenOffline and sshTargets puts both on the machine row" and "a hello without them gives the same row as before".

Tests (each fails on bf76608f6):
- S/bridge.hello.test.ts (revision 2, above).
- D/sshtargets.test.ts "targets come from tailscale status and the .local name, none when sshd is closed" (module missing).
- machines.test.ts "a machine online under 22 hours on most days is flagged after two days" and "the hello carries ssh targets".
- balance.test.ts "an often-offline machine is picked only when no other fits".
- (hostPressure.test.ts "a heavy thread offers Move to a roomy computer" is PAT-10's.)
- T/openInEditorTarget.test.ts "a remote session uses the advertised target, falls back to the typed one".
- delegate or machines test "computer_load lists load for linked computers and is read-only".

Blocking review items: ssh target strings pass the HOST pattern in remoteEditor.ts; advertising never opens a port; Move needs an owner confirm and the existing quiet-session rule; no new background polling faster than once a minute.

waitsFor: none in the plan (revision 1: LG-RAIL no longer applies, HostPressure.tsx moved to PAT-10). The in-flight branches that touch daemon main.ts, machines.ts or delegatemachine.ts gate this package by file. P/index.ts gets one export line only (soft).

---

### PRS-4: Device panel: Android backend, close errors, local SSH source

Covers: remote-devices-41; drift server-a:e8727667a6; drift server-a:e3e811cf64.

Confirmed at bf76608f6: the panel is iOS Simulator only (sim.ts uses simctl and idb; no adb anywhere); `shutdown` swallows errors (sim.ts:22) and `device_close` clears `opened.udid` before it (tools.ts:41-42); sources.ts has no check that an SSH host is this computer.

Sub-items (all build):
1. remote-devices-41a: an Android backend (`android.ts`): list emulators and phones (`adb devices -l`, `emulator -list-avds`), boot, screenshot (`adb exec-out screencap`), tap, swipe, type, Home, Back, Recents, rotate, power off, dark mode and text size for the Tools drawer. The same backend interface as sim.ts, so `device_*` tools and the panel work for both. New `device_back` and `device_recents` tools sit behind the same off-by-default gate.
2. remote-devices-41b: panel toolbar shows Back and Recents when an Android device is open. Labelled "unverified": no Android SDK is available here, so tests use a fake adb runner.
3. Drift e8727667a6: `shutdown` returns the error; `device_close` keeps the entry and reports "could not power off" when it fails.
4. Drift e3e811cf64: adding or testing an SSH device source whose host resolves to this computer (own interface addresses, hostname, `ssh -G` alias target) is refused with a plain message.

Files: S/plugins/devicepanel/sim.ts, tools.ts, sources.ts, routes.ts, backends.ts, index.ts, android.ts (new), android.test.ts (new), sim.test.ts, sources.test.ts; R/plugins/devicepanel/DeviceTab.tsx, DeviceSources.tsx, settings.tsx.

Tests (each fails on bf76608f6):
- android.test.ts: parse `adb devices -l`, `emulator -list-avds`, tap and swipe argument lines, uiautomator dump parse (module missing).
- sim.test.ts "device_close with shutdown=true keeps the panel entry and reports the failure when simctl shutdown fails".
- sources.test.ts "an ssh source for 127.0.0.1, this hostname or an alias that resolves to a local address is refused".

Blocking review items: the agent tools stay gated off by default; adb arguments are an array, never a shell string; no real adb or emulator runs in tests; the panel labels Android "unverified".

waitsFor: QF-E2, QF-M, GP-2, INT-1, INT-2 (devicepanel backends.ts, index.ts and routes.ts appear in their file lists).

---

### PRS-5: MOVED TO ownerOptions (no package; this section is kept only as the design to build from if the owner agrees)

Main-session call, revision 1 (DECISIONS "Parity fix plan after revision 1" item 5): PRS-5 is not a package any more. Letting other people reach the owner's local server is the owner's call, the same family as the guest-sharing ownerOptions (threads-projects-02, -12, -16, -62). In plan.json: the package is removed; ownerOptions holds `remote-devices-32: local guest links for one thread (was PRS-5)` and `settings-misc-54: Guest links switch on the Labs page`; every waitsFor that named PRS-5 is gone (only PRS-15 had one) and so is the SettingsLabs.tsx conflict between PRS-5 and PRS-15. Nothing below is to be built unless the owner agrees and the main session re-opens it as a package.

Old design text (history only):

PLAN.md note: this is local guest links only (remote-devices-32, Labs, off by default). The hosted-relay guest features (guest request pills and menu entries: threads-projects-02, -12, -16, -62) are ownerOptions. It is the same feature family; the main session may drop this package together with them.

Covers: remote-devices-32; settings-misc-54 (the Guest links switch).

Confirmed at bf76608f6: no guest-link code (search of packages/ and ios/ finds none). docs/t3-parity.md:185 calls it a non-goal, which is not an owner decision, so this is built under "Match T3 fully".

Sub-items:
1. Build: new plugin `guestlinks` (plugins first): create a link for one session (128-bit token, stored hashed, 24 hours), list, stop. A public route with its own token auth (the plugin `publicRoutes` hook) serves a small read-only page and a live stream of messages, agent activity, plans, images and command output. No diffs, file browser, model switching, forking or approvals.
2. Build: guest messages (4,000 characters; up to 4 files and 10 MB; 3 pending; 20 MB pending in total) wait as a Request on the owner's thread with Send and Dismiss. A guest message never reaches the agent before the owner sends it.
3. Build: the link ends on "Stop sharing", on archiving the session and when a new link is made.
4. Build: Labs switch "Guest links (unverified)", off by default; with it off the public routes answer 404.

Not applicable (see the list below): ends when T3 Connect is unlinked.

Files: S/plugins/guestlinks/index.ts, store.ts, routes.ts, guestlinks.test.ts (all new); R/plugins/guestlinks/settings.tsx (new); R/pages/SettingsLabs.tsx; P/settings-registry.ts (one row, id `labs.guest-links`).

Tests (each fails on bf76608f6, the plugin is absent): link create and expiry; stop, archive and re-share end the old link; a guest token gets 401 on every `/api/*` path and sees no diff, file, approval or secret event; request limits (size, count, bytes); the stream filters events by an allow-list of event kinds; switch off gives 404.

Blocking review items (security review is mandatory, this is an unauthenticated surface): token entropy and constant-time compare; per-IP rate limit; strict CSP on the guest page; all text escaped; the allow-list (not a deny-list) decides what a guest sees; tainted content is shown as text only; the guest page makes no claim about who is reading. If the plugin needs a read of session events that the plugin rules do not allow, add a generic hook in its own commit.

waitsFor: NM-D1, NM-S1, BG-DL (settings-registry.ts), and not-started INT-5a, INT-5b, TAB-6 (registry rows; no MOS id). Revision 1: PRS-15 waits for this package (both edit SettingsLabs.tsx). If the owner drops the guest family, remote-devices-32 and the guest link switch move to ownerOptions together with threads-projects-02, -12, -16 and -62 (main session).

---

### PRS-6: Server service: launchd status and restart for the packaged app

PLAN.md split (item B): this package keeps the service part (remote-devices-48 sub-items a to c: files recovery/service.ts and SettingsSafety.tsx) and takes automation-26 (packaged-app login service and status) from PAT-9, so the login service is built once. Updates (remote-devices-53 snapshot and rollback, remote-devices-54 remote update and tracks; update.ts, daemon update files, updater.ts, updaterLogic.ts, SettingsAbout.tsx, UpdateEverything.tsx, lib/updates.ts, Environments.tsx) moved to PRS-22. Size is now M.

Covers: remote-devices-48, remote-devices-53, remote-devices-54.

Confirmed at bf76608f6: S/plugins/recovery/service.ts `status()` is unsupported when the server is the Electron utilityProcess (service.ts:64), so the SettingsSafety.tsx:311-320 switch is disabled in the packaged app; macOS only; no named health states. D/update.ts has no database snapshot (comment at update.ts:8); the client trigger exists only for SSH environments; the updater track (M/updater.ts, SettingsAbout.tsx:82-84) covers this desktop only.

Sub-items:
1. 48a build: `status()` works for the packaged app (reads the LaunchAgent through an injected runner, not through `process` flags) so the Safety switch is enabled.
2. 48b build: named states (not-installed, stopped, running, restart-pending, plist-stale, linger-disabled) shown in SettingsSafety.
3. 48c build: a systemd user unit with lingering for Linux (docs/shipping.md lists Linux local install), and a literal `KEY=VALUE` env file that survives updates.
4-7. (Sub-items 53a, 53b, 54a, 54b: moved to PRS-22 (row 53) and PRS-23 (row 54) in revision 1; nothing to build here.)

Not applicable: Windows Task Scheduler service (no Windows build). Linux stance (revision 1): the shipped build is macOS only (docs/shipping.md says "no Windows or Linux" for the release workflow); the systemd unit in item 3 is a small, test-only helper for a Linux server host (a Tabs server can run on Linux), not a Linux app build. PTF-2's off-Mac Ctrl+Insert and Shift+Insert keys are the same kind of cheap server-host or terminal courtesy.

Files: S/plugins/recovery/service.ts, service.test.ts; R/pages/SettingsSafety.tsx.

Tests (each fails on bf76608f6): service.test.ts "status under utilityProcess reads launchd through the runner", "named health states", "systemd unit text and linger state".

Blocking review items: no real launchctl or systemctl in tests (injected runner, fake only); restore never runs unless the trial failed; pairing codes never logged; env file written 0600; server stays off by default as today.

waitsFor: QF-F1 (M/updater.ts), NM-S1 (R/lib/updates.ts).

---

### PRS-7: Managed policy: file and MDM delivery, locked defaults, policy command

Covers: remote-devices-57; settings-misc-06.

Confirmed at bf76608f6: S/managed.ts reads the MDM plist only (managed.ts:12-18); settings.ts:272 forces and refuses managed values; renderer lock icon with the organization exists (R/lib/managed.ts, settingRow.tsx). Missing: file delivery, `locked:false` defaults, policy command, refuse-to-start on a bad policy.

Sub-items:
1. 57a build: a policy file as a second source (`/Library/Application Support/Tabs/policy.json` on macOS, `/etc/tabs/policy.json` on Linux) with schemaVersion, organization and supportUrl; the MDM plist wins over the file.
2. 57b build: `locked:false` entries are defaults the owner may change; `locked:true` stays enforced.
3. 57c build: an invalid, conflicting or too-new policy stops the server with a plain message naming the file.
4. 57d build: `tabs policy check|show|settings|templates` (validate, show effective values and their source, list manageable settings, write a `.mobileconfig` template).
5. settings-misc-06: the same rows (this is the Settings view of managed policy); the lock icon also names the source.

Not applicable: Windows GPO and registry delivery and ADMX/ADML templates (no Windows build, docs/shipping.md:117,119, docs/cli.md:10).

Files: S/managed.ts, managed.test.ts, S/settings.ts; D/tabs/policy.ts (new), D/tabs/main.ts, D/tabs/tabs.test.ts; R/lib/managed.ts, R/pages/settingRow.tsx; P/settings-registry.ts.

Tests (each fails on bf76608f6): managed.test.ts "policy.json is read when no plist exists", "locked:false is a default the owner can change", "an invalid or too-new policy is reported with its file"; tabs.test.ts "policy check prints errors and exits non-zero", "policy settings lists manageable ids".

Blocking review items: a managed value can never be changed by a device token or agent; the policy file is read with a size cap and as data only; `show` never prints secrets; a bad policy file cannot brick the app without a visible reason (the message names the fix).

waitsFor: MA-3 (S/settings.ts), NM-D1, NM-S1, BG-DL (settings.ts or registry); not-started NM-I1 and NM-F3 (settingRow.tsx), INT-5a, INT-5b, TAB-6 (registry; no MOS id). Revision 1: S/settings.ts is edited here only for the managed-value enforcement path; new keys elsewhere go through settingsKeys (rule 10).

---

### PRS-19: Managed policy limits: maxRuntimeMode, allowedDrivers, locked instance fields, tabs policy check and show

PLAN.md addition: also builds providers-46 (the caps moved from PGR-17), since this package owns managed limits. Rows: remote-devices-58 and providers-46. waitsFor PRS-7. Thirteen files, each edit a few lines at an enforcement point.

Covers: remote-devices-58.

Confirmed at bf76608f6: managed keys can pin any registered setting, but there is no limits schema (managed.ts). Waits for PRS-7 (same file).

Sub-items:
1. Build `limits` in the policy with these members (nine: the eight below plus `previewTunnel`, see the revision note under Sub-items), each enforced where the feature lives: `maxRuntimeMode` (cap on the permission mode a session may use), `clients` (desktop, local-browser, remote; without remote the server binds loopback only and paired devices are revoked), `webhookTasks` (S/hooks.ts), `browserCookieImport` (chromeimport plugin), `linkedEnvironments` (peers), `allowedEngines` and pinned engine fields, `updates` (mode auto or off, mirror feed URL, allowNightly) for the desktop updater.
2. Locked controls show the organization name (exists) and the limit's plain reason.
   - UI file list (revision 2 non-blocking item): no Environments or NewTabPage file is edited. A refused preview forward returns the policy reason as the error text of `POST /api/mesh/forward`, and the callers of `api.forwardPort` at bf76608f6 are `boathouse-browser/palette.ts:17` (toasts the caught error), `BrowserStrip.tsx:375` (`moveTunnel`) and `NewTabPage.tsx:149`. The first is known to surface the reason; the other two are not checked here. R/lib/managed.ts (listed) carries the locked-control reason for the settings controls. The spec agent reads those two callers at its start commit; if one swallows the error, it stops and names the file (rule F8: BrowserStrip.tsx and NewTabPage.tsx are hard files) and the main session re-runs waves.mjs before the fix continues.

Revision 1 (review tf-rs item 4): the `previewTunnel` call was wrong and is removed from the not-applicable list. Tabs has a preview tunnel and port-forwarding feature (R/lib/previewTunnel.ts and D/test/previewTunnel.test.ts exist; the forward starts at S/plugins/devices/ports.ts:93 `POST /api/mesh/forward`; DECISIONS.md line 6 lists tunnels and port forwarding as built). So `limits` gets a ninth member, `previewTunnel` (`allowed: false`, optional `ports` allow-list), enforced in ports.ts where a forward starts; a refused forward returns the policy reason and the locked control (Environments forward button, NewTabPage preview forward) shows it. Test: with `previewTunnel.allowed=false` the forward route refuses with the policy reason and no listener is opened; an allow-listed port still forwards.

Not applicable: `connect:false` (Tabs has no relay account), `telemetry` (Tabs sends none), worktree layout commands are covered by `maxRuntimeMode` plus the existing approval gates (T3's layout commands have no Tabs counterpart beyond that).

Files: S/managed.ts, managed.test.ts, managedLimits.ts (new), managedLimits.test.ts (new), S/bind.ts, S/hooks.ts, S/plugins/devices/index.ts, S/plugins/devices/ports.ts, S/plugins/devices/ports.test.ts, S/plugins/claude-code/peers.ts, S/plugins/claude-code/runner.ts, S/plugins/chromeimport/index.ts, R/lib/managed.ts, M/updater.ts, M/updaterLogic.ts. No change to http.ts: enforcement uses plugin hooks and bind.ts.

Tests (each fails on bf76608f6, no limits exist): each limit has a test that the feature refuses with the policy reason; `clients` without remote makes bind loopback-only and revokes paired devices; `updates.mode=off` disables the updater; a limit cannot be loosened by a settings patch.

Blocking review items: limits are read-only for every principal; revoking devices on a policy change is audited; a missing limit means no limit (never an implicit deny).

waitsFor: QF-F1 (M/updater.ts, updaterLogic.ts), QF-H (runner.ts). Order: after PRS-7.

---

### PRS-8: Held webhooks relay client (fake relay, unverified)

Covers: remote-devices-08.

Confirmed at bf76608f6: hookrules.ts has HMAC, dedupe, delivery log, `skipOlderSec` and `replayHeld` (hookrules.ts:32, routines/index.ts:142); there is no relay that holds hooks while the Mac sleeps.

Sub-items:
1. Build: the receiving half. The owner may set one relay URL and a secret reference; the routines plugin polls it when the app wakes and for each held delivery runs the same HMAC check and `replayHeld` path, dropping anything older than 24 hours.
2. Build: a tiny relay contract (POST to hold, GET to drain, delete on ack) and a fake relay server for the tests. Labelled "unverified".

Not applicable: running a hosted relay (an outside service that does not exist here, DECISIONS reason 3).

Files: S/plugins/routines/hookrules.ts, hookrules.test.ts, index.ts, relay.ts (new), relay.test.ts (new); P/settings-registry.ts (rows `routines.relay-url`).

Tests (each fails on bf76608f6): relay.test.ts "drain verifies HMAC, drops older than 24 h, dedupes by delivery id, acks only after a successful run" against a fake relay; "relay off by default makes no request".

Blocking review items: the relay secret comes from the vault, never settings; a held delivery cannot run a routine the owner did not enable; no request leaves the machine while the URL is empty.

waitsFor: PRC-4, NM-D1, NM-S1, BG-DL (registry); not-started INT-5a, INT-5b, TAB-6 (no MOS id). Revision 1: the relay URL key goes in P/settingsKeys/prs-8.ts and S/settingsKeys/prs-8.ts (rule 10).

---

### PRS-9: Thread title instructions and start from remote

PLAN.md change (item A): the settings scope chain (settings-misc-03 a to c) and default permissions (settings-misc-26b) moved to PAT-15, which already builds the project-defaults chain, so there is one owner. This package keeps settings-misc-26a (thread title instructions), settings-misc-27 (start a thread from a remote computer) and takes the thread-title generation fix (threads-projects-28) from PAT-12. Drop projectDefaults.ts, ProjectDefaults.tsx and their tests from the file list.

Covers (revision 1, review plan item 5; matches plan.json): settings-misc-26 (title instructions half), settings-misc-27, threads-projects-28. NOT settings-misc-03 (scope chain a to c) and NOT the default-permissions half of settings-misc-26: both are PAT-15's. A fix agent must not build the scope chain here.

Confirmed at bf76608f6: no thread title instructions key (searched titleInstruction: none); no "start from remote" worktree option (git.ts:35,162 always branches from the local ref).

Sub-items (all build):
1. 26a: thread title instructions (a CodeConfig text used by autotitle.ts; new key `titleInstructions` through P/settingsKeys/prs-9.ts and S/settingsKeys/prs-9.ts, rule 10).
2. 27a: "Start from remote" worktree option (fetch, then branch from origin's default branch) in git.ts and WorktreeSettings.
3. 27b: tests for default merge method and auto pull (existing behaviour; if a test shows it incomplete, build it).
4. threads-projects-28: thread title generation fix (from PAT-12).

Files: P/settings-registry.ts (soft), new P/settingsKeys/prs-9.ts and S/settingsKeys/prs-9.ts; R/plugins/claude-code/WorktreeSettings.tsx; S/plugins/claude-code/store.ts, git.ts, autotitle.ts, wtlayout.ts, worktreesettings.test.ts, autotitle.test.ts. (projectDefaults.ts, ProjectDefaults.tsx, P/index.ts and their tests were removed: PAT-15 owns them.)

Tests (each fails on bf76608f6): worktreesettings.test.ts "start from remote fetches and branches from origin default"; autotitle.test.ts "title instructions reach the autotitle prompt"; the title generation case for threads-projects-28.

Blocking review items: title instructions never leave the owner's own settings and project file (no repo-file layer here).

waitsFor: PRC-4, BG-DL, GP-2, INT-1, INT-2, MA-3, NM-D1, NM-S1, QF-C1, QF-E2, QF-F1, QF-H (git.ts), QF-M (wtlayout.ts); not-started INT-5a, INT-5b, TAB-6 (registry). No MOS id: ordering against the MOS packages is the main session's job.

---

### PRS-10: Custom CSS hooks and interface text size

Covers: settings-misc-14, settings-misc-18.

Confirmed at bf76608f6: html gets only `data-theme` and `data-theme-id` (R/lib/appearance.ts:132-133) and one `glass` class, so a theme's `.dark` and `:root:not(.dark)` match nothing; `data-slot` appears only in Stage.tsx:486 and widgets; Interface size is a 3-step density (P/index.ts:236).

Sub-items (all build):
1. 14a: `appearance.ts` sets `dark` or `light` on `<html>` with the theme base.
2. 14b: stable `data-slot` hooks without markup edits: `customThemes.ts` rewrites a theme's `[data-slot="x"]` selectors for a fixed list of names (sidebar, rail, chat, composer, stage, settings-nav, toprail) to the real classes, before the sheet is painted. The ThemeEditor hint lists the names.
3. 18: interface text size 12 to 20 px (default stays Tabs's 13), applied as a scale on the type tokens. Revision 1 (review tf-rs item 5): the existing `density` field (P/index.ts:236, `'compact' | 'default' | 'comfortable'`) is NOT retyped. A new key `interfaceTextSize` (number, 12 to 20) goes in P/settingsKeys/prs-10.ts (rule 10); when it is unset the old `density` value maps to a size (compact 12, default 13, comfortable 15), and the Settings control writes only `interfaceTextSize`. So P/index.ts is not edited and the shared type stays as it is.

Files: R/lib/appearance.ts, P/customThemes.ts, customThemes.test.ts, R/components/ThemeEditor.tsx, R/pages/SettingsDisplay.tsx, T/display-settings.test.ts, P/settings-registry.ts (soft), new P/settingsKeys/prs-10.ts and S/settingsKeys/prs-10.ts. No edit to styles.css.

Tests (each fails on bf76608f6): customThemes.test.ts "scopeThemeCss maps data-slot names and refuses unknown ones"; "html carries dark or light with the base"; display-settings.test.ts "interface size emits a scale, clamps to 12-20 and migrates density".

Blocking review items: the blocked-sheet check (`themeCssBlocked`) still runs after the rewrite; the type scale change must match NM-S1's tokens (this package waits for it).

waitsFor: PRC-4, BG-DL, GP-2, INT-1, INT-2, MA-3, NM-D1 (appearance.ts), NM-S1 (appearance.ts, ThemeEditor.tsx), QF-C1, QF-E2, QF-F1, QF-M; not-started INT-5a, INT-5b, TAB-6 (no MOS id).

---

### PRS-11: Details items, row layout editor, agent row arrangement

Covers: settings-misc-20, settings-misc-21, settings-misc-16.

Confirmed at bf76608f6: R/plugins/claude-code/tab/Details.tsx follows T3's details panel with no chooser or order (searched detailsItems, hiddenDetails, detailSections: none); RowLayoutSettings.tsx has move controls but no drag and drop, same-height or fit option and live preview; the `restyle_app` tool (S/plugins/themes/index.ts:70-100) cannot arrange rows.

Sub-items (all build):
1. 20: Appearance > Thread details chooses which items the Details panel shows and their order; right-click on the panel opens the same list; a grip drags an item; keyboard arrows move it. Stored on this device.
2. 21a: drag and drop between the top line, title line, bottom line and a Hidden tray.
3. 21b: per-item "icon only" or "icon and name"; "same height" or "fit each session".
4. 21c: live preview at an adjustable width for one or several computers; arrow keys move items with screen reader announcements.
5. 16: `restyle_app` accepts a row arrangement; each device applies an agent layout once (a stored set-at marker); later manual edits win.

Files: R/plugins/claude-code/RowLayoutSettings.tsx, R/plugins/claude-code/sessions/RowLines.tsx, R/plugins/claude-code/tab/Details.tsx, DetailsItems.tsx (new), R/lib/detailsItems.ts (new), T/rowLayoutSettings.test.ts, T/detailsItems.test.ts (new), P/codeRowLayout.ts, codeRowLayout.test.ts, S/plugins/themes/index.ts, themes.test.ts, P/settings-registry.ts.

Tests (each fails on bf76608f6): detailsItems.test.ts "hide and reorder persist, unknown ids dropped, new sections appended"; rowLayoutSettings.test.ts "drag moves an item between lines and into the tray", "fit and same-height options", "keyboard move announces"; codeRowLayout.test.ts "name mode per item round-trips"; themes.test.ts "restyle_app sets rows once and a later manual edit wins".

Blocking review items: uses `ui` primitives and tokens only; the drag works with keyboard alone; the agent arrangement is applied through the owner's own device logic, never written over a manual edit.

waitsFor: PRC-4, NM-D1, NM-S1, BG-DL (registry); not-started INT-5a, INT-5b, TAB-6 (no MOS id). Revision 1: the details order and hidden items are new keys (`detailsItems`, `rowLayoutExtra`) in P/settingsKeys/prs-11.ts and S/settingsKeys/prs-11.ts (rule 10), not edits of the Settings interface.

---

### PRS-12: moved to PCO-14, PCO-15, PCO-19 and PCO-20

PLAN.md (item A, duplicate): the dictation work was also planned in the composer group. It is now built only there: settings-misc-48 shortcut mode in PCO-14, microphone list and tests in PCO-19, settings-misc-51 recognition tuning in PCO-15, settings-misc-52 raw audio in PCO-20. Build nothing from the text below; it is kept as reference.

Covers: settings-misc-48, settings-misc-51, settings-misc-52.

DECISIONS: "Match T3 fully" overrides the 2026-11-26 voice cut. Confirmed at bf76608f6: dictation, the 5-minute cap, Cmd+D and Esc exist (dictation.test.ts:7); no ranked microphone list, Test microphone or Auto/Hold/Toggle (searched: none); voice.language only (SettingsVoice.tsx:72); no dictionary, silence filter, filler removal, cleanup or translate; no raw audio (only a 16-byte stub at DictationHost.tsx:76).

Sub-items (all build):
1. 48a: ranked microphone list (device ids from `enumerateDevices`, reorder, first connected wins).
2. 48b: "Test microphone" 10-second loopback with a level meter, and "Test model" preview.
3. 48c: shortcut mode Auto, Hold or Toggle; typing continues while dictating.
4. 51a: language Auto or fixed, and "Translate to English" for engines that support it (local whisper translate task; hidden for Apple speech).
5. 51b: personal dictionary (device) and project dictionary (server), 100 entries combined, with misspelling aliases.
6. 51c: silence filtering (default on), filler word removal (default on).
7. 51d: optional transcript cleanup (default off) that sends text only to the background model (MA-5 makes that any model), custom instructions, a correction cue ("scratch that"), and a Skip button.
8. 52: Raw audio (off by default, per device): record a WAV and send it with the text only to a model whose capability record says audio input (a new `audio` capability in caps.ts, never a provider-name test); the clip stays playable in the thread; an existing .wav can be attached (size caps per model).

Files: R/plugins/voice/SettingsVoice.tsx, DictationHost.tsx, MicrophoneList.tsx (new), MicrophoneTest.tsx (new); R/lib/dictation.ts, micOrder.ts (new), uploads.ts; M/dictationLogic.ts, dictationPlugin.ts, dictationLogic.test.ts; T/dictation.test.ts, micOrder.test.ts (new); S/plugins/transcription/index.ts, transcriber.ts, whisper.ts, postprocess.ts (new), postprocess.test.ts (new); S/providers/caps.ts, caps.test.ts; P/settings-registry.ts.

Tests (each fails on bf76608f6): micOrder.test.ts "first connected device in ranked order wins, missing devices skipped"; dictation.test.ts "Auto mode: tap toggles, hold is push to talk"; postprocess.test.ts "fillers removed per language, dictionary aliases applied, cleanup only sees text, cue drops the previous sentence"; whisper test "translate flag"; caps.test.ts "an audio-capable model is chosen by capability only".

Blocking review items: raw audio is never sent unless the owner turned it on and the model advertises audio; no audio leaves a device the owner did not pick; the 5-minute cap and Esc discard stay; the composer's own "no mic button" test is BG-DD's decision (this package does not edit Composer.tsx; if a mic button is wanted there, raise it with the main session first).

waitsFor: BG-DL, MA-3 (providers/caps.ts), NM-D1, NM-S1; not-started INT-5a, INT-5b, TAB-6.

---

### PRS-13: moved to PCO-16 and PCO-17

PLAN.md (item A, duplicate): transcription destinations (settings-misc-49) are built in PCO-16 and read-aloud settings (settings-misc-53) in PCO-17. Build nothing from the text below; it is kept as reference.

Covers: settings-misc-49, settings-misc-53.

Confirmed at bf76608f6: SettingsVoice.tsx:61-66 offers local whisper, Apple on-device and OpenAI only; read aloud has system voices only (R/lib/readAloud.ts, ReadAloudBar.tsx).

Sub-items (all build; cloud parts against fakes, off by default, labelled "unverified"):
1. 49a: destinations Grok Voice Transcribe, OpenRouter (key or "Sign in with OpenRouter"; selectable model; zero data retention requested) and ElevenLabs, with a key or a vault secret reference.
2. 49b: "a connected environment": audio is transcribed on that server and discarded, never failing over to another host.
3. 53a: read-aloud providers: a local model on an environment, Grok TTS, OpenRouter and ElevenLabs, next to system voices; voice, speed (0.75, 1, 1.25, 1.5) and skip code blocks (default on).
4. 53b: provider and key rows reachable from Settings > Voice with the same masked key handling as other keys.

Files: R/plugins/voice/SettingsVoice.tsx, ReadAloudBar.tsx; R/lib/readAloud.ts; S/plugins/transcription/index.ts, transcriber.ts, key.ts, cloud.ts (new), cloud.test.ts (new); S/plugins/voice/speech.ts, speech.test.ts, index.ts; P/settings-registry.ts.

Tests (each fails on bf76608f6): cloud.test.ts against a fake server for each provider (request shape, key from the vault, zero-retention header where the provider has one, error to plain text); "environment destination never falls over to another host"; speech.test.ts "provider list and chosen voice resolve per provider".

Blocking review items: keys are write-only and sealed; no provider id compared in core; the sign-in with OpenRouter step is the owner's own action; no audio leaves the machine while the destination is local or off.

waitsFor: BG-DL, NM-D1, NM-S1 (registry); not-started INT-5a, INT-5b, TAB-6.

---

### PRS-14: Usage filters, other-agent history and the usage chord

PLAN.md note: the wait on MOS-5 is dropped (MOS-5 does not edit Usage.tsx).

Covers: settings-misc-34.

Confirmed at bf76608f6: periods, views and cost types exist (usage/range.test.ts:25-85); no provider or environment filter; own ledger only; no usage chord.

Sub-items (all build):
1. Provider filter and environment (linked server) filter on the Usage page.
2. Aggregate other agents' local history (Claude Code, Codex and other CLIs) as read-only token and cost estimates, behind a per-source consent switch that is off by default (T3's "usage access"; settings-misc-35 is the consent, so this package adds that switch). Only usage lines are read, never credential or config files.
3. A usage chord (Cmd+U) added to SH/appChords.ts only, with its menu item.
4. The Limits view and the Cost and Tokens metrics keep working with the filters.

Files: S/plugins/usage/range.ts, range.test.ts, sources.ts, index.ts, agenthistory.ts (new), agenthistory.test.ts (new); R/pages/Usage.tsx, R/lib/usageView.ts; SH/appChords.ts; P/settings-registry.ts.

Tests (each fails on bf76608f6): agenthistory.test.ts parses fixture session logs (written with the Write tool) into per-model tokens, never opens an auth file, does nothing without consent; range.test.ts "provider and environment filters"; chord test "Usage chord is in appChords and has a description".

Blocking review items: the reader has an allow-list of file name patterns; a path outside the agents' session folders is refused; consent is per source; costs are labelled estimates.

waitsFor: PRC-4, BG-DL, NM-D1, NM-S1 (registry, Usage.tsx), QF-I and TAB-2 (Usage.tsx, usageView.ts, range.ts); not-started INT-5a, INT-5b, TAB-6 (no MOS id). Revision 1: the usage consent switch is a new key in P/settingsKeys/prs-14.ts and S/settingsKeys/prs-14.ts (rule 10), not a Settings interface edit.

---

### PRS-15: Labs flags: broadcast mode and device hosts

PLAN.md change, revised in revision 1 (review tf-rs item 6): the Codex and Claude background-compaction BEHAVIOUR (setting key `codeBackgroundCompaction`, off by default) is PGR-13's. The Labs SWITCH for it comes back here, because SettingsLabs.tsx is hand-written JSX (one `SettingRow` per switch, five today) and a registry row alone shows nothing on the page. This package waits for PGR-13 (key name). (It also waited for PRS-5 for the same file; PRS-5 moved to ownerOptions, so that wait is gone.) runner.ts, ctxcalc.ts and routes.attach.ts are not edited here; size is S.

Covers: settings-misc-54 (the rest, including the background-compaction switch).

Confirmed at bf76608f6: SettingsLabs.tsx holds only Dev mode, Workflows, MCP gateway and agent MCP proposals (five hand-coded rows); no broadcast mode, no compaction switch, no device-host flag; `codeIdleCompaction` exists as a Settings value (runner.ts:956, routes.attach.ts:62) and the compaction helpers take an `engine`.

Sub-items:
1. Build broadcast mode: masks emails, IP addresses and API keys on screen for screen sharing. A pure `maskText()` plus a DOM observer started from appearance; stored on this device; a visible "Broadcast mode on" mark. Off by default.
2. Build the Labs switch "Background compaction" in SettingsLabs.tsx (a `SettingRow` with its handler) bound to PGR-13's `codeBackgroundCompaction` key, plus its registry row `labs.background-compaction`, off by default. If PGR-13's spike found the Codex CLI has no safe compaction path, the switch is shown only for Claude and the result is reported (DECISIONS reason 5).
3. Build the device-hosts flag ("Device hosts (unverified)"): the SSH, cloud and pool kinds in devicepanel/sources.ts only work when the flag is on.
4. Guest links flag: not built; it moved to ownerOptions with PRS-5 (main session, revision 1).
5. MCP gateway switch on iOS: PRS-16.

Files: R/pages/SettingsLabs.tsx; R/lib/broadcast.ts (new), R/lib/broadcast.css (new); R/lib/appearance.ts only for one start line (avoid; start from the Labs page instead if NM-D1 or NM-S1 still hold it); S/plugins/devicepanel/sources.ts; P/settings-registry.ts (soft); new P/settingsKeys/prs-15.ts and S/settingsKeys/prs-15.ts for the device-hosts flag (rule 10).

Tests (each fails on bf76608f6): maskText cases (emails, IPv4 and IPv6, `sk-` style keys, keys with dashes, no change to normal text); "device sources refuse non-local kinds while the flag is off"; "the Labs page shows a Background compaction switch bound to codeBackgroundCompaction, off by default".

Blocking review items: masking never changes the stored text, only the display; no `styles.css` edit (own css file); the flag default is off everywhere.

waitsFor: PRC-4, PGR-13, BG-DL, NM-D1, NM-S1 (registry); not-started INT-5a, INT-5b, TAB-6 (QF-H dropped: runner.ts is no longer edited; no MOS id).

---

### PRS-16: iOS: MCP gateway switch, relative times, often-offline machines

Covers: drift mobile:a18bb574b5, drift mobile:666a16d6bc; remote-devices-22 (the iOS part).

Confirmed at bf76608f6: iOS settings pages have no Labs or gateway switch (searched ios/ for gateway: none apart from comment text); `lastText` in Parity.swift:222 hard-codes "min ago", "hr ago", "d ago" while desktop uses `t('{n}m ago')`.

Sub-items (all build):
1. a18bb574b5: iOS settings page row for "MCP gateway (unverified)" through the same settings patch the desktop uses (`code-mcp` plugin key `gateway`).
2. 666a16d6bc: relative times through `RelativeDateTimeFormatter` (locale aware) with thresholds that match the desktop `lib/format.ts`.
3. remote-devices-22 iOS: the Backends list does not wait for or show a machine flagged "often offline" as failing (flag from PRS-3).

Files: ios/BoathouseKit/Sources/BoathouseKit/Parity.swift, ios/BoathouseKit/Tests/BoathouseKitTests/ParityTests.swift, ios/Boathouse/Views/Parity/SettingsMorePages.swift, ios/Boathouse/Views/Parity/SettingsPagesView.swift.

Tests (each fails on bf76608f6, `swift test --package-path ios/BoathouseKit`): "lastText for 59 s, 5 min, 3 h, 2 d in en and de uses the formatter", "gateway patch body is {plugins:{code-mcp:{gateway:true}}}", "an always-offline-flagged machine does not trigger the failing banner". A simulator build of the app target with signing off, as QF-F2 did.

Blocking review items: never signs anything; no hard-coded English remains in `lastText`.

waitsFor: not-started GP-7 and INT-8 (both touch ios/BoathouseKit).

---

### PRS-17: Locale-aware sizes, durations, counts and lists: shared helpers and library formatters

PLAN.md split (item B): this package keeps the shared fmt helpers in shared/i18n.ts and the lib/ formatters (resources, uploads, composer, format, downloads, plugins, visibility, undoDelete) with the formatNumbers test. The component and page formatters and the toFixed ratchet test (native-mac-guards test and baseline) moved to PRS-20, which waits for this package. The drift keys are listed in both packages; each fixes the items in its own files.

Covers: drift web-a:110b80c2a4, 67ee179b5b, b1cdc6e21c, a84a7d40ce, d1a872624f; drift shared:0ec93e8f20.

Confirmed at bf76608f6: `fmtNumber` and `localeTag` exist (SH/i18n.ts:109-111) but 22 formatters use raw digits and `toFixed` (R/lib/resources.ts:24-29, uploads.ts:41, composer.ts:213, format.ts:68,98,107-108, downloads.ts:43, plugins.ts:65, visibility.ts:152, ContextBar.tsx:12, BotFiles.tsx:25, TrashList.tsx:11, HostPressure.tsx:12, ThemeSources.tsx:9, Diagnostics.tsx:16, SettingsAbout.tsx:17, WorktreeSettings.tsx:30, MediaRow.tsx:12, tab/Files.tsx:39, tab/claude.ts:82-84, computer/boxes.ts:15). German, French and Russian show "1.5 MB". `undoDelete.ts:30` and `computer/widgets.tsx:19` join lists with English words although `fmtList` exists (SH/i18n.ts:114).

Sub-items (all build):
1. One `fmtBytes`, `fmtCompact`, `fmtDuration` and `fmtRate` set on `fmtNumber` (Intl.NumberFormat with `localeTag`), and every formatter above calls it.
2. Both list joins go through `fmtList`.
3. A ratchet test that bans `toFixed` in user-visible text (a baseline of the allowed non-text uses such as SVG coordinates and CSS values), added as a native-mac guard.

Files: SH/i18n.ts, and the 22 renderer files listed above, T/formatNumbers.test.ts (new), T/native-mac-guards.test.ts and native-mac-guards.baseline.json. Revision 2 (review plan N5): `packages/desktop/src/test/native-mac-guards.test.ts` is now in plan.json for PRS-17 and PRS-20 (NM-S1 holds it in flight, so the tool gates both on NM-S1); the baseline json is soft.

Tests (each fails on bf76608f6): formatNumbers.test.ts "1536 bytes in de reads 1,5 KB and in en 1.5 KB", "compact counts in fr", "duration 90 s", "rate"; "undoDelete and widgets lists read 'a, b y c' in es"; the ratchet counts `toFixed` in user text and fails on the old tree (its baseline after the fix is the small allowed list). The existing G-23 guard for raw `Intl.DateTimeFormat` stays unchanged (this package adds no date formatting).

Blocking review items: no baseline raised; each formatter keeps its old English output in English (existing tests stay green); i18n catalog strings that embed a size use placeholders, not pre-joined text.

waitsFor: BG-DD (tab/Files.tsx), LG-RAIL (HostPressure.tsx), NM-D1 (guards baseline), NM-S1 (downloads.ts, format.ts, Diagnostics.tsx, guards); not-started NM-J1 (BotFiles.tsx).

---

### PRS-18: Right-to-left safe truncated labels

Covers: drift web-a:b4ee75e7fb, 89404fd409, d71edb43df, b03898f0f2.

Confirmed at bf76608f6: `dir=auto` appears only on Markdown blocks (Markdown.tsx:87-91) and iMessage rows; truncated labels (WorkRows.tsx tl-target, agent rows, session titles, subagent titles, PR labels, profile and bookmark names) inherit LTR, so an RTL title is cut at its start.

Sub-items (all build): a single rule `unicode-bidi: plaintext` with `text-align: start` on the truncating classes that hold user or model text (`.truncate`, `.tl-target`, `.tl-label`, subagent and PR label classes), in a new `ui/bidi.css` imported from `ui/index.ts`. This avoids editing about 60 component files. Names of the classes come from a list in the test.

Files: R/ui/bidi.css (new), R/ui/index.ts, T/bidi.test.ts (new).

Tests (each fails on bf76608f6): bidi.test.ts reads the stylesheet and asserts every selector in the label-class list has `unicode-bidi: plaintext` and `text-align: start`, and that every class used by a `title=` truncating element in the list exists in the renderer.

Blocking review items: no change to styles.css or any chat markup; the rule is not applied to code, paths or numbers.

waitsFor: none.

---

### PRS-20: Locale-aware sizes, durations, counts and lists: component formatters and toFixed ratchet

Split from PRS-17 (PLAN.md item B). Kind fix, size M. Same drift keys as PRS-17 (see its note).
Build: swap the hand-written size, duration and count text for the PRS-17 helpers in the component and page files named below, then add the toFixed ratchet to `native-mac-guards.test.ts` (new violations fail; the baseline file lists today's, only ever shrinks).
Files: R/components/ContextBar.tsx, BotFiles.tsx, TrashList.tsx, HostPressure.tsx, ThemeSources.tsx, R/pages/Diagnostics.tsx, SettingsAbout.tsx, R/plugins/voice/SettingsVoice.tsx, R/plugins/claude-code/WorktreeSettings.tsx, tab/MediaRow.tsx, tab/Files.tsx, tab/claude.ts, R/plugins/computer/widgets.tsx, boxes.ts, D/test/native-mac-guards.test.ts and its baseline.
Tests: one test per formatter swap with a non-English locale; the ratchet fails on a new toFixed.
waitsFor: PRS-17, NM-J1.

Revision 1, main-session call (DECISIONS "Parity fix plan after revision 1" item 7, row settings-misc-43): this package is the only one that lists `R/pages/Diagnostics.tsx`, so it owns the Diagnostics page, and it also builds the removal of the Dev mode gate. Evidence: T3 shows Diagnostics with no developer gate (refs/t3code, read as git objects: SettingsPanels.tsx around 2665-2688 has a "Diagnostics" section on the Maintenance page with a "View diagnostics" button; `routes/_chat.settings.diagnostics.tsx` is a plain route; `SettingsSidebarNav.tsx:132` lists it as a detail page of Maintenance; settingsSearch.ts:1171 finds it by search; no developer or Dev-mode check in any of them). At bf76608f6 Tabs hides it twice: `Settings.tsx:202-205` renders `<DiagnosticsPage>` only inside the `advanced/server` page, and `lib/nav.ts:14,21,24` lists `advanced/server` in ADVANCED_PAGES, shown only when Dev mode is on (evidence in merged-rows-3.json: "page stays behind Dev mode per BACKLOG-2 section 2", row settings-misc-43). "Match T3 fully" overrides that earlier cut, so it goes.
Build (added to this package): (a) move `<DiagnosticsPage save={save} />` from the `advanced/server` block to the `advanced` block of `R/pages/Settings.tsx` (the page everyone sees, next to Setup, as T3 puts it in Maintenance); the Raw health, Server and Logs, and Phone access blocks stay on the Dev mode page; (b) retarget the 13 `diagnostics.*` rows in `P/settings-registry.ts` (lines 365-377 at bf76608f6) from `'advanced/server'` to `'advanced'` so search lands on a page the owner can see (a one-token edit per row, soft file; the e2e snapshot regenerates); (c) `R/lib/nav.ts` gets `export const DIAGNOSTICS_PAGE = 'advanced' as const` so one test can pin it; (d) the three "Dev mode, Diagnostics" doc comments in Diagnostics.tsx, DiagnosticsOtlp.tsx and DiagnosticsResources.tsx are reworded; (e) no server change: `/api/health/diagnostics` and the signal route have no Dev mode gate at bf76608f6 (plugins/health/index.ts:111, 125). The signal route keeps its own limit to the server's child tree. The Diagnostics PAGE tests are in PRS-T1 (the gate is tested there, not by this package).
Files added: R/pages/Settings.tsx, R/lib/nav.ts, R/pages/DiagnosticsOtlp.tsx, R/pages/DiagnosticsResources.tsx, P/settings-registry.ts (soft), e2e/pr/settings-registry.snapshot.json (soft). Title and size stay (M).
Tests (fail at bf76608f6; kept small, the big test is PRS-T1's): `D/test/nav.test.ts` "DIAGNOSTICS_PAGE is a page visibleSettingsPages(false) lists" and the 13 registry rows point at it. Adding `D/test/nav.test.ts` to this package's files.
waitsFor now: PRS-17, NM-J1, PAT-10 (both edit Settings.tsx; PAT-10 is the Direct-quit package).

### PRS-21: moved back into PRS-3

Revision 1 (review tf-rs item 2): PRS-21 is removed. SSH editor targets (remote-devices-25) are built in PRS-3 with the hello fields, because both edit packages/daemon/src/main.ts, machines.ts and mesh.ts. Owner check: a real SSH computer (terminal-files-56 in ownerQA).

### PRS-22: Updates, row 53: snapshot and rollback, `tabs update`, remote update route

Revision 1 (review tf-rs item 3): split from PRS-6 and from the earlier PRS-22; this package now holds row 53 only. Kind fix, size M. Row remote-devices-53. New files (they do not exist at bf76608f6): S/plugins/recovery/update.ts, packages/daemon/src/tabs/update.ts (git ls-tree confirms neither).
Build: (a) snapshot the database files before an update and restore them with the old version when the trial fails (the daemon does it while the service is stopped, db.ts untouched; daemon update.ts); (b) `tabs update [version] --channel --allow-downgrade --yes` on the host: a new `update` case in the command switch of packages/daemon/src/tabs/main.ts (lines 61-78 have none) calling the new tabs/update.ts; (c) "Update server" for any linked server, not only SSH environments (new route in S/plugins/recovery/update.ts through the mesh relay, owner-only).
Revision 2 (review tf-rs B, C): (1) the route has a mount point: `plugins/recovery/index.ts` registers every recovery route inside `routes(app, ctx)` (line 139; the service routes are at 151-162), so a new file serves nothing until `index.ts` imports it and calls it. `recovery/index.ts` is in the files: ONE import and ONE registration call (`registerUpdateRoutes(app, ctx)`), nothing else changes. QF-H (in flight) holds that file, so the tool gates PRS-22 on QF-H. (2) The owner-only route (`POST /api/recovery/update`) and its forward to a linked server carry an optional `channel` (the track, `'build'` by default as in `updateCheckout(io, channel = 'build')`) next to the optional version and `allowDowngrade`; the receiving server applies the same body. PRS-23 builds on it. (3) The daemon learns the server's data root from the route: the route passes `ctx.cfg.dataRoot` to the daemon as `--data-root` (the flag exists at daemon/src/cli.ts:43 and :56, resolved by `resolveDataRoot(env)`), so the daemon never guesses a path; the same flag serves `tabs update`. (4) Tests live in NEW files so no shared test is edited: D/update.snapshot.test.ts, D/tabs/update.test.ts and S/plugins/recovery/update.test.ts (tabs.test.ts is PRS-T2's; PRS-22 does not edit it).
Files: S/plugins/recovery/update.ts (new), S/plugins/recovery/index.ts (one import and one call), packages/daemon/src/update.ts, packages/daemon/src/tabs/update.ts (new), packages/daemon/src/tabs/main.ts, R/components/UpdateEverything.tsx, R/plugins/devices/Environments.tsx, and their tests (D/update.snapshot.test.ts, D/tabs/update.test.ts, recovery/update.test.ts; all new).
Tests (fail on bf76608f6): "database files are copied before the swap and restored on a failed trial"; "tabs update parses version, channel and the flags"; "update route is owner-only, takes an optional channel and forwards it to a linked server"; "the update route is mounted" (a request to the real recovery routes reaches it).
Blocking review: restore never runs unless the trial failed; the route is owner-only; no real launchctl in tests.
waitsFor: PRS-6, PRS-7 (daemon tabs/main.ts is also edited there), PRS-19 (tabs/main.ts).

### PRS-23: Updates, row 54: update tracks and the schema-aware downgrade block

Revision 1 (review tf-rs item 3): split from PRS-22. Kind fix, size S. Row remote-devices-54.
Build: (a) the Update track switch also sets the track on connected machines: desktop main (M/updaterLogic.ts, M/updater.ts) and the About page (SettingsAbout.tsx, lib/updates.ts) call PRS-22's owner-only route `POST /api/recovery/update` on every linked server with the `channel` field that PRS-22 added (revision 2: that is the carrier; the receiving server applies it through `tabs update --channel`); (b) a track switch or downgrade is blocked when the database schema is newer than the target build. Revision 2 (review tf-rs C): there is NO update manifest at bf76608f6 (`daemon/update.ts` fast-forwards a git checkout), and the only schema number is `user_version` in `server/src/db.ts` (core file, never edited here; `migrate()` at db.ts:97-113 refuses `cur > migrations.length` with "database schema vN is newer than this app supports"). Source of the numbers, all read-only: the TARGET build's schema is the entry count of `MIGRATIONS` in `git show <target>:packages/server/src/db.ts`, counted by a pure `migrationCount(source)` in daemon/update.ts (db.ts:76 declares `export const MIGRATIONS: ((db: DB) => void)[] = [` at the parent); the CURRENT schema is `PRAGMA user_version` of the data file read with a read-only SQLite open under the `--data-root` PRS-22 passes. If either number cannot be read (parse failure, ref not fetched, no data file), the answer is unknown and unknown means refuse unless `--allow-downgrade`. The About page shows the refusal text.
Files: packages/daemon/src/update.ts, S/plugins/recovery/update.ts (the `channel` handling PRS-22 created; revision 2), D/main/updater.ts, D/main/updaterLogic.ts, R/pages/SettingsAbout.tsx, R/lib/updates.ts, and their tests (T/updaterLogic.test.ts, new D/update.schema.test.ts for the downgrade case, new S/plugins/recovery/update.channel.test.ts). PRS-23 adds no route, so recovery/index.ts is not listed.
Tests (fail on bf76608f6): "track change reaches linked servers" (desktop main posts the channel to each linked server; the receiving route applies it); "a downgrade over a newer schema is refused, an unreadable schema is refused, and --allow-downgrade overrides" (D/update.schema.test.ts, with `migrationCount` fed a fixture db.ts source).
waitsFor: PRS-22 (daemon update.ts), PRS-19 (M/updater.ts, updaterLogic.ts).

### PRS-24: Per-area read and operate levels for paired devices

Revision 2 notes (review plan non-blocking 7, tf-rs non-blocking 4): the new `method` parameter of `scopeAllows(ctx, p, path, method?)` is OPTIONAL and absent means today's behaviour, because `peers.test.ts` and `botcomputer.test.ts` call it with three arguments and both stay unchanged and green. WebSocket upgrades authenticate through their own `makeAuthenticate` (without `scoped`, for example `ports.ts:117-135`) and already refuse scoped tokens, so the read level need not cover them; `levels.routes.test.ts` says so in one comment so the omission is deliberate.

Added by the main session on revision 1 (DECISIONS "Parity fix plan after revision 1" item 6). Kind fix, size M. Covers: remote-devices-15 (the levels half; the test half is PRS-T1).

Why a new package: the package that owns device scopes is PRS-1 (devices/index.ts, pairing.ts, SettingsDevices.tsx). It already has 12 files and nine sub-items, and PRS-2 edits the same server files, so a tenth concern would not fit one agent and one round. PRS-24 therefore waits for PRS-1 and PRS-2 and builds only the levels.

Confirmed at bf76608f6: a paired device carries `scope` only (S/plugins/devices/index.ts:23, :390 `principalScopes` for `mesh`, `chat`, `files`, `settings`; claude-code/index.ts:95 for `code`; protocol index.ts:1324 Principal, :1339 Device, :1369-1378 PairScope and PairStartRequest). `scopeAllows(ctx, p, path)` (S/auth.ts:99-103) judges the path prefix only, never the method, and its single caller is http.ts:175 (and :204 for `/events`). So a device paired for the `chat` area may POST `/api/send`, resolve approvals and delete memories; T3 has per-area read and operate levels. It only narrows access, so no owner call is needed (DECISIONS item 6).

Sub-items (all build):
1. A level `read` or `operate` per paired device. Absent means `operate`, which is today's behaviour exactly. The level is set when the pairing code is minted (pair/start takes `level`, with the scope), stored on the device row, shown as a badge next to "Reaches:" and changeable by the owner afterwards (read-only to operate and back), never by the device itself. The level narrows: it never widens a scope and never applies to an owner principal without a scope.
2. Enforcement on the server, in one place. `scopeAllows` gets the request method. A `read` device passes GET, HEAD and OPTIONS on its area's prefixes and refuses every other method with 403 `forbidden`, message "This device can only read here", and an audit `scope_denied` line with `{ path, scope, level }`. SCOPE_BASE (`/api/devices/me`, `/api/instance`) and the `/events` stream stay open at read level. A POST that only reads (a search or a batch lookup) is listed by its plugin in a new optional `principalReadPosts` map (same shape as `principalScopes`); the default is that no POST is read-only.
3. Generic hook first, in its own commit (rule F5): passing the method through `scopeAllows` and `principalReadPosts` in `plugins/types.ts` touch two core-adjacent files (`auth.ts`, `http.ts`), so that commit changes nothing for a token without a level, and the feature code (devices plugin: level on the row, pair/start, `principal()` returning the level) comes after it.
4. Types without shared-type edits in the soft protocol barrel (soft-file rule): new `P/pairLevel.ts` holds `PairLevel`, `PAIR_LEVEL_LABELS` ('Read only', 'Read and act'), `levelOf(principal)` and the intersection types for `PairStartRequest`, `PairCompleteResponse` and `Device`; `P/index.ts` gets one `export *` line.
5. Pair UI: SettingsDevices.tsx pairing form gets a "Can: Read only / Read and act" choice next to the scope choice, the device row a level badge and a change control; `api.pairStart` passes it. Strings in all 10 locales.

Files (real paths at bf76608f6; P is packages/protocol/src, S is packages/server/src, R is packages/desktop/src/renderer/src): S/auth.ts, S/http.ts (the one-line hook, own commit), S/plugins/types.ts, S/plugins/devices/index.ts, S/plugins/devices/pairing.ts, S/plugins/devices/devices.test.ts, S/plugins/devices/levels.test.ts (new), P/pairLevel.ts (new), P/index.ts (one export line, soft), R/plugins/devices/SettingsDevices.tsx, R/plugins/devices/devices.ts, R/api.ts (pairStart). Only if the PRS-T1 route-table test or this package's own test finds a read-only POST in an area: that plugin's index.ts (`principalReadPosts`), for example S/plugins/claude-code/index.ts for the `code` area. No settings key and no registry row (the level is a property of the device row, not a setting), so no PRC-4 wait.

Tests (each fails on bf76608f6, where scope has no level): `levels.test.ts` (S/plugins/devices) "pair/start with level read mints a code whose token is read-level and the row says read", "a read-level chat device gets 403 and a scope_denied audit line on POST /api/send, POST /api/approvals/x/resolve and DELETE /api/memories/x, and 200 on GET /api/agents", "the same device at operate, and a device with no level, behave exactly as before", "a read-level device keeps GET /api/devices/me, GET /api/instance and the events stream", "the owner can change a device's level but a device cannot change its own (PATCH from the device token gets 403)", "a level can only narrow: read plus scope code still refuses every route outside code". UI: a pure test for the label and badge text. The exhaustive "every mutating route of every area fails at read level" test over the real route table is PRS-T1's (remote-devices-15), after this package.

Blocking review items: the level is enforced on the server, not only in the UI; the check runs before the route handler and cannot be skipped by method override headers, HEAD tricks or a path with dot segments or encoded slashes (the same path normalisation as the `tabs` command check at http.ts:177); an absent level never changes behaviour; a device cannot raise its own level; the pairing code is never in a log or audit line.

waitsFor: PRS-1, PRS-2 (devices/index.ts, pairing.ts, devices.test.ts, SettingsDevices.tsx, devices.ts), QF-F1 (S/bridge.ts, devices index.ts, pairing.ts, devices.test.ts), NM-S1 (SettingsDevices.tsx). The tool adds the in-flight gates for auth.ts and http.ts from the file list.

---

### PRS-R1: moved to alreadyFixed

PLAN.md (item A): remote-devices-11, settings-misc-01, settings-misc-02 and settings-misc-25 are alreadyFixed in plan.json (the code exists; they are red only through tests that BG-DL owns). There is no package. After BG-DL merges, re-run the tailscaleServe, settingsPages, settingsRegistry and shortcuts tests; a residual red goes back to BG-DL. The text below is kept as reference.

Covers: remote-devices-11, settings-misc-01, settings-misc-02, settings-misc-25.

All four are DONE in the product and red only through tests named in baseline/build-68a506a21/bg-dl.names: "serve: version warning + nonzero exit still succeeds when proxy is on" (tailscaleServe.test.ts), "core owns every Settings page label; plugins only join pages that exist", "everyday settings are the task pages, and the core five keep one plain line each", "no owner-facing string names a page that was removed" (settingsPages.test.ts), "every registry id is marked in the renderer exactly once, and nothing else is" (settingsRegistry.test.ts) and "every app chord has a description in the one registry the sheet, Settings, setup and the Bot skill read" (shortcuts.test.ts). BG-DL owns them. This package changes no code: after BG-DL merges it re-runs those test files and, only if one is still red, reports it back to the main session.

Files: T/tailscaleServe.test.ts, T/settingsPages.test.ts, T/settingsRegistry.test.ts, T/shortcuts.test.ts.

waitsFor: BG-DL (all four), KB-1 (shortcuts.test.ts).

---

### PRS-T1: Tests for devices scopes, environments map, device tools, storage cleanup and diagnostics

Covers: remote-devices-15, remote-devices-16, remote-devices-42, settings-misc-41, settings-misc-43.

Each row's test, and the behaviour it may show missing (then the package builds it):
- remote-devices-15 (revision 1, main-session call item 6: a real test now, no longer "report"): scopes `chat`, `files` and `settings` (devices/index.ts:390 `principalScopes`, protocol index.ts:1369) have no test. Test each allows its own areas and refuses others, and that the Reaches badge text follows. The per-area read and operate levels are built by PRS-24 (new package; this package waits for it). Here, in the new file `S/plugins/devices/levels.routes.test.ts`, write the exhaustive check on the real route table: for each of the five areas (`code`, `mesh`, `chat`, `files`, `settings`), build the server with its real plugins, list every registered route whose path an area's `principalScopes` reaches, and assert (a) a device token at level `read` gets 403 and a `scope_denied` audit line on every non-GET route of that area, except the routes PRS-24 names in `principalReadPosts` (each of those is asserted to change nothing: compare collections before and after); (b) the same token passes every GET of that area; (c) a level `operate` token and a token with no level pass exactly what they pass at bf76608f6 (compare against the area allow-list); (d) the `/events` stream and `/api/devices/me` stay open at read level. The test lists the routes it found, so a new mutating route added later cannot be skipped: it fails if a route's method is not covered by a case. If this test finds a mutating route at read level that PRS-24 did not close, this package builds the fix in the plugin that owns the route (add that file to its list; keep it to the one route).
- remote-devices-16: Environments.tsx map, pin and MCP address. Extract the pure parts (ordering with pins, node layout, MCP url) and test them; drag-to-link stays unbuilt (the row calls it optional; see the not-applicable list).
- remote-devices-42: the agent `device_*` tools are only tested by name lists. Test the gate (off by default), `device_list`, `device_screenshot` with a fake runner, and that `device_tap` refuses without idb with the stated message.
- settings-misc-41: `runCleanup`, `cleanupTick` and the report in wtcleanup.ts have no test. Test retention rules and the sweep with a fake clock and a temp worktree folder. If a test shows a live checkpoint can be removed, build the guard (the drift list has "cleanup removing live checkpoints" as a medium item for another area).
- settings-misc-43 (revision 1, main-session call item 7): `/api/health/diagnostics`, the signal route and the history list are untested. Test the route shapes and that signals go only to the server's own child tree. It no longer tests "the Dev mode gate". T3 shows Diagnostics with no developer gate (see PRS-20: SettingsPanels.tsx Diagnostics section on its Maintenance page, a plain settings route, no Dev mode check), so Tabs shows it too, and this package tests that: `D/test/diagnosticsGate.test.ts` (new) asserts `DIAGNOSTICS_PAGE` is in `visibleSettingsPages(false)`, that every `diagnostics.*` registry row targets a page `visibleSettingsPages(false)` lists, and that `advanced/server` (Raw health, Server and Logs) is still a Dev mode page; `e2e/pr/diagnostics-page.spec.ts` (new, own port and data root, Dev mode off) opens Settings > Advanced and sees Child processes, Process history, Failure summary and Logs, and a settings search for "child processes" lands there. PRS-20 builds the removal; this package waits for it. If either test fails after PRS-20 merged, this package fixes the page and says so.

Files: S/plugins/devices/devices.test.ts, S/plugins/devices/levels.routes.test.ts (new), S/plugins/devicepanel/sim.test.ts, S/plugins/claude-code/wtlifecycle.test.ts, S/plugins/claude-code/wtcleanup.ts (only if a test shows a bug), S/plugins/health/check.test.ts, T/environments.test.ts (new), T/diagnosticsGate.test.ts (new), e2e/pr/diagnostics-page.spec.ts (new).

Fix tests: none; this is a test package. Review items: tests use fake runners and temp folders only; no real simctl, idb or process signals to non-child processes.

waitsFor: QF-F1 (devices.test.ts), PRS-24 (levels; devices.test.ts), PRS-20 (Diagnostics gate, Settings.tsx and the registry rows).

---

### PRS-T2: Tests for the tabs command, installer metadata and Settings behaviour

PLAN.md note: settings-misc-29 (custom text-generator provider add UI) left this package; it is handed to MOS. Test the model choice rows only.

Covers: remote-devices-44, remote-devices-45, remote-devices-46, remote-devices-47, remote-devices-51, settings-misc-08, settings-misc-22, settings-misc-24, settings-misc-56, settings-misc-29.

- remote-devices-44, 45: `serve()`, `up()`, `status` and `openFolder()` (D/tabs/serve.ts, main.ts:14-32,60-66) are never run by a test. Test them with an injected spawn and fetch; no server is started.
- remote-devices-46: `thread start`, `send`, `show` and `configure` (D/tabs/thread.ts) against a fake server.
- remote-devices-47: `theme`, `feedback`, `triage` and browser commands (D/tabs/misc.ts).
- remote-devices-51: the installer scripts and package metadata (packaging/install.sh, homebrew/tabs.rb, winget yaml, scripts/package.mjs): a static test that every file names the same version source, the same binary name and says "unverified" while unpublished (docs/cli.md:9). It never runs the installer.
- settings-misc-08: confirmation toggles, quit mode, sidebar grouping and order (display-settings.test.ts covers only time format and usage bars).
- settings-misc-22: the chat settings (send shortcut, tool-call filter, large paste, response streaming, bot tool calls): each setting changes its effect, not only the registry list.
- settings-misc-24: diff layout, context, hide tests and colorblind settings reach the diff view.
- settings-misc-56: ArchivedSessions list, restore and delete, and the Bot archive path.
- settings-misc-29: the text-generator rows: the cited test (providers/caps.loop.test.ts:20) is a PDF test, so write the correct one for the background model and writer model choice. The known-red "no job resolves its own model" is BG-SV3's; MA-5 owns "background work runs on any model". The custom provider add UI is not applicable (list below).

Where a test shows an effect missing, this package builds it (the section for each row names the file; the package reports it in its PR).

Files: D/tabs/tabs.test.ts, D/tabs/serve.ts, thread.ts, misc.ts; T/display-settings.test.ts, T/settingsChat.test.ts (new), T/codeDiffSettings.test.ts (new), T/archivedSessions.test.ts (new), T/cliPackaging.test.ts (new).

Review items: no shell heredocs in the package's work; test corpora of risky strings only in files written with the Write tool; no network.

waitsFor: none.

---

## Not applicable

| key | reason |
|---|---|
| remote-devices-08: hosting the relay service | An outside service that does not exist here (DECISIONS reason 3). The client half is built in PRS-8 and labelled unverified. |
| remote-devices-32: ends when T3 Connect is unlinked | Tabs has no T3 Connect or relay account (t3-parity.md non-goal; the Tailscale route is the substitute). |
| remote-devices-48: Windows Task Scheduler service | No Windows build (docs/shipping.md:117,119; docs/cli.md:10). |
| remote-devices-57: Windows GPO and registry delivery, ADMX and ADML templates | Same: no Windows build. |
| remote-devices-58: `connect:false` limit | No relay account in Tabs. |
| remote-devices-58: `telemetry` limit | Tabs sends no telemetry (settings-misc-46 is already not applicable). |
| (struck in revision 2: remote-devices-58 `previewTunnel` limit is BUILT in PRS-19, `lib/previewTunnel.ts` and `ports.ts:93` exist) | |
| remote-devices-16: drag-to-link on the map | The row calls it optional; linking exists through PeersSettings and PRS-2. If the owner wants the gesture, it becomes a small package later. |
| settings-misc-29: custom text-generator provider add UI | DECISIONS: "The 2026-11-28 cut of pasted API-key providers (PR #1263) stands"; MA-2 only makes the existing Other server route work. |
| remote-devices-58: worktree layout commands limit | T3's layout commands have no Tabs counterpart beyond the approval gates and `maxRuntimeMode`, which PRS-19 builds. |

## Already fixed

None. Every row and drift key was still open at bf76608f6 (checked by reading the code named in each section).

## ownerQA (NEEDS_REAL_ACCOUNT, checked by hand at the end)

- remote-devices-18: SSH environment against a real SSH host (sshenv fake-ssh tests pass).
- remote-devices-33: iOS app as a remote client: transcript, diff, review, approvals, browser and pull request views on a Simulator or device; the remote-session terminal on the phone is not built, so confirm what the owner expects.
- remote-devices-35: Live Activity (needs APNs and a signed device).
- remote-devices-36: Agent Activity widget (App Group on a signed device).
- remote-devices-37: Subscription usage and spend widgets (signed device).
- remote-devices-38: Home Screen widgets render (device).
- remote-devices-39: share sheet, quick actions and universal links (the domain is a placeholder, applinks:example.invalid).
- remote-devices-43: device sources (SSH, cloud, pool) against real hosts.
- settings-misc-30: 1Password secret providers against the real `op` sign-in.
- settings-misc-31: secret references in fields with a real provider.
- settings-misc-38: external quota sources against a real service.
- Also by hand after the packages merge: PRS-4 Android with a real emulator, PRS-13 cloud voice providers with a real key, PRS-6 a real launchd service and a real remote update.
