# Pair once, reach every server (v1)

Problem: the owner runs more than one Tabs server (the Mac, and sliger-ubuntu's own server). A phone paired with sliger reaches only sliger. Goal: pair a client with any one server and get working access to every server the owner has linked, with their addresses.

## Trust model: linked servers vouch with per-server tokens

"The owner's network" is the set of servers the owner has **linked** to each other. Linking reuses pairing: on B, `pnpm pair --link` mints an owner code with the new scope `mesh`. On A, `pnpm mesh-link <B url> <code> [--reverse <url A as seen from B>]` makes A redeem it over the normal `/pair/complete`. A then mints a matching `mesh` row for itself and hands its token to B (`POST /api/mesh/hello`), so each side holds a sealed token for the other. A link token is a device row with `grant: 'owner', scope: 'mesh'`, so `scopeAllows` limits it to `/api/mesh/*` (plus its own `/api/devices/me`), and peer routes also check `scope === 'mesh'`. A stolen link token can't read chats or run tools. It can mint client tokens (see below), so it is guarded like an owner credential: sealed at rest and never logged.

A client token from A is never accepted by B as-is. Instead A **vouches**: when a paired client calls `POST /api/mesh/join` on A, A calls `POST /api/mesh/issue` on each peer with its link token. B creates an ordinary device row for the client (same label, platform and grant as on A, no scope, no secrets), with `parentDeviceId` = A's link row and `meshOrigin = {server: A, deviceId}`. B returns a fresh token, and A passes it back in the response body only.

Why this and not a shared signing key: each server keeps its own device table, its own expiry, refresh and revocation, and its own audit trail. Nothing new to rotate or distribute, no new crypto, and unlinking is just revoking one row (which cascades to everything it issued). A shared key would need a revocation list synced between servers, and one leaked key would compromise every server at once.

## Discovery

`GET /api/mesh` (owner, or an unscoped device with an app platform) → `{ serverId, servers: MeshServer[] }`. Each `MeshServer`: `id, kind: 'server', name, platform, main, self, online, lastSeen, port, tailnetIp, magicDns, addresses[]` (in try order: `magicdns` http://name:port, `tailnet` http://ip:port, `serve` https origin), and `computers[]` (`id, kind: 'computer', name, platform, online, home`). The serving server probes each peer's `GET /api/mesh/self` (link token, 2 s timeout, cached 10 s) for online state and fresh addresses. It advertises tailnet addresses only when it is actually bound to its tailnet IP, and never advertises loopback addresses to clients. `main` is a per-server flag set by the owner (`PUT /api/mesh/self`). If no server claims it, clients treat the server they paired with as main.

## Client (iOS)

After pairing, and at most hourly on foreground, the app calls `POST /api/mesh/join` on the server it paired with directly (its origin). It saves each returned server as a normal saved server (token in the Keychain) with `serverId` and its `alternates`. The existing Servers switcher lists them, marking the main one. When the active server's health check fails because the host can't be reached, the app tries that server's other addresses in order and moves to the first one where `/api/devices/me` accepts the token.

**Managing backends by hand** (Settings › Servers):
- Swipe to delete, with a confirm. The backend leaves the stored list and its token leaves the Keychain. If the backend is reachable, the app calls `DELETE /api/devices/me` so the token dies server-side too. If it's offline, the app removes it anyway and says the server-side revoke didn't run.
- If the deleted backend was the active one, the app switches to the next reachable one, or shows pairing if none are left.
- Removed `serverId`s (and URLs) are kept as tombstones that `syncMesh` skips, so discovery never brings a removed backend back. Pairing it again or adding it by hand clears the tombstone.
- Also by hand: add a backend (address plus code), rename one, and pick the default (the one the app opens on launch).

## Revocation

Revoking a device through `DELETE /api/devices/:id` on any server revokes it everywhere:
- If the row was issued by the mesh, the server tells its origin (`POST /api/mesh/revoke {server, deviceId}`). The origin revokes its own row and fans out to every other peer.
- If the row is an origin row, the server fans out directly.
- Unreachable peers are queued in `mesh_outbox` and retried every minute until they confirm. Revoking a row that is already revoked is a no-op, so fan-out can't loop.

Unlinking a server (`DELETE /api/mesh/peers/:id`, or revoking its link row in Devices) revokes its link row, which cascades to every client token it issued. A phone "forgetting" one server (`DELETE /api/devices/me`) stays local: it drops that one server only.

## As built (v1 details)

- `GET /api/mesh/self` accepts any `mesh`-scoped owner token, linked or not yet: the linker asks who we are before it says hello. The other peer routes need the peer record.
- `POST /api/mesh/revoke {server: self}` only revokes rows whose `meshIssued` lists the caller, so a peer can't revoke rows it holds no token for.
- Linking is `POST /api/mesh/peers` (owner, no scope); a code that is not owner+`mesh` is refused and its token released with `DELETE /api/devices/me` on the far side. Revoking a link row in Devices, or unlinking, also releases our token there.
- Peer records, the revoke outbox (`mesh_peers`, `mesh_outbox`) and the server id (`device_settings` row `meshSelf`) live in the devices plugin; `startMesh` retries the outbox every 60 s and pings peers every 10 min (`BOATHOUSE_MESH_TICK_MS` overrides the tick for tests).

## Unchanged rules

`/pair/complete` and its loopback/tailnet gate are untouched. A caller with no token, or a scoped token, gets nothing new. Mesh codes must be owner-grant codes minted by the owner. Peer calls go only to URLs the owner linked or the peer advertised. Tokens travel in `Authorization` headers and response bodies only, never in URLs, logs or audit entries.

## Out of scope for v1

- A relayed path (a phone reaching the Mac through sliger, like the 127.0.0.1:4100 tunnel). The `addresses[]` list has room for a `relay` kind later; today the phone is on the tailnet and reaches both servers directly.
- Auto-discovery of servers on the tailnet without an explicit link.
- Desktop Settings UI for linking (CLI only).
- Transitive links (A–B and B–C don't make A–C).
- Joining from a mesh-issued token (join goes through the origin).
- Syncing Bots or data between servers.
