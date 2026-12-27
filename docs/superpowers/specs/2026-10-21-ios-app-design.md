# Boathouse for iPhone

> Later change: all spending limits were removed (daily, per Bot, per provider and feature, crew cost and coding session budgets). What this page says about them is history.

Status: design, 2026-10-21. Plan only, no code. A native SwiftUI client for the Boathouse server running on Nate's Mac, reached only over Tailscale. Nate's answers to the first round of open questions were folded in on 2026-10-21: no Apple Developer account (sideload, push through ntfy), full owner rights for a device token, the phone always in the simplified (non-Tweaker) UI, and desktop parity including Crews and Bots. Nate's second-round answers were folded in on 2026-10-21: push is a generic ping through public ntfy.sh on a long random topic, resume after the kill switch stays Mac-only, `tailscale serve` is confirmed, voice, meetings and live view move to v2, and notification taps fall back to an https link; the toolchain check (iOS 17 / Xcode 16) is still pending.

Survey basis: `build` worktree at 788b00a (`packages/server/src/http.ts`, `loop.ts`, `approvals.ts`, `bridge.ts`, `plugins/notify`, `plugins/files`, `packages/protocol/src/index.ts`, `packages/desktop/src/main/remote.ts`, `notify.ts`, `logic.ts`, and the slots, triggers, vault and viewers specs).

## Why

The desktop app is the cox's seat, but the crew keeps rowing when Nate is away from the Mac: routines fire, watches report, and host actions wait on an approval that nobody can give. Today the only phone path is one-way ntfy headlines (`plugins/notify`), with no way to read the reply, answer the card, or send the next message. The memory roadmap planned "mobile web UI over Tailscale and/or Telegram first, native later"; this spec is the native client, and it reuses the server as-is wherever possible.

## Goals

- Show everything the desktop shows with Tweaker mode off: the sidebar list with Pinned, Crews, Recent and Bench groups, Chat, Crew view, the Bot editor (general and proactivity), Inbox, Tasks, Routines, Library, Apps, and Settings (general, plugins, usage, activity).
- Chat with any Bot from the phone: full transcript, streaming replies, steer or queue while a turn runs, stop a run.
- Answer approval cards with exactly the desktop's rules. Nothing is weaker on the phone; a few things are unavailable there.
- Attach photos and documents, open attachments, files and canvases the Bot made.
- Push notifications for the same events the desktop notifies on, plus routine reports, through ntfy. Every push to the phone is a generic ping ("Check Boathouse") on a long random topic, with a deep link to the card; the details load only inside the app over Tailscale.
- Work offline: read what was cached, queue outgoing messages, never fake a decision.
- Tailscale only. The server keeps listening on loopback; no public exposure, ever.
- Per-device tokens in the Keychain, pairable and revocable from the Mac. The owner token never leaves the Mac.
- Installable with a free Apple ID, with a one-command re-sign every 7 days.

## Non-goals

- Tweaker mode and everything it gates. The phone always runs with Tweaker mode off and has no toggle for it; the Mac is where Tweaker work happens.
- Voice and talk mode, meetings and live view are v2, out of v1 (see v2 below). Computer-use screens and Chrome cookie import stay out entirely: they drive Mac hardware or Electron.
- Touch ID-strength approvals (Mac only) and vault reveal.
- Any relay, cloud component or account. The only third party is the public ntfy.sh server, and the only thing that transits it is the fixed ping ("Check Boathouse") on the long random phone topic: no titles, bodies, tokens or text.
- Android, iPad-specific layout, macOS Catalyst.
- A Telegram client. The `'telegram'` platform value stays reserved and unused.
- TestFlight, APNs, a share extension and a Live Activity: all need the paid Apple Developer Program (the share extension needs an App Group; the Live Activity is ended by push).

### Share extension (later)

- An iOS share extension posts to the same `POST /capture` as the browser extension and Mac Quick Action, with a capture token (see `2026-10-21-share-capture-design.md`).
- It needs the paid Developer Program and an App Group so the extension can read the token and server URL the app stores.
- It reuses the phone's Tailscale URL; no new server work.

## Anti-goals (what would make this a failure)

- The owner token on the phone, or in a push payload, or in a URL.
- A route reachable from the public internet, or any path that bypasses `decide()` in `approvals.ts`.
- An approval resolved from a stale screen: a card that has already expired, been skipped, or been decided elsewhere must never look answerable.
- A second copy of the approval policy. The phone calls the same resolve route; the server stays the only place that decides.

