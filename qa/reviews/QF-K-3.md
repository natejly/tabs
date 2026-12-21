# QF-K review 3 (fix/qa-qf-k, 29bfd490f02e059c0b469749a7fdb1b264850b9b)
Verdict: pass.

Review 2 had two blocking items. Both are closed. I re-read the full diff and re-ran the checks myself.

## Closed items
- Review 2 blocking 1 (conflict with build): closed. `git fetch origin` shows 0 commits behind origin/build, and `git merge-tree --write-tree --name-only origin/build HEAD` prints only a tree sha (clean). The /health line in http.ts keeps `dataRootId`, `...buildInfo()`, `...pluginHealth(ctx)` and `...(proof ? { proof } : {})`.
- Review 2 blocking 2 (workflows.test.mjs red on the branch): closed. The file is gone from the branch (`git diff origin/build...HEAD --stat` lists 16 files, none under .github or scripts/workflows.test.mjs). `recovery/patches/QF-K-workflows.patch` still exists. The PR body (audit-1219/prs/QF-K.md) now says plainly that ship-07, 08, 09, 14 and V2 are NOT fixed by merging, and lists applying the patch as an owner action.
- ship-02, 03, 04 (docs/shipping.md): unchanged since review 1; diff still touches only the doc text.
- ship-05 (rollback and deferred pruning): read through install-local.mjs. `rollback` is set before the old app is moved aside and cleared only after `waitActiveHealth`. `cleanupAfterInstall(..., true)` runs only after that. `macRestorePlan` and `linuxRestorePlan` are pure and covered by install-backups.test.mjs.
- ship-06 (smoke test and /health): the source server is gone. The packaged app is started with `BOATHOUSE_E2E_SPAWN_SERVER=1`, and spawnGuard.ts still requires the data root to be inside the temp dir. package.mjs bakes version and commit in through esbuild `define`, and `sha1` and `readFileSync` are in scope in both scripts. `/health` shows version and commit to loopback callers only.
- ship-10 (guest crashes): `hookGuestCrashes` filters to `webview`, and `originOf` reports scheme and host only (a null origin and a bad URL are handled).
- ship-11 (errors.jsonl): `readTail` is bounded, drops the cut first line, ignores ENOENT and logs other errors. Rotation happens at write time past 5 MB.
- ship-12 (updater): 6 h unref'd timer plus a `powerMonitor` resume check, still gated on `app.isPackaged && token`. It skips while a download is running or ready.
- ship-13 (location entitlement): present in the plist.

## Blocking items
None.

## Minor items
- Review 1's minor items still stand: no static guard that `cleanupAfterInstall` runs after `waitActiveHealth`; a first-install macOS rollback (no old app moved) removes nothing, so a half-copied new app can stay.
- The patch is the only source of the workflow fixes and nothing tracks that it is pending outside the PR body.
- The smoke-test and rollback paths cannot be run here (`pnpm package` and `pnpm install-local` are owner-only). They are covered by helper tests and a read-through only.

## Commands and results
- Typecheck server: `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json`, exit 0.
- Typecheck desktop: `pnpm -C packages/desktop exec tsc --noEmit -p tsconfig.node.json`, exit 0.
- `pnpm test:scoped --no-e2e` (through heavy.sh): exit 0, all suites it ran passed (20, 7 and 7 tests, 0 failures).
- Failure proof, with `git checkout origin/build --` over errors.ts, http.ts, crashes.ts, updaterLogic.ts and install-backups.mjs, then restored with `git checkout HEAD --`:
  - install-backups.test.mjs: fails.
  - errorsFile.test.ts: fails.
  - sessions-auth.test.ts: fails ("/health reports the data root id ..." test, which carries the version and commit check).
  - crashes.test.ts and updaterLogic.test.ts: fail.
  - `git status --short` clean afterwards.
- Probe files: none written, so nothing to remove. No commits, no pushes. Full server and desktop suites were not run because no core plumbing file (loop.ts, db.ts and so on) changed; http.ts changed by one spread and sessions-auth.test.ts covers it.
