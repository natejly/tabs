# Multi-device Boathouse: one home, paired computers, a chosen agent box

Status: design, 2026-10-21. Branch `multi-device` off `build` (e5ebc06). Milestone 1 is implemented on this branch; later milestones are sized at the end.

Related: `2026-10-21-ios-app-design.md` (the phone is a device of the same kind; its `devices` plugin, `authenticate` and pairing routes are built here first), `2026-10-21-agent-desktops-design.md` (Docker boxes on the server host; untouched here, moved to the agent box in M2), `2026-10-22-voice-design.md` (client slots by platform; untouched).

## What exists on `build`

- The server is one process over one SQLite file in `~/.grokbot-clone`: chats, memory, settings, vault, audit. The desktop either spawns it (Local mode) or points at another machine's server (Remote mode, `SettingsAdvanced.tsx › ServerSection`) by pasting the owner token from that machine's `server.json`.
- Every desktop runs a daemon that dials the server with a short-lived machine credential (`bridge.ts`, `/uc/*`, minted with the owner token at `POST /api/uc/credential`). The server keeps a `machines` table and routes every host request to `connectedMachine()`: the most recently seen daemon, whichever computer that is.
- Docker sandboxes, live view and the `computer` tool run on the server host only.
- Four separate owner-token checks in `http.ts`; `/events` takes `?token=` for the browser `EventSource`.
- Vault reveal and Touch ID enrol are loopback-only (`isLoopback` in `plugins/vault/index.ts`); one Mac can be enrolled.

## Decisions

**Home device = the computer that runs the server.** Source of truth by construction: no sync protocol, no conflict rules. A second computer is a desktop in Remote mode, which already exists; what changes is how it gets in (QR pairing, a revocable device token instead of the owner token) and what runs where.

**Device = machine.** A paired computer's device id is its daemon's machine id (the desktop sends its `machine-id` at pair time). One row in the Devices list therefore has the token (revocable), the daemon (online or not) and the "agent box" choice. A phone pairs the same way but has no daemon, so it can never be an agent box. The home computer is the machine whose `/uc/hello` arrived over loopback (`Machine.home: true`); it has no device token.

**Agent box = the machine host tools run on.** `Settings.agentBox` (machine id, `null` = home) is the default; `Agent.agentBox` overrides it per Bot. M1 routes the `local-exec` slot (`host_shell`, `host_read_file`, `host_list_directory`, `host_write_file`). iMessage and Chrome import keep going to the home Mac (that is where Messages and Chrome are). Docker boxes and workers follow in M2.

**Offline box: fall back to home, loudly.** The device is resolved in the host tools' `prepare` hook, before the approval gate, so the card the owner approves names the device the command will run on. If the chosen box is offline and home is online: the input gets `device: "<home label> (agent box <box label> is offline)"`, a `notice` entry lands in the chat, and `agent_box_fallback` is audited. If nothing is online the existing "Your computer is offline" error stands. Fallback is never silent: the chip, the card and the audit row all say so.

**Each run shows its device.** `prepare` writes `device: <label>` into the resolved input. That is what the approval card shows (`detail`), what the `tool_call` entry stores, what `ToolCard` renders as a chip and what the `tool_call` audit row carries. No new entry fields, no core plumbing.

**Secrets stay home.** A host tool input holding `{{vault:...}}` is refused in `prepare` when the resolved device is not the home machine ("Secrets stay on your home device; this would send <name> to <device>"). Per-device grants are a later milestone. Vault reveal and enrol stay loopback-only; `POST /api/uc/credential` is owner-only except a device minting for its own machine id.

**Tailscale only.** The server keeps binding 127.0.0.1; the home Mac runs `tailscale serve --bg 4000`. The desktop's Devices page refuses to show a QR while `tailscale serve status` shows Funnel on, and `POST /pair/complete` is refused unless the request came over loopback or carries `Tailscale-User-Login` (which `tailscale serve` sets for tailnet callers and Funnel traffic lacks). `?token=` on `/events` accepts device tokens too (the paired desktop's `EventSource` cannot set headers; the phone uses the header). That is a deliberate difference from the iOS spec and strictly better than today, where the query carries the owner token.