## Constraints

- Server rules carry over unchanged: `decide()` and the H5 host rule, taint `force`, `strict`, unattended expiry (`UNATTENDED_APPROVAL_TTL_MS`), skip-on-reply, kill switch, audit.
- Integrations are plugins with hooks (owner rule). The new server pieces are one `devices` plugin, two generic manifest hooks (`publicRoutes`, `principal`), one shared `authenticate` helper that the existing four token checks call, and a protocol union extension. No feature code in `http.ts` beyond mounting and the generic auth plumbing.
- No new server dependencies.
- No third-party Swift packages. URLSession, Security (Keychain), LocalAuthentication, PhotosUI, QuickLook, WebKit, VisionKit (QR scan).
- iOS 17 minimum (Observation framework, `@Observable`). Swift 5.10, Xcode 16 (pending: Nate's phone and Xcode version not yet confirmed).
- iOS App Transport Security requires https. That decides the exposure method below.
- A free Apple ID (personal team) signs the build. Free-team limits: builds expire after 7 days; no push notifications entitlement, no App Groups, no associated domains; at most 3 free-signed apps installed at once; 10 app IDs per week; the bundle id must be unique.
- The phone sends `X-Boathouse-Client: ios`; the server's `Platform` union and `PLATFORMS` list must grow `'ios'` (`clientOf` in `slots.ts` currently maps an unknown header to `undefined`, so platform-aware providers would not see the phone).

## Architecture

```
 iPhone (SwiftUI) ──https, Tailscale──► <mac>.<tailnet>.ts.net:443  (tailscale serve)
        │  Authorization: Bearer <device token>        │ proxies to
        │  X-Boathouse-Client: ios                     ▼
        │                                     127.0.0.1:4000  Boathouse server (unchanged bind)
        │                                              │ devices plugin: pairing, device tokens, app pushes
        │                                              │ notify plugin: ntfy sender
        │                                              ▼
        │                                     ntfy.sh (public, long random topic, body "Check Boathouse")
        │                                              │
        ◄── ntfy app on the phone ◄────────────────────┘
        tap ──► boathouse://chat/<agentId>?entry=<entryId> ──► Boathouse
                (fallback: https://<mac>.<tailnet>.ts.net/open?agent=…&entry=… ──► redirects to the same boathouse:// link)
```

### Exposure: `tailscale serve`

The server keeps `hostname: '127.0.0.1'` in `main.ts`. The Mac runs `tailscale serve --bg 4000`, which publishes `https://<mac>.<tailnet>.ts.net` to the tailnet only, with a Let's Encrypt certificate for the MagicDNS name. Nate confirmed this over binding the server to the Tailscale IP, and the Mac keeps Tailscale running with serve on: no bind change, real TLS for ATS, and tailnet-only by construction. `tailscale funnel` is never used; the desktop Phone page refuses to continue if `tailscale serve status` shows funnel on.

The desktop main process gains `tailscale.ts`: find the CLI (`/opt/homebrew/bin/tailscale` or `/Applications/Tailscale.app/Contents/MacOS/Tailscale`), read `tailscale status --json` (self DNS name, connected), read `tailscale serve status --json`, and run the serve command on a button press. If the CLI is missing, the page shows the command to copy. Nothing else in the desktop changes for exposure.

Defense in depth: `tailscale serve` adds `Tailscale-User-Login` to proxied requests. The `devices` plugin records that header's value on pairing and in `auth_failure` audits. It is not used as an auth factor (loopback callers can set anything).

### Pairing and device tokens (server `devices` plugin)

The phone never holds the owner token. Pairing mints a device token, modeled on the machine credentials in `bridge.ts`.

- Collection `devices`: `{id, label, platform: 'ios', tokenHash, createdAt, lastSeenAt, lastClient?, pairedVia?, revokedAt?}`. Token stored as SHA-256 only.
- `POST /api/devices/pair/start` (owner token only) → `{code, url, expiresAt}`. `code` is 20 random bytes base32, single use, 5 minute TTL, held in memory. `url` is the serve URL from the desktop (the desktop passes what it detected; the server only echoes it into the QR payload). The desktop renders a QR with `boathouse://pair?url=<https url>&code=<code>` and shows the code as text for manual entry.
- `POST /pair/complete {code, label, platform}` → `{deviceId, deviceToken}`. Unauthenticated and outside `/api`, like `/hooks/:id`: plugin routes are wrapped in owner auth automatically (`http.ts` mounts every claimed plugin path behind the check), so this needs a new manifest hook `publicRoutes?(app, ctx)` that core mounts next to `hookRoutes`, before the auth middleware. Only `devices` uses it. A test asserts the complete list of unauthenticated paths is `/health`, `/hooks/:id`, `/pair/complete`, `/open`. Rate limit 10/min per IP; three wrong codes burn the pending code. Audits `device_paired {deviceId, label, tailscaleLogin}`.
- `GET /api/devices` and `DELETE /api/devices/:id` are owner-only. Revoke sets `revokedAt`; the next request from that phone gets 401, and an open `/events` stream for that device is closed at its next 15 s heartbeat tick (the SSE loop re-checks the principal). The app wipes its Keychain item and returns to the pairing screen. Audits `device_revoked`.
- `GET /api/devices/me` is the only `/api/devices*` route a device token can reach. A phone can never list, pair or revoke devices.
- Auth change. Today `http.ts` has four separate owner-token checks (`/api/*`, `/events` with `?token=`, the plugin-route wrapper, and websocket `upgrades` calling `makeAuthed`). They collapse into one `authenticate(c): Principal | null` in a new `packages/server/src/auth.ts`, used by all four. It tries the owner token, then asks plugins through a new manifest hook `principal?(ctx, token): Principal | undefined` (the `devices` plugin answers for unrevoked device tokens). `Principal = {kind: 'owner'} | {kind: 'device', deviceId, label}` is set on the context. A device token has full owner rights, the same as the Mac, with exactly the existing carve-outs that keep devices revocable from the Mac: pairing new devices, listing and revoking devices, `POST /api/uc/credential`, and vault enrol and reveal (already loopback-only). An `ownerOnly` middleware guards `POST /api/uc/credential`, `GET/DELETE /api/devices*` and `POST /api/devices/pair/start`. `?token=` on `/events` stays owner-only (the desktop EventSource needs it; the phone uses the header). The `approval_decided` audit row in `approvals.ts` (`addEntry`) gains the resolving principal (`{kind:'device', deviceId, label}` versus owner), so the audit shows which phone granted a standing allow. `lastSeenAt` is touched at most once a minute. Device tokens are long-lived; revocation is the control. Audit `auth_failure` gains `scope: 'device'`.
- Protocol: `Platform` and `PLATFORMS` += `'ios'`; new `Principal`, `Device`, `PairStartResponse`, `PairCompleteRequest`, `PairCompleteResponse`.
- Pairing starts only from the desktop Phone page, and only while `tailscale serve` is on; otherwise the page says "Turn on phone access first" and shows no QR.

Why not reuse the remote-server token flow: `SettingsAdvanced.tsx` pastes the full owner token, which is fine for a second Mac Nate owns and wrong for a phone that gets lost.

### Phone-side security

- Device token in the Keychain with `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, no iCloud sync. Server URL in the same item. Nothing about the server in UserDefaults. Re-installing over the existing app (the 7-day re-sign) keeps the Keychain item and the cache, so there is no re-pairing.
- Face ID or passcode on app open (LocalAuthentication), on by default, toggle in the app's own settings sheet.
- All requests use the `Authorization` header, never `?token=` (URLSession can set headers on the SSE request, unlike the browser `EventSource`).
- The cached transcript on disk is in the app container (Data Protection complete-until-first-unlock). It holds the same text the server already stores; attachments are not cached beyond the system URL cache.
- Blob and file fetches never follow a redirect blindly: the app reads `GET /api/attachments/:id` for `blobId` and fetches `/api/blobs/:blobId` itself, so the bearer header never rides a redirect.

### Install and re-sign (free Apple ID)

There is no Apple Developer account, so distribution is a sideload from Xcode with a personal team. Builds signed that way expire after 7 days, so re-signing has to be one command: `app/ios/install.sh` runs `xcodebuild build` with `-allowProvisioningUpdates` for the personal team, then `xcrun devicectl device install app` to the plugged-in phone. The README lists the exact command and the one-time phone setup: Developer Mode on, and trust the developer app certificate under Settings › General › VPN & Device Management. Installing over the existing app keeps the Keychain item and the cache.

## Features

### Simplified UI (Tweaker mode off)

The phone always renders what the desktop renders with `visibleEntry(e, false)` (`packages/desktop/src/renderer/src/lib/visibility.ts`). Shown kinds: `user_message` (owner-initiated, or from a Bot), `assistant_text`, `approval`, `outbox`, `widget`, `suggestion`, `artifact`, `document`, `digest`, `error` (a plain sentence only, via `errorView`), `notice`, `routine_report`, plus Bot-to-Bot tool cards without `via`. Hidden: `thinking`, `tool_call`, `plan`, `routine_event`, `task_event`, "Routine fired" prompts, the per-turn cost footer, Technical details on approval cards, the Context tab and bar, the `/model` and `/context` commands, and the Tweaker settings pages (`ADVANCED_PAGES` in `lib/nav.ts`: models, context, providers, server, approvals, limits, crew, computers). The app still decodes every kind, hidden ones included.

### Sidebar, Crews and Bots

- The list mirrors the desktop sidebar: Pinned, Crews, Recent, Bench. Crews come from the `GET /api/crews` layout; Bots are `GET /api/agents` entries with `kind === 'bot'`, not hidden or archived. Status dot, unread dot from `markedUnread` and from `inbox.unread`.
- Crew view: header with members and a Stop crew button, a Thread tab (the shared chat), an Activity tab (Bot-to-Bot messages), and Crew settings.
- Bot editor: general and proactivity tabs. No model, engines or context, since those are Tweaker pages.

### Desktop views

The views in `lib/nav.ts` `VIEWS`, each using the routes the desktop page already calls, read and write: Chat, Inbox, Tasks, Routines, Library, Apps, and Settings restricted to the non-Tweaker pages (general, plugins, usage, activity). Voice settings are not shown, since voice is v2.

### Chat with streaming replies

- One SSE connection for the whole app while foregrounded: `GET /events?since=<max updatedSeq seen>&activity=1`, bearer header. Channels consumed: `entry`, `agent`, `activity`, `inbox`. Others are ignored by name. The `activity=1` flag stays: it feeds the "Running …" line under the header, which is what simple mode uses.
- Entries upsert by `entryId` (the server resends whole entries at ~10 Hz while streaming). The chat list is keyed by `seq`.
- Transcript paging: `GET /api/agents/:id/transcript?before=<seq>&limit=100` on pull-to-older. On open, if the cache is empty or stale, fetch the newest page, then rely on SSE.
- Rendering mirrors `groupEntries.ts` and `EntryView.tsx` in simple mode, one row per shown kind:
  - `user_message`: right bubble, image thumbs, document chips, "Steering…" chip while `steering`. Messages from a Bot render as such; other non-owner initiators ("Routine fired" and similar prompts) are hidden.
  - `assistant_text`: markdown via `AttributedString(markdown:)` per paragraph, fenced code as monospace blocks (native parser drops fences, so split on them first). Proactive badge with "Why you're seeing this". Hidden while empty and streaming.
  - `approval`: card, see below, without Technical details.
  - `routine_report`, `digest`, `notice`, `error` (plain sentence via the `errorView` rule), `document`, `artifact`, `suggestion` (title, reason, Accept and Dismiss via the existing routes), `outbox` (summary line, no actions), `widget` (the `fallback` text).
  - Bot-to-Bot tool cards without `via`.
  - `thinking`, `tool_call`, `plan`, `routine_event` and `task_event` are decoded and not rendered.
  - Any unknown `kind` decodes to `.unknown(kind)` and renders "Open on your Mac to see this." The app must never fail to decode a transcript because the server grew a kind.
- Header shows the Bot's status with a plain status word (Ready, Thinking, Working, Needs you) and the `activity` line under it ("Running `uname -a` on Bot's computer").

### Steering and stopping a running task

Identical semantics to the desktop Composer:

- Not busy: Send → `POST /api/sendPrompt {agentId, messageId, text, images?, attachments?}`.
- Busy (`agent.status !== 'idle'`): the Send button becomes **Steer** and sends with `queue: false`; the server answers `mode: 'steered'` and the bubble shows the steering chip until the server clears it. Long-press the button for **Queue for after** (`queue: true`). The hint under the field reads "Replying will skip the pending card" while an approval is pending, because `approvals.steer` marks it `skipped`.
- **Stop** replaces Send while busy and the field is empty: `POST /api/interrupt {agentId}`. Pending approvals end as denied with reason "Cancelled"; the app just re-renders what SSE sends.
- Kill switch: a red "Stop everything" in the app settings sheet calls `POST /api/stop-all` behind a confirmation. While `settings.halted`, the composer is disabled with placeholder "Stopped" and a banner "Boathouse is stopped. Resume on your Mac." (resume stays on the Mac; Nate's confirmed decision, so a pocket-tap cannot restart the crew).
- `messageId` is a client UUID; the server is idempotent on it, which the offline outbox relies on.

### Approval cards

The card shows what `ApprovalCard` shows in simple mode: surface title, `summary`, `decidedBy` and `reason` once decided, and a live countdown from `expiresAt` for unattended cards. Technical details (raw `detail` or `presentation` items) are hidden, as on the desktop. Buttons depend on state exactly as on the Mac:

| State | Buttons |
|---|---|
| `pending`, `strength` absent or `normal` | Approve (`allow-once`), Deny, Always allow (confirm sheet: "Every future <surface title> for <Bot> runs without asking. Change it on your Mac."), Make this a rule. Forced and strict cards are not marked on the entry; like the desktop card, the phone offers Always allow and the server ignores it for those (`approvals.ts` resolve). |
| `pending`, `strength: 'touchid'` | No buttons; line "Needs Touch ID on your Mac" |
| `expired` | Make this a rule |
| anything else | none |

All buttons call `POST /api/approvals/:id/resolve` or `/rule`. A 404 means someone else decided first; the card re-renders from SSE and a toast says "Already answered." A 403 or 400 shows the server's message. `edits` are not offered on the phone. Always allow from the phone is kept, and the decision is logged: the `approval_decided` audit row records the device that resolved it, so the audit shows which phone granted a standing allow.

Offline: buttons are disabled with "Reconnect to answer." Decisions are never queued.

### Files and attachments

- **Photos and camera**: PhotosPicker and a camera button. Images are downscaled client-side to 2000 px on the long side and JPEG-encoded under 4 MB (server caps: 5 MB decoded, 8000 px), then sent inline as `ImageInput` (up to 10).
- **Documents**: `fileImporter` for pdf, docx, xlsx, csv, md, txt, json → `POST /api/attachments` multipart (`agentId`, `file`) → `AttachmentRef` chip → ids go in `sendPrompt.attachments`. Unsent attachments expire after 24 h on the server, so the app drops a chip older than that. No client size cap in v1; the server returns 507 when disk is short and the app shows that message.
- **Viewing**: document chips, `document` and `artifact` entries open a sheet. Attachments and binary files go through `/api/blobs/:id` into a temp file and `QLPreviewController` (PDF, images, docx preview). Text files and docs use `GET /api/files/:id` and a monospace scroll view. Canvases use `GET /api/canvases/:id` HTML in a `WKWebView` with JavaScript off and no network (`baseURL: nil`); if the canvas needs JS it shows a "Open on your Mac for the live version" footer. Read-only until the Files tab milestone adds `PUT /api/files/:id` editing.
- **Files tab** per Bot: `GET /api/files/tree?agentId=` as a plain list, tap to view; editing arrives in M5.

### Push notifications

Push goes through ntfy, not APNs: there is no paid Apple account, and a free team has no push entitlement. The existing server `notify` plugin (`packages/server/src/plugins/notify/{index.ts,push.ts}`) already sends ntfy with a `click` deep link, but `push.ts` only passes `Click` when the link starts with the desktop scheme `boathouse://`. That check grows to also accept `boathouse://`.

- The phone runs the ntfy iOS app, subscribed to a long random topic (32 random bytes, base32) that the `devices` plugin generates at M0 and keeps in its settings. The desktop Phone page shows it as the `ntfy://ntfy.sh/<topic>` link, with an "Install the ntfy app" hint. The server is public ntfy.sh; there is no self-hosting.
- Every push to the phone is a generic ping: title "Boathouse", body exactly "Check Boathouse". No Bot name, no summary, no error text, nothing else in the payload. Which Bot, which card and the summary load only inside the app over Tailscale after the tap.
- Tapping a notification opens its Click URL `boathouse://chat/<agentId>?entry=<entryId>` in Boathouse, scrolled to the card. The same scheme handles pairing. If the ntfy iOS app cannot open a custom scheme, the Click URL is instead the serve URL `https://<mac>.<tailnet>.ts.net/open?agent=<agentId>&entry=<entryId>`, a tiny page served by the `devices` plugin. It needs no auth to load (the page must load before the app has sent any header), only redirects to `boathouse://chat/...` and shows an "Open Boathouse" button, and carries no content. It is tailnet-only by construction.
- Slot pushes (the `notify` tool and `routine_report {notify: true}`) keep their current behavior on the Notify plugin's own topic. The phone topic is separate and owned by the `devices` plugin, which can reuse the exported sender in `plugins/notify/push.ts`.
- **App pushes** (approval pending, proactive text, daily spend limit) are new behavior. The `devices` plugin subscribes to the hub `entry` channel and sends the fixed ping to the phone topic, each with a `click` deep link. What pushes is decided server-side by the same function the desktop uses (`notificationFor` in `logic.ts` moves to the server as `present.ts` already partly does, so there is one rule set); it still decides whether to push, but the text is always the fixed ping:
  - `approval` pending: sent with `urgent: true` (`push.ts` already maps it to ntfy `Priority: 4`), click to the card. Approvals are exempt from the rate limit.
  - Proactive `assistant_text` inside active hours, not held, not streaming.
  - `error` starting with "Daily spend limit".
  - The existing ntfy rate limit applies: 20 per hour per Bot, approvals exempt.
- No Approve or Deny actions on the notification itself. An ntfy `http` action would have to carry a bearer token inside the push payload, which the anti-goals forbid, and the payload transits a third-party server. Tapping opens the card in the app; the in-app card is the only way to decide.
- Badge: computed by the app on foreground from the pending approvals it has in the transcript, not from push.
- No silent or background pushes. The app reconnects SSE on foreground and refetches, which is enough.
- Decided fallback: if the ntfy iOS app does not open a custom-scheme Click URL, the Click URL is the https `/open` page above. Builder check at M1: which of the two the ntfy app accepts.

### Offline behavior

- Cache per Bot: the newest 200 entries and the Bot list, as JSON files in Application Support, written on every SSE batch (debounced 1 s). On launch the UI renders from cache before the network answers.
- Connection states shown as a top banner, distinguished in this order: no network (NWPathMonitor), host unreachable ("Open Tailscale and connect"), server down (`/health` fails: "Boathouse isn't running on your Mac"), 401 ("This phone was unpaired"). The `/health` probe runs every 10 s while a banner is up.
- Outbox: a send while offline is stored `{messageId, agentId, text, images, attachmentFiles, createdAt}` and shown as a greyed bubble "Not sent yet" with Retry and Delete. On reconnect the outbox replays in order; document uploads happen first, then `sendPrompt` with `queue: true`, so a replayed message never steers a turn that started while the phone was away. Idempotent `messageId` makes a double replay harmless.
- SSE reconnect with `since`, backoff 1 s doubling to 15 s like `sseBackoffMs`, and on every foreground. iOS ends the stream about 30 s after backgrounding; that is expected and the ntfy notification covers the gap.
- Approvals never queue. Steering is never replayed as steer.

## Repo layout

```
app/ios/
  project.yml                 XcodeGen spec (my call: declarative, agent-friendly; brew install xcodegen)
  install.sh                  build for the personal team and install on the plugged-in phone (the 7-day re-sign)
  Boathouse/
    App/           BoathouseApp.swift, AppState.swift (@Observable), DeepLinks.swift, Lock.swift
    Net/           API.swift (URLSession + bearer), SSEClient.swift, SSEParser.swift, Health.swift
    Model/         Protocol.swift (Codable mirrors: Entry, EntryBody, Agent, Approval…), Fixtures.swift
    Store/         Cache.swift, Outbox.swift, Keychain.swift
    Views/         Sidebar, Chat (EntryRow per kind, ApprovalCard), Composer, Attach, Viewer, Pairing,
                   Crew, BotEditor, Inbox, Tasks, Routines, Library, Apps, Settings (general, plugins, usage, activity)
    Markdown/      Blocks.swift (fence splitter + AttributedString)
    Resources/     Assets.xcassets (Pebble mark), Info.plist (ATS default, URL scheme boathouse)
  BoathouseTests/  SSEParserTests, ProtocolFixtureTests, OutboxTests, ApprovalButtonsTests, MarkdownBlocksTests
  README.md        build, pair, run on device; install.sh command and one-time phone setup; `xcodebuild test` line
packages/protocol/fixtures/entries/*.json   one sample per EntryBody kind, emitted by a server test, decoded by the Swift test
```

The contract between TypeScript and Swift is those fixtures: `packages/server/src/fixtures.test.ts` writes one JSON sample per `EntryBody` kind, `Agent`, `Device` and the SSE frames; `ProtocolFixtureTests` decodes every file and fails on any that lands in `.unknown`. Adding a kind on the server breaks the Swift test on purpose.

## Milestones

Each is a reviewable branch. Server work is Sonnet-sized tasks on plugin hooks; iOS work is one target. Build order puts the server first so the phone has something to pair with.

### M0: Phone access on the Mac (server + desktop, no iOS)

- Files: `packages/server/src/plugins/devices/{index.ts,pairing.ts,rules.ts}` (pairing, the `entry` hub subscription for app pushes to the phone topic, `notificationFor` moved server-side and shared with the desktop through protocol or `present.ts`), new `packages/server/src/auth.ts` (`authenticate`, `ownerOnly`), `packages/server/src/http.ts` (the four checks call `authenticate`; mount `publicRoutes`; `ownerOnly` on the listed routes; SSE loop re-checks the principal), `packages/server/src/plugins/types.ts` (`publicRoutes`, `principal` hooks), `packages/server/src/upgrade.ts` (websockets use `authenticate`), `packages/server/src/approvals.ts` (principal on the `approval_decided` audit row), `packages/server/src/plugins/notify/push.ts` (Click accepts `boathouse://` as well as `boathouse://`; export the sender for the `devices` plugin), the `/open` route in `plugins/devices` (also on the public route list), the random phone topic generated and stored in the `devices` plugin settings, `packages/server/src/plugins/builtin.ts`, `packages/protocol/src/index.ts` (`'ios'`, `Principal`, device types), `packages/desktop/src/main/tailscale.ts`, `ipc.ts`, `preload/index.ts`, `packages/desktop/src/renderer/src/pages/SettingsPhone.tsx` (QR via an inline SVG QR encoder, no dependency, or the code as text if that is too much; also the generated `ntfy://ntfy.sh/<topic>` link and an "Install the ntfy app" hint), Settings nav entry, `docs/guide/BOATHOUSE.md` section "Phone".
- Tests (`node:test`): pair code single-use, expiry, wrong-code burn, per-IP limit; the unauthenticated path list is exactly `/health`, `/hooks/:id`, `/pair/complete`, `/open` (the `/open` page loads without a header and only redirects to `boathouse://chat/...`); device token authenticates `/api/agents`, `/events` (header) and a plugin route, is refused on `/events?token=`, `pair/start`, `uc/credential`, `GET/DELETE /api/devices`; revoke → 401, `auth_failure scope:'device'`, and an open SSE stream ends within one heartbeat; `X-Boathouse-Client: ios` resolves as a platform; audit never contains a token; a resolve from a device token audits the deviceId; `push.ts` passes `Click` for `boathouse://` and still for `boathouse://`, and drops other schemes; rule function parity with `logic.ts` cases (approval pending, proactive, held, streaming, spend limit); app pushes go to the phone topic with a `click` link, approvals urgent and exempt from the 20/hour limit; the payload title is exactly "Boathouse" and the body exactly "Check Boathouse", and never contain a Bot name, summary, token or ids beyond the click link; the topic is 32 random bytes base32; cleanliness test still passes (no devices code in core files beyond the generic auth and public-route plumbing).
- Done when: Nate can run serve from the Phone page, see the QR and the generated ntfy topic link, `curl -H 'Authorization: Bearer <device token>' https://<mac>.ts.net/api/agents` works from another tailnet machine, and a pending approval raises an ntfy notification reading "Check Boathouse" whose tap lands on the card.

### M1: Read-only app

- Files: `app/ios/project.yml`, `install.sh`, `README.md` (the re-sign flow), `App/` (including `DeepLinks.swift` for `boathouse://chat/...` and `boathouse://pair`), `Net/`, `Model/`, `Store/Keychain.swift`, `Views/Pairing`, `Views/Sidebar` with the Pinned, Crews, Recent and Bench groups, `Views/Chat` with every shown kind rendered in simple mode (approval cards without buttons yet), `Markdown/`, `packages/protocol/fixtures/`, `packages/server/src/fixtures.test.ts`.
- Tests: `SSEParserTests` (CRLF, comments, multi-line data, split chunks; port the cases from `daemon/src/transport.test.ts`), `ProtocolFixtureTests`, `MarkdownBlocksTests`, Keychain round-trip on simulator, simple-mode visibility (the shown and hidden kind lists above), deep link parsing.
- Done when: `install.sh` puts the app on the phone, pair by QR, see Crews and Bots, open a chat, watch a reply stream in from a message sent on the Mac, pull older pages, and tap an ntfy notification to land on its card.

### M2: Talk and approve

- Files: `Views/Composer` (send, steer, queue, stop), `Views/Attach` (photos, camera, documents), `Views/Viewer` (QuickLook, text, canvas), `Views/Chat/ApprovalCard` buttons, `Views/Settings` sheet (Face ID lock, Stop everything, Unpair), `App/Lock.swift`.
- Server: none, all routes exist.
- Tests: `ApprovalButtonsTests` (the state table above, including touchid and forced), image downscale bounds, attachment chip expiry, `sendPrompt` body shape per mode (snapshot JSON), 404-on-resolve handling, badge count from pending approvals in the transcript.
- Done when: a host_shell approval raised on the Mac is approved from the phone and the command runs; a steer lands mid-turn with the chip; a PDF attached from Files reaches the Bot.

### M3: Offline

- Files: `Store/Cache.swift`, `Store/Outbox.swift`, `Net/Health.swift`, connection banner in `App/`, outbox bubbles in `Chat`.
- Tests: `OutboxTests` (order, `queue: true` on replay, upload-before-send, idempotent double replay, delete), cache round-trip and 200-entry trim, banner state machine from (path, health, auth) inputs.
- Done when: airplane mode shows the cached chat, a message typed offline sends on reconnect as queued, approval buttons were disabled throughout.

### M4: Desktop parity

- Files: `Views/Crew` (header with members, Stop crew, Thread, Activity, Crew settings), `Views/BotEditor` (general and proactivity), `Views/Inbox`, `Views/Tasks`, `Views/Routines`, `Views/Library`, `Views/Apps`, `Views/Settings` pages (general, plugins, usage, activity), navigation between the `VIEWS`.
- Server: none, all routes exist.
- Tests: decoding fixtures for the crew layout, inbox, task, routine and library shapes; Tweaker pages and Tweaker-only fields absent from navigation and editors (a view-model test over the page list); Stop crew and Bot editor save request bodies (snapshot JSON); inbox actions go through the existing inbox routes; offline state disables writes on these views.
- Done when: from the phone Nate can start a Crew thread, stop a Crew, edit a Bot's name and proactivity, handle an Inbox item, pause a Routine, open a Library item and an App, and read usage, with no Tweaker page reachable.

### M5: Files tab and polish

- Files: `Views/Files`, viewer edit mode (`PUT /api/files/:id` with `baseVersion`, 409 handling), Pebble status animation per status, haptics on approval, Dynamic Type pass, VoiceOver labels on every card button.
- Tests: file edit stale-base path; accessibility audit via `/ios-qa` (gstack skill present in this environment).

## v2

- Voice and talk mode.
- Meetings.
- Live view.

Each needs a design pass of its own, since they drive Mac hardware or Electron. Computer-use screens and Chrome cookie import stay out entirely.

## What is left to the builder

- Exact SwiftUI layout, colors (reuse the desktop tokens: near-black, one accent, hairline borders), fonts, animation.
- The QR encoder choice on the desktop (inline SVG implementation versus showing the code as text for manual entry first).
- How much of `groupEntries.ts` to port verbatim versus simplify; the observable behavior (nest `via` calls, hide what simple mode hides) is what matters.
- Where the shared `notificationFor` lives (protocol helper versus `present.ts`), as long as the desktop and the server call one function.

## Open questions for Nate

1. **Toolchain.** iOS 17 minimum and Xcode 16: pending, Nate to confirm the phone's iOS version and installed Xcode.

## Reactions, replies, question card (parity with desktop)

Spec: `2026-10-22-chat-concurrency-reactions-questions.md`. Same endpoints as desktop; no new server work.

- Reactions render as pills under user and assistant bubbles (the Bot's marked); tapping the owner's own pill removes it. Long-press a bubble for a menu with the nine `REACTION_EMOJI` and Reply. `POST /api/entries/:entryId/reactions { emoji, on }`.
- Reply sets a "Replying to ..." chip above the composer field (one-line quote, x to clear); `sendPrompt` carries `replyTo`. A bubble with `replyTo` shows a one-line quote of its target above it; tap scrolls to it (nothing shown if the target is not loaded).
- Per-turn stop: with 2+ turns streaming, each streaming bubble gets a stop button calling `POST /api/interrupt { agentId, messageId }`.
- `core.choice` card: checkboxes plus Send when `multi`; an "Other..." field plus Send when `other !== false`; a dismiss control on active choice and confirm cards (`dismiss` action). Actions: `answer { option | options (newline-joined ids) | other }`, `dismiss`.
