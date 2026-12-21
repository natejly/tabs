# Shipping audit: verification (origin/build fcaede318, 2026-12-19)

Method: code reading plus electron-builder 25.1.8 / dmg-builder sources under app/node_modules, a node check of backupsToPrune and a sort experiment. No builds or app launches (wt-graph has no node_modules).

| id | verdict | severity | note |
|---|---|---|---|
| ship-01 | confirmed | medium | macPackager.sign (line 209) only skips when `!options.sign && identity == null`; config sets `sign`, so the hook is called with identity undefined and sign.mjs throws. PR #1517 open. Owner Mac has Grain identity, so it bites CI/other Macs. |
| ship-02 | confirmed | medium | real artifacts: Tabs-0.1.0-arm64.dmg, -mac.zip, mac-arm64/Tabs.app (seen in wt-package/release). Doc also says Boathouse.app at lines 98, 103, 105, 113. |
| ship-03 | confirmed | low | no ptt/wake/stt/act sources in native/ (only a comment in common.swift); release.yml has no APPLE_ID/PASSWORD/TEAM_ID; entitlements plist has device.camera, doc lines 10 and 114 omit it. |
| ship-04 | confirmed | low | dmg-builder signs only when `dmg.sign === true`; config has no dmg key. |
| ship-05 | confirmed | low (was medium) | old app is also in a zip backup and the Trash, so recoverable, but /Applications/Tabs.app is absent or partial after a failed ditto/sha and nothing restores it. Prune (172) runs before health (177); a second run after a partial dest zips the partial app and backupsToPrune (keeps 1) deletes the good zip. |
| ship-06 | confirmed | medium | install-local never sets BOATHOUSE_E2E_SPAWN_SERVER=1 (grep: only spawnGuard.ts and its test), though spawnGuard.ts documents it as the smoke test's switch. /health returns only `ok` plus dataRootId/plugin health. |
| ship-07 | confirmed | medium | `|| true` and `--clobber` on a published release as described. |
| ship-08 | confirmed upload, claim partly refuted | nit | builder-debug.yml exists in real output (wt-package/release) and the glob matches it. It holds file patterns only, no build-machine paths. |
| ship-09 | confirmed, overstated | low | no preflight. But an empty CSC_LINK hits ship-01 inside `pnpm package`, so it fails after packaging begins, not after 90 min; missing Apple key id/issuer silently skips notarize and fails at Verify. |
| ship-10 | confirmed | medium | only app 'browser-window-created' hooks render-process-gone; no handler for webview in WebTab.tsx/Preview.tsx; Electron `app` emits render-process-gone for all webContents. |
| ship-11 | confirmed | low | MAX_STRING_LENGTH = 536870888 so readFileSync(...,'utf8') throws past ~512 MB, swallowed by the catch. Source comment already admits no rotation. |
| ship-12 | confirmed | low | single checkForUpdatesAndNotify; also only active with BOATHOUSE_GH_TOKEN, so practical reach is small. |
| ship-13 | uncertain | low | needs a signed hardened build and a geolocation request; could not run. |
| ship-14 | confirmed | low | ci.yml, pr.yml, full-e2e.yml have no permissions block; tag-pinned actions. |

## Added
- ship-V1 (low, latent): pruneBackups(dir, 3, pre) sorts names lexicographically, so `server-pre-v10-*` sorts below v7..v9. Once schema v10 is reached with three older pre-backups, the snapshot just taken is the one deleted (reproduced: sort+reverse+slice(3) returns the v10 file). Fix: sort by mtime or parse the version number.
- ship-V2 (nit): pr.yml has no timeout-minutes (default 360) and no concurrency group, and repeats ci.yml's typecheck on the same pull_request event.
