# Remote access and devices: verified table (T3 vs Tabs)

Checked = I read or grepped the cited Tabs code myself. "sampled" = checked by search only. Corrections marked CHANGED.

| id | name | final status | checked | note |
|---|---|---|---|---|
| 01 | Host/client split, many environments | have | yes | backends.ts, mesh.ts, machines.ts confirmed |
| 02 | T3 Connect relay | not_applicable | yes | t3-parity.md non-goal |
| 03 | Every account machine connects itself | have | yes | POST /api/mesh/join in mesh.ts:234 |
| 04 | Headless machine without sign-in | have | yes | daemon cli.ts join/service |
| 05 | Approve new devices | have | yes | pairing.ts 5 min TTL, 3 wrong tries |
| 06 | Machine limit / plan link | not_applicable | no | account billing |
| 07 | Staged connection diagnostics | partial | yes | no Check connection UI anywhere in renderer; reachable() only a bool |
| 08 | Webhook forwarding held offline | partial | sampled | no relay |
| 09 | Pairing links, codes, QR | have | yes | QRCode in SettingsDevices.tsx:126 |
| 10 | LAN / network access switch | have | yes | bind.ts listenExtra, tailnet-only by design |
| 11 | Tailscale Serve | have | yes | tailscale.ts serve() `tailscale serve --bg` |
| 12 | Several routes per machine | partial | sampled | iOS fallback only |
| 13 | Pair over T3 Connect | not_applicable | no | |
| 14 | Authorized clients/sessions | have | yes | TOKEN_TTL_MS 30 d, REFRESH_GRACE_MS, descendants() |
| 15 | Scoped permissions | partial | sampled | code/mesh scopes only |
| 16 | Environments page | partial | sampled | list yes, no map |
| 17 | Rename environment | have | sampled | |
| 18 | Desktop-managed SSH | missing | yes | no ssh/ssh_config/ControlMaster hit in packages, ios, scripts, docs |
| 19 | WSL backend | not_applicable | no | no Windows build (shipping.md) |
| 20 | Desktop as remote only | partial | yes | no noLocalServer/remoteOnly setting |
| 21 | Load balancing across machines | partial | yes | Auto is not load-aware; memory.ts is local only |
| 22 | Often-offline machines do not block | have (CHANGED from partial) | yes | offlinewait.test.ts: offline computer is not a crash, session waits, no restart budget, continues on return; machines.ts OFFLINE_REASON |
| 23 | Host pressure warnings | partial | yes | memoryPct served by routes.sessions.ts:95 but no renderer use; admit() confirm only |
| 24 | Resilient connection runtime | have | yes | sseController.ts jittered backoff, token grace, iOS backoff tests |
| 25 | Open remote project over SSH | missing | yes | openInEditor.ts only vscode:// and cursor:// local paths |
| 26 | Browser tabs on remote env | partial | sampled | |
| 27 | Port forwarding/discovery | partial | yes | ports.ts local lsof; no forward/tcp proxy hit anywhere |
| 28 | Linked environments | have | yes | peers.ts, routes.peers.ts |
| 29 | Read linked threads w/o pairing | have | sampled | |
| 30 | Continue thread on other machine | have | yes | move.ts, /sessions/:id/move, /accept-session |
| 31 | Outside agents over MCP | have | yes | outside.ts MAX_TOKENS 20, OutsideAgents.tsx exists |
| 32 | Guest links | cut | yes | t3-parity.md:185 non-goal |
| 33 | iOS/Android full remote client | partial | yes | ios-parity.md:68 session detail is status plus terminal; approvals exist via Needs you; no Android |
| 34 | Mobile push | have | yes | notify plugin ntfy, ownerphone.ts, codenotify.ts |
| 35 | Live Activities | missing | yes | no ActivityKit/WidgetKit in ios or packages |
| 36 | Agent Activity widget | missing | yes | WidgetCards.swift is in-chat cards, not WidgetKit |
| 37 | Usage widget | missing | yes | same |
| 38 | Agent-made Home Screen widgets | missing | sampled | T3 preview |
| 39 | Mobile OS entry points | partial | sampled | |
| 40 | Desktop thread notifications | have | yes | notify.ts Notification, notified.json |
| 41 | Live device panel | missing | yes | no simctl/adb outside policy.ts/destructive.ts deny lists |
| 42 | Agents drive devices | missing | yes | same |
| 43 | Remote device sources | missing | no | |
| 44 | CLI: run a server | partial | yes | bin/ has only boathouse-daemon; scripts/pair.ts, mesh-link.ts |
| 45 | t3 up/status setup | partial | yes | daemon status, service install |
| 46 | CLI scripting threads/projects | missing | yes | no thread CLI; outside MCP and HTTP cover it, value lowered to low |
| 47 | CLI diagnostics | partial | sampled | |
| 48 | Background service | partial | yes | service.ts is daemon-only; daemon restart now keeps sessions (supervisor, #1470) but the main server is still inside the app |
| 49 | Linux memory-pressure protection | missing (CHANGED from not_applicable) | yes | Tabs daemons do run on Linux (sliger-ubuntu) and spawn claude; daemon/src has no OOM score, MemoryMax or Nice |
| 50 | Keep host awake while agents work | missing | yes | powerSaveBlocker only in meetings.ts:42 (recording) |
| 51 | Install paths | partial | sampled | |
| 52 | Update from sidebar | partial | yes | updater.ts checkForUpdatesAndNotify, no button; "Check for updates" in SettingsPlugins is plugin updates |
| 53 | Update remote server from client | missing | yes | no selfUpdate/updateServer hit |
| 54 | Stable/Nightly tracks | partial | yes | env var only (updater.ts:21) |
| 55 | Continue threads after restarts | partial | yes | CHANGED wording: remote-machine sessions DO survive and are re-adopted (adoptRemote/adoptSession, #1414, #1470); local sessions go idle with "was interrupted by a server restart" and need Resume. Boot resume (ctx.ts loop.resume) is for Bot turns, not coding sessions |
| 56 | Provider CLI updates | missing | yes | only install hints (CLI_MISSING etc.) and GROK/CLAUDE autoupdater disabled |
| 57 | Managed policy delivery | not_applicable | no | |
| 58 | Managed policy limits | not_applicable | no | |
| 59 | Custom frontends | not_applicable | no | |
