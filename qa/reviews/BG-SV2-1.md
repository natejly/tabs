# BG-SV2 review 1 (fix/bg-server-safety, bddaba534)
Verdict: pass.

Base: origin/build is bf76608f6, an ancestor of HEAD. `git merge-tree --write-tree origin/build HEAD` gave a clean tree. Worktree clean before and after my runs. No earlier review exists.

## Closed items (17 owned names + digest bug + watch pin)
- Items 1-17: all 15 test files (14 owned plus watches.test.ts, 317 tests) pass in three setups, all my own runs.
  - Short TMPDIR (/var/folders/...): 317 pass, 0 fail (/private/tmp/sv2rev-short.log).
  - BOATHOUSE_FAKE_PROVIDER=1: 317 pass, 0 fail (sv2rev-fake.log).
  - Long TMPDIR under wt.noindex/qa-tmp/sv2r: 317 pass, 0 fail (sv2rev-long.log).
- Fail-at-base proof: I checked out the origin/build copies of the 13 edited test files plus the golden, with product code at HEAD, and ran them under FAKE_PROVIDER=1.
  - 16 failures, one for each stale or env name. These are golden, gatecore, google x2, imessage, ownergate, browsermcp x2, present, contract (d), contract (e), authority, room.routine-label, librarybackup, stdio, and facts catch-up.
  - The cursor name (item 16) fails only under a long data root, so it is not in that set (it was in the 3-setup run). Files restored with `git checkout HEAD --`, status clean (sv2rev-base.log).
- Product fix, `botcomputer/digest.ts`: reverting only that file to origin/build makes contract.test.ts fail (13 tests, 2 not ok: the (e) scan and the (e) probe), and HEAD passes. Restored, tree clean (sv2rev-proof.log).
  - Independent check: `buildDigest` is called from the botcomputer job (index.ts:70) and the route (routes.ts:79), both with a scoped ctx. `rawCtx(ctx).approvals.pending()` is read-only. Correct fix.
  - The other two kernel-only reads are confirmed raw: loop.ts:2017 passes `{ctx,...}` to prepare, and ctx.ts:138 builds `new Triggers(ctx)`.
  - I listed every non-test `.approvals` use outside core/ with grep, and found none unaccounted for.
- Finding 13 (taint): without Skip the card appears and the command does not run, so there is no product regression. The Skip variant pins the 2026-11-26 decision.
- Finding 1 (golden): `approvaltable.test.ts` passes against the regenerated golden. The spec's per-tool reasoning is consistent with the tool definitions I spot-checked (watch_create pause pinned by a new test).
- Typecheck: `pnpm -C packages/server typecheck` exits 0 (sv2rev-tc.log).
- `pnpm test:scoped --no-e2e` from the worktree root: 316 pass, 0 fail (sv2rev-scoped.log).
- Scope: only the 15 test files, the golden, and digest.ts changed. The PR body is at prs/BG-SV2.md.
- Full server suite not run, since no core or shared plumbing file changed (digest.ts is a plugin file). It is left to the integration batch, as the spec states.

## Blocking items
None.

## Minor items
- No handoff note exists at audit-1219/handoff/BG-SV2.md. pkg-common requires fix agents to write one, and the round-1 summary in the spec is its only substitute. The next round should start the note.
- Contract (e) is still a line-based regex scan. It would miss a multi-line `ctx\n.gate.ask`, and the "loop passes prepare the raw ctx" probe is a source-text regex on loop.ts. Both are weak guards, but they are no worse than before.
- My first long-TMPDIR run used an over-long path (about 120 characters) and cursor.test.ts failed 37 tests with EADDRINUSE on `h.sock`. This is the unix-socket path-length limit, not the package: the named test passes, and the run at the spec's qa-tmp depth is green. Note it for whoever runs the "long TMPDIR" setup.
- The new pin tests (authority default no-expiry, Skip variant, facts offline, watches pause, stdio reasons) pass on the unchanged product by design. They cannot fail without a product change.

## Commands
- `sh audit-1219/tools/sv2-review-run.sh <label> <tmpdir> [fake]` (my runner, 15 files, heavy.sh, `--test-timeout=120000`, ports 48611).
- `pnpm -C packages/server typecheck` and `pnpm test:scoped --no-e2e`, both through heavy.sh.
- Both revert-and-restore proofs described above.
- Probe files: none were written, so nothing needs deleting. The runner script is at audit-1219/tools/sv2-review-run.sh, outside the worktree.
