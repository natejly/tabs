# P121 Remote device sources for the device panel (remote-devices-43)

Branch feat/parity-p121 (no earlier PR). Plugin devicepanel (server: sources.ts, backends.ts; renderer: DeviceSources.tsx, settings.tsx, DeviceTab source select).

## Built
- Source kinds: this Mac; a Mac over SSH (key login, BatchMode); cloud simulator service; device pool (Labs switch, includes physical phones). Panel gets a source select; Bot device_* tools take an optional `source`.
- SSH: Test connection checks SSH, Node 22.12+, npm, Xcode simctl, idb; first listing installs idb through Homebrew (per-source checkbox, once); same simctl/idb command lines run on the host with every argument quoted and only xcrun/idb/osascript allowed.
- Cloud/pool: one REST API (GET /devices, POST/DELETE /devices/:id/session, screenshot, input, GET /version); token sealed at rest; session cap 1-115 min (default 30), idle cap (default 10), max open at once (default 2) enforced by a sweeper.
- "Check versions" per source (local too): xcode/idb, ssh host tools, or the service version.
- Settings > Connections "Device sources" block (registry id devices.sources): add, test, check versions, remove.

## Settings added
devicepanel.remoteSources (off), devicepanel.poolsLabs (off). Both need Use devices. Phone routes stay on this Mac only.

## Left out
- Expo/EAS and Simlock vendor APIs by name: reason 3, no accounts or API docs here; a generic REST shape is built instead (fake-tested), unverified.
- Cloud tools drawer, accessibility overlay: reason 2, the generic service API has no equivalent; they answer "Not available on cloud devices".

## QA later
Real SSH Mac (key auth) with Xcode: test, first-listing idb install, screenshot, tap. Fake cloud server: caps end sessions. Panel source select in light/dark/glass.

Checks: server, protocol, desktop typecheck add no errors (baseline cli-chat/ModelSelect only); sources.test.ts 6 pass.
