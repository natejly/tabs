# QF-K: Shipping

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/qf-qf-k`, branch `fix/qa-qf-k`, from origin/build f1961cda9. Source: `qa/r2-ship.reverified.md`. All checked against current code on 2026-12-20.

Rules for this package: never run `pnpm package` or `pnpm install-local`, never touch /Applications. Scripts are changed behind pure helpers and tested with unit tests and dry runs only. The workflows (`release.yml`, `pr.yml`) cannot run (Actions is blocked by billing), so they get a static test that parses the YAML.

## Scope
Findings ship-02 to ship-14 and ship-V2. ship-01 and ship-V1 are already fixed (PR #1517 / sign.mjs:12-17, and db.ts:146 numeric localeCompare).

## Findings

| id | status | where | fix plan |
|---|---|---|---|
| ship-01 | already fixed | `packages/desktop/build/sign.mjs:12-17` (PR #1517, 8f5fad840) | none |
| ship-V1 | already fixed | `db.ts:146` (9dd26d365) | none |
| ship-02 | confirmed (low) | `docs/shipping.md:62,78,84,98,103,105,113` still say `Boathouse-<v>.dmg`, `Boathouse.app` | rename to the real artifact names (`Tabs-<v>-arm64.dmg`, `Tabs.app`); keep `Boathouse Computer Use.app` and `boathouse-*` helper names, which are real |
| ship-03 | confirmed (low) | `docs/shipping.md:51` Apple ID trio; `:10,114` entitlement list omits camera | state that release.yml passes only the API key set (Apple ID trio is local-only); add `device.camera` (and location, see ship-13) to the entitlement list. Part (c) of the finding (missing native sources) is moot: the sources exist and `package.mjs:61` copies them |
| ship-04 | confirmed (nit) | `shipping.md:84` runs `spctl -t open` on the dmg; config sets no `dmg.sign` | drop the dmg spctl line, or say the dmg is unsigned and only the app is checked |
| ship-05 | confirmed (low) | `scripts/install-local.mjs:158-180` (mac), `119-121` (Linux): old app moved to Trash, new one copied, old backups pruned at 172 before the health check at 177, no restore on failure | defer pruning until after `waitActiveHealth` succeeds; if the asar check, copy or health check fails, restore the old app (mac: `ditto -x -k` of the zip backup or move back from Trash; Linux: rename `lp.prev` back). Logic goes in a small pure helper (`installPlan`/`restoreSteps`) in `install-backups.mjs` with tests; the script only calls it |
| ship-06 | confirmed (medium) | `install-local.mjs:87-89` smoke test runs a source server (`tsx src/main.ts`) with the app in E2E mode and no `BOATHOUSE_E2E_SPAWN_SERVER` (only used in `spawnGuard.ts:14`); `/health` (`http.ts:152`) carries no version or commit, so the test never proves the packaged server is the one answering | smoke test sets `BOATHOUSE_E2E_SPAWN_SERVER=1` and drops the source server so the packaged app starts its own packaged server; `/health` gains `version` and `commit` for loopback callers (same gate as `dataRootId`); the smoke test requires the version to equal the built package version. The compare is a pure function with a test |
| ship-07 | confirmed (medium) | `release.yml:59-60`: `gh release create ... \|\| true` swallows real failures; `upload --clobber` replaces assets of an existing release | create only when `gh release view` says it is missing (distinguish "not found" from other errors); on re-run against an existing release that is not a draft, fail instead of clobbering. `--clobber` stays only for a draft |
| ship-08 | confirmed (nit) | `release.yml:60` `*.yml` also uploads `builder-debug.yml` | upload only `latest-mac.yml` / `beta-mac.yml` by name per channel |
| ship-09 | confirmed (low) | no secrets preflight in `release.yml` | first step fails with a clear list of the missing secret NAMES (never values) before install and build |
| ship-10 | confirmed, narrowed (low-medium) | `crashes.ts:73-75` hooks only `browser-window-created`; WebTab.tsx already shows a "process ended" card, but guest (webview) crashes write no `errors.jsonl` or Health record | also hook `web-contents-created` for webview guests (`render-process-gone`, `unresponsive` not needed), reporting through `reportCrash` with the guest URL origin only (no path or query). Make the hookup a pure function taking the emitter so it can be tested |
| ship-11 | confirmed (low) | `packages/server/src/errors.ts:72` `readFileSync` of the whole `errors.jsonl`, no rotation, `catch` swallows | read only the tail (bounded bytes); rotate `errors.jsonl` to `errors.jsonl.1` past a size cap at write time; log (not swallow) unexpected read errors, ignore ENOENT |
| ship-12 | confirmed (low) | `updater.ts:93-96` checks once at launch | add a timer (every 6 h, unref'd) and a recheck on `powerMonitor` resume, both still gated on `app.isPackaged && token`; the interval and the "due" decision live in a pure helper with a test. Feed token is an owner/credential matter and untouched |
| ship-13 | plausible (low) | `entitlements.mac.plist` has no location entitlement; Info.plist has `NSLocation*` (`electron-builder.config.mjs:58-59`) | add `com.apple.security.personal-information.location`. Cannot be proved without a signed build, so the test pins the plist/Info.plist pairing (usage string present implies entitlement present) |
| ship-14 | confirmed (nit) | only `release.yml` has `permissions:` | add `permissions: contents: read` to `pr.yml`, `ci.yml`, `full-e2e.yml` |
| ship-V2 | confirmed (nit) | `pr.yml` has no `timeout-minutes` or `concurrency`; runs `pnpm typecheck` | add `timeout-minutes: 30` and a per-PR concurrency group with cancel-in-progress. The repeated typecheck is left alone: ci.yml typechecks per package on a different trigger, and dropping either loses coverage |

## Tests planned
- `scripts/install-backups.test.mjs`: restore plan on health failure, prune only after health success (fails without the fix).
- Smoke-test version compare helper test, and a server `/health` test (version and commit present for loopback, absent otherwise).
- `crashes.test.ts`: a fake `web-contents-created` emitter with a webview guest; its crash calls `reportCrash` with origin only.
- `errors` server test: large file read stays bounded; rotation at the cap; ENOENT quiet, other errors logged.
- Updater helper test: next-check time and resume trigger.
- Workflow static test (`scripts/workflows.test.mjs`): parses the four workflow files and asserts permissions, timeouts and concurrency on pr.yml, no `|| true` on release create, no `*.yml` glob, a preflight step before install.
- Plist/Info.plist pairing test; docs test that `shipping.md` no longer contains `Boathouse-<v>` or `Boathouse.app` outside the helper names.
- Failure proof per the common rules: commit, check out the parent versions of the fixed sources, see the new tests fail, restore.

## Risks
- Adding version and commit to `/health` is a visible API addition; loopback only, and nothing consumes it yet except the smoke test.
- The smoke test change cannot be run end to end here (it needs `pnpm package`); it is covered by unit tests of the helpers and a read-through. The first real owner install-local run is the true check.
- Release workflow edits are untestable until Actions billing is fixed; the static test guards the shape only.
- Rotation in errors.ts must not lose the Health record's recent errors: the tail read covers the active file and falls back to `.1` only if the active file is short.

## Owner calls
None that block the build. Noted for later, not decided here: the update feed token and the Apple credentials and CI secrets (money and accounts), and whether to run the real `pnpm install-local` smoke test (owner-only).

## Decisions made
- ship-V2: keep the typecheck in pr.yml (see above).
- ship-03(c) dropped as moot.
- ship-13 treated as confirmed for the purpose of adding the entitlement, since it is harmless without the usage string use and required with hardened runtime.

## Round 1

Branch `fix/qa-qf-k` from origin/build f1961cda9 (no merge needed, 0 commits behind).

### What changed
- ship-02/03/04 (docs/shipping.md): artifact names are `Tabs-<v>-arm64.dmg`, `Tabs.app`; the Apple ID trio is local-only (release.yml passes the API key set); entitlement list gains `device.camera` and `personal-information.location`; the dmg spctl line is gone (dmg is unsigned, only the app is checked); release flow text describes the new workflow behaviour.
- ship-05 (scripts/install-backups.mjs, install-local.mjs): pure helpers `cleanupAfterInstall`, `macRestorePlan`, `linuxRestorePlan`. Backup pruning and legacy-backup trashing now run only after `waitActiveHealth` succeeds. Any failure after the old app is moved aside (copy, asar check, launch, health) runs `rollback`: quit the new app, remove it, move the Trash copy back (else `ditto -x -k` the zip backup); Linux renames `Tabs.prev` back.
- ship-06 (install-local.mjs, package.mjs, packages/server/src/buildInfo.ts, http.ts): smoke test no longer starts a source server. The packaged app starts its own server (`BOATHOUSE_E2E_SPAWN_SERVER=1`, temp data root, existing spawnGuard). `/health` gains `version` and `commit` for loopback callers only. package.mjs bakes both into the server bundle with esbuild `define` (from source: `dev` / `unknown`). The smoke test requires version equal to the built `packages/desktop/package.json` version and commit equal to the packaged sha (`smokeHealthMismatch`, pure).
- ship-07/08/09 (release.yml): secrets preflight is the first step (names only); release is created only when `gh release view` says "release not found", other errors fail; an existing release that is not a draft fails the run; `--clobber` only for a draft; only `latest-mac.yml` or `beta-mac.yml` is uploaded.
- ship-10 (crashes.ts): `hookGuestCrashes` on `web-contents-created` for `webview` guests, reporting `guest-render-process-gone` with origin only through `reportCrash`.
- ship-11 (server/src/errors.ts): startup reads the last 512 KB of `errors.jsonl` (plus `.1` if the active file is short); at write time the file moves to `errors.jsonl.1` past 5 MB; ENOENT is quiet, other read errors are logged with `log.warn`.
- ship-12 (updater.ts, updaterLogic.ts): quiet check every 6 h (unref'd timer) and on `powerMonitor` resume when the last check is 6 h old; still gated on `app.isPackaged && token`; skipped while an update is downloading or ready.
- ship-13 (entitlements.mac.plist): `com.apple.security.personal-information.location`.
- ship-14/V2 (workflows): `permissions: contents: read` on pr.yml, ci.yml, full-e2e.yml; pr.yml gets `timeout-minutes: 30` and a per-PR concurrency group with cancel-in-progress.

### Tests
- scripts/install-backups.test.mjs (4 new), scripts/workflows.test.mjs (new, 7), packages/server/src/errorsFile.test.ts (new, 3), sessions-auth.test.ts (/health version and commit, buildInfo), desktop crashes.test.ts (guest hook), test/updaterLogic.test.ts (checkDue).
- Failure proof: see the PR body for the commands and results.

### Left out
- The real `pnpm install-local` smoke test and the rollback on a real /Applications cannot be run (owner-only); covered by helper tests plus read-through.
- The workflows cannot run; guarded by the static test, which uses a small indentation parser because the repo root has no YAML dependency (adding one would change the lockfile).

### Decisions
- Commit equality in the smoke test is strict (full sha from `git rev-parse HEAD` of the build worktree).
- Rotation keeps one older generation (`.1`), cap 5 MB, tail 512 KB.
- Guest crash message does not include the guest path or query, only scheme and host.

## Round 2

The four .github/workflows changes (ship-07, ship-08, ship-09, ship-14, ship-V2) are carried by recovery/patches/QF-K-workflows.patch and wait for the owner (gh has no workflow scope). The branch restores .github to origin/build in ff0ae7925. The patch applies cleanly to origin/build (git apply --check on a scratch worktree). Note: scripts/workflows.test.mjs asserts the workflow edits and now fails 4 of 7 until the patch is applied; it should move with the patch.

## Round 3

- Merged origin/build (14 commits). One conflict, `packages/server/src/http.ts` /health: kept `dataRootId`, `...buildInfo()`, `...pluginHealth(ctx)` and build's `...(proof ? { proof } : {})`.
- `scripts/workflows.test.mjs` removed from the branch and appended to `recovery/patches/QF-K-workflows.patch` as a new file, so the test and the workflow edits travel together. The PR body now states that ship-07/08/09/14/V2 are not on the branch and lists the patch as an owner action.
- Side effect: the docs assertions in that test file (shipping.md names) are patch-only too; docs/shipping.md itself is still fixed on the branch.
- Verified: server tsc clean; sessions-auth.test.ts 6 pass, 0 fail (includes /health version and commit).
- Decision: no skip-marker test (it would hide a regression), per review.
