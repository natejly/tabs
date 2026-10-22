# Multi-device follow-ups: URL scheme, device tokens on websockets, per-device pairing limit

Status: design, 2026-10-21. Branch `multi-device-followups` off `build` (d6a3407). Three small slices on top of `2026-10-21-multi-device-design.md` M1.

## 1. The packaged app owns `boathouse://`

**Today.** The Devices page shows a QR of `boathouse://pair?url=<home>&code=<6 digits>` (`renderer/lib/devices.ts › pairLink`), but the desktop registers only `grokbot-clone` (`main/index.ts`), and `electron-builder.config.mjs` declares no `protocols`, so the packaged bundle has no `CFBundleURLTypes` and macOS opens neither scheme.

**Change.**
- `electron-builder.config.mjs`: `protocols: [{ name: 'Boathouse', schemes: ['boathouse', 'grokbot-clone'] }]` so Info.plist carries both (`grokbot-clone://inbox/<id>` links already in the wild keep working).
- `main/index.ts`: `setAsDefaultProtocolClient` for both schemes. `open-url` handler: `boathouse://pair?...` first asks, because any web page can open the link and a pairing repoints this desktop and its daemon (which runs host commands) at whatever server the link names: "Pair this computer with <url>?" with **Pair** / **Cancel** (Cancel default). Then `pairWithHome({ url, code })` (same function the Devices page calls) and one `dialog.showMessageBox`: "Paired with <url>. Restart Boathouse to switch." with **Restart now** (`app.relaunch(); quit()`) / **Later**; on failure, an error box with the server's message. Any other `boathouse://` or `grokbot-clone://` URL keeps today's behaviour (inbox deep link or focus). A URL that arrives before `whenReady` is queued and handled after (same shape as `pendingNav`).
- `main/remote.ts` (pure module, importable from tests; `pairing.ts` pulls in electron): `parsePairLink(url): { url, code } | undefined`, rejects anything that is not `boathouse://pair` with a 6-digit code and an `https?` url. Unit-tested in `desktop/src/test/devices.test.ts`.

Not done: Windows/Linux `second-instance` argv parsing (mac-only target).

## 2. Plugin websockets accept paired-device tokens

**Today.** `voice/realtime.ts` and `computer/display.ts` authenticate the `bearer.<token>` subprotocol with `makeAuthed(ensureToken(...))`, which only knows the owner token. A paired desktop (Remote mode with a device token) gets 401 on voice and live view while every HTTP route accepts it.

**Change.** Both handlers call `makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)` from `auth.ts` (owner token constant-time, else plugin `principal`); non-null = allowed. Audit failure stays `auth_failure` with the path. `makeAuthed` in `http.ts` loses its last callers and is deleted along with its test in `toolimages.test.ts`; the `upgrades` doc comment in `plugins/types.ts` points at `makeAuthenticate`.

Tests: `voice/realtime.test.ts` and `computer/display.test.ts` each gain a case where a fake plugin's `principal` recognises `dev-tok` and the upgrade is accepted (realtime: closes 1008 for no key like the owner does; display: reaches the agent proxy like the owner does), and a revoked/unknown token still gets 401.

## 3. Pairing rate limit per device behind `tailscale serve`

**Today.** `POST /pair/complete` limits attempts per `socket.remoteAddress`. Through `tailscale serve` every request arrives from 127.0.0.1, so one tailnet device guessing codes burns the budget for everyone, and the limit is not per device.

**Change.** `auth.ts › clientKey(c): string`: the identity the limiter should key on.
- Socket not loopback → `remoteAddress` (headers ignored: only the local proxy is trusted to set them; the server binds 127.0.0.1 anyway).
- Socket loopback → first hop of `x-forwarded-for` (the tailnet IP `tailscale serve` sets; one per device), else `tailscale-user-login`, else `'loopback'`.
`devices/index.ts` passes `clientKey(c)` to `pairing.allow`. Nothing else changes; `isLoopback` already treats a loopback socket with those headers as proxied.

Tests: `devices.test.ts` adds an HTTP case: eleven wrong codes with `x-forwarded-for: 9.9.9.9` (+ login) → the eleventh is 429, while `x-forwarded-for: 8.8.8.8` is still 400 (wrong code, not limited). A unit test for `clientKey` covers the three branches, including a non-loopback socket ignoring headers.

## Testing

Typecheck (`pnpm -r typecheck` or per package) plus only the touched test files, one at a time. Server tests that open SQLite need Node 20: `PATH="$HOME/.nvm/versions/node/v20.16.0/bin:$PATH"`.
