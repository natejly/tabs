QF-K: shipping fixes (ship-02 to 06, 10 to 13)

## Summary
- ship-02, 03, 04: `docs/shipping.md` names the real artifacts (`Tabs-<v>-arm64.dmg`, `Tabs.app`), marks the Apple ID trio as local-only, lists the camera and location entitlements, and no longer runs `spctl` on the unsigned dmg.
- ship-05: `pnpm install-local` rolls back. If the copy, asar check, launch or health check fails, the previous app is put back. Old backups are pruned only after the new app is healthy. The logic is in pure helpers in `scripts/install-backups.mjs`.
- ship-06: the packaged smoke test starts its own packaged server (`BOATHOUSE_E2E_SPAWN_SERVER=1`, temp data root) instead of the source server. `/health` reports `version` and `commit` to loopback callers only, and `pnpm package` bakes them into the server bundle.
- ship-10, 11: webview guest `render-process-gone` is reported through `reportCrash` (origin only). `errors.jsonl` is read as a bounded tail at startup, rotates to `.1` at 5 MB, and logs unexpected read errors.
- ship-12, 13: the updater rechecks quietly every 6 h and after wake from sleep (feed token handling untouched). The entitlements plist gains `personal-information.location`.

## Tests
- Added or extended: `scripts/install-backups.test.mjs`, `packages/server/src/errorsFile.test.ts`, `packages/server/src/sessions-auth.test.ts` (the /health version and commit check), `packages/desktop/src/main/crashes.test.ts`, `packages/desktop/src/test/updaterLogic.test.ts`, and the shipping doc and entitlements guard tests.
- Failure proof (review 3): with `errors.ts`, `http.ts`, `crashes.ts`, `updaterLogic.ts` and `install-backups.mjs` checked out from origin/build, install-backups, errorsFile, sessions-auth, crashes and updaterLogic tests fail. They pass on the branch.
- Typecheck: `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json` and `pnpm -C packages/desktop exec tsc --noEmit -p tsconfig.node.json` both exit 0.
- `pnpm test:scoped --no-e2e` (through heavy.sh): exit 0, 0 failures.
- Full suites (review 1, before the build merge): server 6560 tests, 6466 pass, 53 fail; desktop 2715 tests, 2684 pass, 31 fail. None of the failures is in a file this branch changes. Four server failures (guide, rawctx, coreimports) were re-run with the changed sources at origin/build and fail there too.
- Not run (owner-only): `pnpm package`, `pnpm install-local`, the workflows. The first real install-local run is the true end-to-end check.

## Review
- `audit-1219/qa/reviews/QF-K-1.md` (pass at 4ba110e4e), `QF-K-2.md` (changes: conflict with build in `http.ts`, red `workflows.test.mjs`), `QF-K-3.md` (pass at 29bfd490f), plus `QF-K-split.md` (the workflow split instructions).
- Passing verdict: review 3, head 29bfd490f. The branch head is 29bfd490f, so it equals the reviewed head.
- Build was merged into the branch (this repo merges, never rebases). The `/health` line keeps `dataRootId`, `...buildInfo()`, `...pluginHealth(ctx)` and build's `...(proof ? { proof } : {})`.

## Notes
- **The `.github/workflows` edits are NOT in this PR.** The GitHub login lacks the workflow scope, so the push was refused. The edits were split into `audit-1219/recovery/patches/QF-K-workflows.patch`. Merging this PR does not fix ship-07, ship-08, ship-09, ship-14 or ship-V2. The patch also carries `scripts/workflows.test.mjs`, which was taken off the branch because it fails without the workflow edits.
- Owner action: apply the patch (`git apply`) in a separate PR pushed with a token that has the workflow scope. GitHub Actions is blocked by billing, so nothing that runs today changes.
- Behaviour the owner will notice: `/health` on loopback now includes `version` and `commit`. A failed `pnpm install-local` puts the old app back.
- Open minor items from review: no static guard that `cleanupAfterInstall` runs after `waitActiveHealth`; a first-install macOS rollback (no old app moved) removes nothing, so a half-copied new app can stay.
- Merge order: no dependency on the other packages in this batch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