**Approvals follow the owner.** Every device gets every `entry` over SSE and may call `/api/approvals/:id/resolve` and `/rule`. Touch ID-strength cards can only be answered on the enrolled Mac (unchanged); other devices show "Needs Touch ID on <Mac>" as the iOS spec describes. Multiple enrolled Macs are M3.

## Server

### Auth (`packages/server/src/auth.ts`, new)

```ts
export type Principal = { kind: 'owner' } | { kind: 'device'; deviceId: string }
export function makeAuthenticate(ctx, ownerToken): (token?: string) => Principal | null   // owner (timing-safe), else plugins' `principal(ctx, token)`
export function ownerOnly(): MiddlewareHandler        // 403 unless c.get('principal').kind === 'owner'
export function isLoopback(c): boolean               // moved from plugins/vault/index.ts, which re-exports/imports it
```

`http.ts`: the `/api/*`, `/events` and plugin-route checks call the one `authenticate` and set `principal` on the context; `makeAuthed` stays for plugin websocket upgrades. `publicRoutes?(app, ctx)` manifest hook is mounted next to `hookRoutes`, before auth. `ownerOnly` on `POST /api/devices/pair/start`, `GET /api/devices`, `DELETE /api/devices/:id`, and `POST /api/uc/credential` unless `body.machineId === principal.deviceId`. The SSE loop re-runs `authenticate` each heartbeat and ends the stream once the token no longer resolves. `auth_failure` audits carry `scope: 'owner' | 'device'`. A test pins the unauthenticated path list to `/health`, `/hooks/:id`, `/pair/complete`.

### `devices` plugin (`packages/server/src/plugins/devices/{index.ts,pairing.ts}`)

- Collection `devices`: `{ id, label, platform, tokenHash, createdAt, lastSeenAt, pairedVia?, revokedAt? }`. Token stored as SHA-256 only; `lastSeenAt` touched at most once a minute.
- `POST /api/devices/pair/start` (owner) `{ url }` → `{ code, url, expiresAt }`. Code: 6 digits, single use, 5 min, in memory, one live code at a time; three wrong attempts burn it, 10 attempts/min per IP. A `machineId` already known as a machine or device is refused (409), so a pairing can never take over the home daemon. `url` is echoed only (the desktop detected it).
- `POST /pair/complete` (public) `{ code, label, platform, machineId? }` → `{ deviceId, deviceToken }`. Loopback or `Tailscale-User-Login` required; 10/min per IP. `deviceId = machineId ?? uid()`. Audits `device_paired { deviceId, label, platform, tailscaleLogin }`.
- `GET /api/devices` (owner) → `Device[]` merged from `devices` and `bridge.listMachines()`: `{ id, label, platform, kind: 'home' | 'computer' | 'phone', online, lastSeen, canRunAgents, revocable }`. The home machine appears from its machine row alone.
- `DELETE /api/devices/:id` (owner): sets `revokedAt`, deletes the machine credential (`bridge.revokeCredential(id)`), audits `device_revoked`. Next request from that device is 401; its daemon exits with code 3; its SSE stream ends at the next heartbeat.
- `principal(ctx, token)` hook answers for unrevoked device tokens.

### Agent box routing (core)

- Protocol: `Settings.agentBox: string | null` (default `null`), `Agent.agentBox?: string | null`, `Machine.home?: boolean`. `settings.ts` schema and `agentPatch` in `http.ts` accept them.
- `Bridge`: `hello()` takes `home: boolean` (from `isLoopback`); `connectedMachine(preferred?)` returns the preferred machine if connected, else the home machine if connected, else the most recent; `request(frame, { machineId? })`; `resolveBox(agent)` → `{ machine, fallbackFrom?: Machine } | undefined` using `agent.agentBox ?? settings.agentBox ?? home`; `revokeCredential(machineId)`.
- `LocalExec`: `exec` options gain `machineId?`; `read`, `ls`, `write` take an optional trailing `o?: { machineId?: string }`. `zshExec` passes it through to `bridge.request`.
- `plugins/mac/tools.ts`: a shared `prepare` on all four tools resolves the box, refuses vault placeholders off-home, posts the fallback notice and audit, and returns `{ ...input, device: label }`; `run` passes `machineId` through. `detail` keeps `device` visible on the card.

