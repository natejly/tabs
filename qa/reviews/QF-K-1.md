# QF-K review 1 (fix/qa-qf-k, 4ba110e4e30f1d0203d7e8306ad516ab46b07bbd)
Verdict: pass.

No earlier reviews of QF-K exist. Base: 0 commits behind origin/build (f1961cda9); `git merge-tree --write-tree origin/build HEAD` is clean (tree f055152f7). Tree was clean before and after my work (`git status` empty), no probe files were left.

## Closed items (evidence)
- ship-02/03/04 (docs): read the full docs diff. `Tabs-<v>-arm64.dmg` and `-mac.zip` match electron-builder's default `${productName}-${version}-${arch}` naming. Helper names `Boathouse Computer Use.app` and `boathouse-*` are kept. Camera and location are listed, the dmg spctl line is gone, the Apple ID trio is marked local-only. The shipping.md test fails at the parent (checked out the parent docs; test failed).
- ship-05 (rollback and deferred prune): read install-local.mjs. `rollback` is armed before the old app is moved (mac) or renamed (Linux), cleared after `waitActiveHealth`, and runs from the catch block. Prune and legacy trash happen only after health through `cleanupAfterInstall`. `macRestorePlan` and `linuxRestorePlan` cases (moved/not moved, Trash copy present or absent, first install) hold. install-backups.test.mjs fails to load at the parent.
- ship-06 (smoke test): `sealedSpawn` in spawnGuard.ts accepts `BOATHOUSE_E2E=1` plus `BOATHOUSE_E2E_SPAWN_SERVER=1` with a data root under tmpdir, which the script sets. The app's server URL comes from `PORT`, which the script sets, so the packaged server binds to the probed port. `/health` gains version and commit for loopback callers only (sessions-auth test; fails at the parent http.ts). I bundled buildInfo.ts with esbuild `--define` and the literals were substituted as intended. package.mjs imports (`execFileSync`, `readFileSync`, `resolve`) are present. The commit compare uses `sha1`, and the build worktree is detached at `sha1`, so `git rev-parse HEAD` in package.mjs matches.
- ship-07/08/09 (release.yml): preflight is the first step, before checkout and install, and prints names only (`${!n}` is fine under macOS bash 3.2). Create happens only on "release not found". Any other lookup error fails. A published release fails the run. `--clobber` appears only on the draft branch. Only the channel's feed file is uploaded and there is no `*.yml` glob. 5 of the 7 workflows.test.mjs tests fail at the parent versions of the workflows.
- ship-10 (guest crashes): `hookGuestCrashes` ignores non-`webview` contents and reports origin only (`file:`/`about:` fall back to `scheme//`). It is wired in `installCrashReporting`. The test fails at the parent (missing export).
- ship-11 (errors.jsonl): `readTail` is bounded and drops the cut first line. ENOENT is quiet and other errors go to `log.warn`. Rotation to `.1` at 5 MB keeps the file mode, since it is a rename. Startup falls back to `.1` when the active file is short. No other reader of errors.jsonl exists. errorsFile.test.ts fails at the parent.
- ship-12 (updater): 6 h unref'd interval plus a `powerMonitor` resume check, still gated on `app.isPackaged && token`, skipped while downloading or ready. `startUpdater` is called once (index.ts:330, inside whenReady), so timers do not stack. The updaterLogic test fails at the parent (missing export).
- ship-13: plist has `personal-information.location`. The pairing test fails at the parent.
- ship-14/V2: `permissions: contents: read` on pr.yml, ci.yml and full-e2e.yml. None of the three uses gh, github-script, artifacts or PR writes, so read is enough. pr.yml has `timeout-minutes: 30` and a per-PR cancel-in-progress group.
- ship-01 and ship-V1 were already fixed on build, and no change is needed.

## Blocking items
None.

## Minor items
- The wiring order in install-local.mjs (prune only after health, rollback armed before the move) is covered only by the pure helper tests and a read-through. Nothing static guards that `cleanupAfterInstall` stays after `waitActiveHealth`. A small text-order test in scripts/ would pin it. The PR body already says the real install-local cannot be run here.
- macOS rollback on a first install (no old app moved) removes nothing, so a half-copied new app could remain. Harmless in practice, because there was nothing to restore.
- desktop `crashes.ts` still appends to errors.jsonl directly (fallback path) with no rotation. It only runs when the server POST fails, so it is bounded in practice.
- `readTail` drops the first full line when the cut falls exactly on a line boundary. This is cosmetic.
- The PR body says desktop 2683 pass / 32 fail and server 6345 pass / 87 fail. My runs gave desktop 2684 / 31 fail and server 6466 / 53 fail, so the counts vary with load, but both runs show only failures in untouched areas.

## Commands and results
- `git fetch origin`; 0 behind; merge-tree clean.
- scripts: `node --test scripts/*.test.mjs` through heavy.sh: 40 pass, 0 fail.
- Typecheck through heavy.sh: `pnpm -C packages/server typecheck` and `pnpm -C packages/desktop typecheck` (node and web tsconfigs): both clean.
- `pnpm -C packages/server test`: 6560 tests, 6466 pass, 53 fail. None of the failures is in errorsFile.test.ts or sessions-auth.test.ts (both pass). Failures are in unrelated areas: approval golden, plugin ratchets (coreimports, rawctx), guide "/screen", python.test.ts timeout, and others. I re-ran guide, rawctx and coreimports with the changed server and desktop sources checked out at origin/build: the same 4 tests fail, so they are pre-existing.
- `pnpm -C packages/desktop test`: 2715 tests, 2684 pass, 31 fail. All failures are in untouched renderer, registry and lint-style tests (appChords registry, locale keys, noShims for handoff.test.ts and SettingsAbout, style ratchets). hookGuestCrashes and the periodic-check tests pass. I could not get a base re-run of the desktop failures: the run produced no output. The desktop failures are in files and paths outside the diff.
- Failure proofs: after the commit, I checked out f1961cda9 for the changed sources, workflows, docs, plist and install-backups.mjs. Result: install-backups.test.mjs failed (could not load), workflows.test.mjs 7 fail (1 pass), errorsFile.test.ts failed, crashes.test.ts and updaterLogic.test.ts failed on a missing export. Restored with `git checkout HEAD --`. Re-run: sessions-auth and errorsFile tests pass (9 pass, 0 fail). `git status` was empty afterwards.
- esbuild define probe on buildInfo.ts: literals substituted correctly.
- Not run (owner-only): `pnpm package`, `pnpm install-local`, the workflows.
