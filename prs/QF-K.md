# QF-K: shipping fixes (ship-02 to ship-14, ship-V2)

Branch `fix/qa-qf-k`, into `build`. Spec and round notes: `audit-1219/qa/fix-QF-K.md`.

## What changed and why
- **Docs (ship-02, 03, 04):** `docs/shipping.md` names the real artifacts (`Tabs-<v>-arm64.dmg`, `Tabs.app`), says the Apple ID trio is local-only, lists the camera and location entitlements, and no longer runs `spctl` on the unsigned dmg.
- **install-local rollback (ship-05):** if the copy, asar check, launch or health check fails, the previous app is put back (macOS: Trash copy moved back, else the zip backup is unzipped; Linux: `Tabs.prev` renamed back). Old backups are pruned only after the new app is healthy. Logic lives in pure helpers in `scripts/install-backups.mjs`.
- **Smoke test (ship-06):** the packaged app now starts its own packaged server (`BOATHOUSE_E2E_SPAWN_SERVER=1`, temp data root); the source server is gone. `/health` reports `version` and `commit` to loopback callers only; `pnpm package` bakes them into the server bundle. The smoke test requires them to match the build it just made.
- **release.yml (ship-07, 08, 09):** secrets preflight (names only) runs first; a release is created only when missing; a published release is never overwritten, `--clobber` is for drafts only; only the channel's feed file is uploaded.
- **Guest crashes (ship-10):** webview guest `render-process-gone` is reported through `reportCrash`, origin only.
- **errors.jsonl (ship-11):** startup reads a bounded tail, the file rotates to `.1` at 5 MB, unexpected read errors are logged.
- **Updater (ship-12):** quiet recheck every 6 h and after wake from sleep. Feed token handling untouched.
- **Entitlements (ship-13):** `personal-information.location` added.
- **Workflows (ship-14, V2):** read-only `permissions` on pr/ci/full-e2e; pr.yml gets `timeout-minutes: 30` and a per-PR concurrency group.

Finding ids: ship-02 to ship-14, ship-V2 (ship-01 and ship-V1 were already fixed).

## Tests
- `scripts/install-backups.test.mjs`, `scripts/workflows.test.mjs` (node --test)
- `packages/server/src/errorsFile.test.ts`, `sessions-auth.test.ts` (/health version and commit, buildInfo)
- `packages/desktop/src/main/crashes.test.ts`, `src/test/updaterLogic.test.ts`
- Failure proof (committed as 4ba110e4e, then the parent versions of the fixed sources checked out, tests run, restored, tree clean): install-backups.test.mjs fails to load; workflows.test.mjs 5 of 7 fail; errorsFile.test.ts fails; the /health version and commit test fails; crashes.test.ts and updaterLogic.test.ts fail (missing exports).
- Full suites: server and desktop typecheck pass. Desktop suite 2683 pass, 32 fail; server suite 6345 pass, 87 fail. None of the failures is in a test of the changed code. The ones sampled (approvaltable golden, appChords, noShims, MCP and device-auth groups) are in untouched areas; the approval table golden fails at the parent too.

## Behaviour the owner will notice
- `/health` on loopback now includes `version` and `commit`.
- A failed `pnpm install-local` puts the old app back instead of leaving a broken one.
- Release workflow stops on missing secrets and on an already published release.
- Not run here: `pnpm package`, `pnpm install-local`, the workflows (Actions blocked). The first real install-local run is the true end-to-end check.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## NOT on this branch: workflow fixes (owner action)
The `.github/workflows` edits are not in this PR, so ship-07, ship-08, ship-09, ship-14 and ship-V2 are NOT fixed by merging it. They live in `audit-1219/recovery/patches/QF-K-workflows.patch` (apply with `git apply`, a token with workflow scope is needed to push them). The same patch now also carries `scripts/workflows.test.mjs` (the static workflow test), which was removed from the branch in round 3 because it fails without the workflow edits. Owner action: apply the patch in a separate PR. The `workflows.test.mjs` entry in the Tests list above is therefore patch-only.

Round 3: merged origin/build (http.ts /health keeps `dataRootId`, `buildInfo()`, `pluginHealth(ctx)` and build's `proof`).