## Desktop

- `main/tailscale.ts`: find the CLI (`/opt/homebrew/bin/tailscale`, `/Applications/Tailscale.app/Contents/MacOS/Tailscale`), `status({ selfDnsName, connected, serveUrl, funnel, installed })` from `tailscale status --json` and `tailscale serve status --json`, `serve(port)` runs `tailscale serve --bg <port>`. Pure parsing in `tailscaleStatus()` is unit-tested.
- `main/pairing.ts`: `pairWithHome({ url, code })` normalises the URL, `POST /pair/complete` with `{ code, label: hostname(), platform, machineId }` (the same `machine-id` file the daemon uses), then `setRemoteServer({ url, token: deviceToken })`. Takes effect after restart like Remote mode today.
- IPC and `DesktopApi`: `tailscaleStatus()`, `tailscaleServe()`, `pairWithHome(s)`, `machineId()`.
- Renderer: new Settings page **Devices** (main list, not Tweaker; `nav.ts`), with the device table (dot, name, kind, last seen, Agent box badge, "Set as agent box" / "Use home", Revoke with confirm), **Pair a device** (needs Tailscale serve on: shows the serve button or the command to copy; then a QR of `boathouse://pair?url=<url>&code=<code>` plus the code and URL as text, countdown to expiry) and **Pair this computer with a home device** (URL + code fields, Pair, "Restart to switch"). The Tweaker Computers page drops its machine list (the Devices page owns it) and keeps Local execution and Bot computers. BotEditor (Tweaker) gets an "Agent box" select: Default (home or the global box) / each computer. `ToolCard` shows an `on <device>` chip when the input has `device`; `summarizeAudit` appends it for `tool_call` rows. QR via the `qrcode` package (renderer only).
- Guide: a "Devices and the agent box" section in `docs/guide/BOATHOUSE.md`.

## Tests (node:test, one file at a time)

- `plugins/devices/devices.test.ts`: code single-use, expiry, three-strikes burn, per-IP limit; complete refused without loopback or Tailscale header; device token works on `/api/agents`, `/events?token=`, a plugin route; refused on `pair/start`, `GET/DELETE /api/devices`, `uc/credential` for another machine, allowed for its own; revoke → 401, credential gone, open SSE ends within a heartbeat; `auth_failure scope:'device'`; audit rows never contain a token; unauthenticated path list pinned.
- `bridge.test.ts`: explicit `machineId` routes to that queue; home preferred over newer non-home; `resolveBox` fallback.
- `plugins/mac/mac.test.ts`: `prepare` sets `device`; offline box → notice entry, `agent_box_fallback` audit, home label with the offline note; vault placeholder off-home refused; per-Bot override beats the global default.
- `desktop/src/test/devices.test.ts`: Tailscale status parsing (connected, serve URL, funnel on), pair-link parsing, device row labels.
- `core.clean.test.ts` must still pass (nothing crew-shaped was added to core).

## Milestones

1. **Pair a second computer and make it a Bot's agent box** (this branch): everything above. Done when a laptop pairs by code, shows as online in Devices, is picked as the agent box for one Bot, and that Bot's `host_shell` runs there with the device shown on the card and in the audit log; unplugging the laptop makes the next call fall back to the home Mac with a notice.
2. **Agent desktops and workers on the box** (medium): the daemon gains a `docker` capability; the `sandbox:docker` provider runs its `docker` CLI through the bridge to the agent box, so boxes, live view and the `computer` tool follow the box. Background workers (delegation) run where their Bot's box is. Idle and cap rules from the agent-desktops spec apply per box machine.
3. **Approvals and Touch ID on any Mac** (small): per-device Touch ID enrolment (one key per device id), so a Touch ID card is answerable on whichever enrolled Mac the owner is at; a card shows which devices can answer it.
4. **Explicit grants** (medium): per-device checklist of what may leave home (vault secrets by name, Chrome logins) shown on the Devices page; the `prepare` refusal turns into "granted or ask".
5. **Phone** (the iOS spec's M1 onward) on the same `devices` plugin: `'ios'` platform, APNs, read-only app first.
6. **Device health in chat** (small): a rail/status line per Bot naming its box and whether it is online, and an inbox item when a chosen box has been offline for an hour.
