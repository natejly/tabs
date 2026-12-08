# iPhone app, slice 1: plan

Status: plan, 2026-10-21. Branch `ios-app` off `origin/build` (4f8404c). Implements `2026-10-21-ios-app-design.md` (the design) for the phone, plus the few server pieces the phone cannot work without. Nothing is pushed.

## Toolchain check (2026-10-21)

| Item | Result |
|---|---|
| `xcode-select -p` | `/Applications/Xcode.app/Contents/Developer` |
| `xcodebuild -version` | Xcode 27.0 (27A266a) |
| iOS SDKs | `iphoneos27.0`, `iphonesimulator27.0` |
| Simulator runtimes | **none installed** (`xcrun simctl list runtimes` is empty) |
| Swift | 6.4 (swiftlang-6.4.0.34.1), host arm64 macOS 26 |
| XcodeGen | `/opt/homebrew/bin/xcodegen` present |

Consequences, replacing the design's pending "iOS 17 / Xcode 16" line:

- Deployment target stays **iOS 17.0** (Observation framework); built with the iOS 27 SDK. Swift language mode 5 to keep strict-concurrency noise out of v1.
- No simulator runtime, so `xcodebuild test` cannot run here. All logic that needs tests lives in a local Swift package, `BoathouseKit`, with no UIKit imports, tested on the Mac with `swift test`. The app target is verified with `xcodebuild build -sdk iphoneos CODE_SIGNING_ALLOWED=NO` (and `generic/platform=iOS Simulator` if Xcode allows without a runtime).
- Installing a runtime (`xcodebuild -downloadPlatform iOS`, several GB) is left to Nate.

## Decisions in force (Nate)

Free Apple ID sideload; `tailscale serve` only; a device token has full owner rights apart from the existing device-management carve-outs; phone is always non-Tweaker; Always allow is offered; desktop parity including Crews and Bots; push is a generic ntfy ping; resume after the kill switch is Mac-only; voice, meetings and live view are v2.

## What this slice builds

### Server (small, plugin-only, `packages/server`, `packages/protocol`)

1. `Platform` and `PLATFORMS` += `'ios'`.
2. `GET /api/devices/me` reachable by a device token (the existing `ownerOnly` on `/api/devices/*` must not block it); returns `{deviceId, label}`. The app uses it to validate its token at launch.
3. `push.ts`: `Click` accepts `boathouse://` as well as `boathouse://`; export what the devices plugin needs.
4. Phone ping in the `devices` plugin: a 32-byte base32 phone topic generated once and kept in its store; owner-only `GET /api/devices/phone` returns `{topic, ntfyUrl: 'ntfy://ntfy.sh/<topic>'}`; an `entry` hub subscription sends title "Boathouse", body "Check Boathouse", click `boathouse://chat/<agentId>?entry=<entryId>` for a pending approval (urgent, exempt from the rate limit), a proactive `assistant_text` that is done streaming, and an `error` starting with "Daily spend limit". Only while at least one unrevoked `ios` device is paired.
5. Public `GET /open?agent=&entry=`: a tiny HTML page that redirects to `boathouse://chat/…` and shows an "Open Boathouse" link. Unauthenticated, no content.
6. `packages/server/src/fixtures.test.ts` writes one JSON sample per `EntryBody` kind plus `Agent` to `packages/protocol/fixtures/`; the Swift fixture test decodes them all.

Deferred: the desktop Phone page (QR, serve button). In this slice, pairing uses one `curl` against `pair/start` on the Mac and the code is typed into the phone (SETUP.md). Also deferred: moving `notificationFor` server-side as a shared function (the ping rule is a short local function with a parity note), and the principal on the `approval_decided` audit row.

### iPhone (`app/ios/`)

- `project.yml` (XcodeGen) → `Boathouse.xcodeproj` (generated, committed so Nate can open it without XcodeGen), bundle id `com.natejly.boathouse` (overridable), URL scheme `boathouse`, iOS 17.
- `BoathouseKit/` local Swift package (Foundation only): Codable protocol mirrors with `.unknown(kind)` fallback, SSE parser, API client (bearer header, `X-Boathouse-Client: ios`, never `?token=`), simple-mode visibility, approval button table, markdown fence splitter, deep-link parser, outbox and cache (JSON files), connection banner state. Tests: `swift test`.
- `Boathouse/` app target (SwiftUI): pairing (manual code and URL, QR scan via VisionKit `DataScannerViewController` when available), Keychain token store, Face ID lock, sidebar (Pinned, Crews, Recent, Bench), chat with streaming SSE, composer (send, steer, queue, stop), approval cards, photo and document attachments, viewers (QuickLook, text, canvas in a JS-off WKWebView), Stop everything (no resume), offline cache and outbox, then the parity views: Crew view, Bot editor (general, proactivity), Inbox, Tasks, Routines, Library, Apps, Settings (general, plugins, usage, activity).
- `install.sh`: build with `-allowProvisioningUpdates` for the personal team and `xcrun devicectl device install app`.
- `SETUP.md`: the exact steps for Nate.

Deferred to later slices: Files tab editing (M5), Pebble animation, haptics, Dynamic Type and VoiceOver pass.

## Work split

- Worker S (server items 1–6), Node 20 per the worktree's better-sqlite3 build.
- Worker K (BoathouseKit + project + core app: pairing, sidebar, chat, composer, approvals, attachments, offline).
- Worker P (parity views), after K lands the API client and models.
- Lead: SETUP.md review, verification, commits.

## Verification

- `pnpm --filter @boathouse/server typecheck` and `pnpm --filter @boathouse/protocol typecheck`; the touched server test files run one at a time with `tsx --test`.
- `swift test` in `app/ios/BoathouseKit`.
- `xcodebuild build` for `iphoneos` without signing, and for the simulator if possible.
