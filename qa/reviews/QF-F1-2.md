# QF-F1 review 2 (fix/qa-qf-f1, 9e2807281)
Verdict: changes.

## Blocking
1. **Stale base, conflicts with origin/build.** The branch is 14 commits behind origin/build (QF-E1 #1769, QF-D1 #1784 and others). `git merge-tree --write-tree --name-only origin/build HEAD` reports 4 content conflicts: `packages/protocol/src/index.ts`, `packages/server/src/http.ts`, `packages/server/src/plugins/devices/index.ts`, `packages/server/src/plugins/devices/pairing.ts`. Fix: `git fetch origin && git merge origin/build`, keep both sides (QF-E1 changed pairing, the command token and /health proof, which overlap with sec-5-09 phone codes and the XFF handling), rerun typecheck and scoped tests, then re-review.
2. **Not verified: the round 2 test fails without its fix.** The tool guard blocked `git checkout cdb8159a7 -- packages/server/src/http.ts` (rule git-owner-checkout), so I could not prove it. The fixer's claim (9 pass, 3 fail with the parent http.ts) is unchecked by me.
3. **Not verified: typecheck and `pnpm test:scoped --no-e2e` on this head.** I did not run them. They would be meaningless before the merge in item 1, because a merge changes `http.ts`, `devices/*` and `protocol`.

## Closed items
- Review 1 blocking 1 (multipart Content-Type bypassed the body cap): read in the diff. `http.ts` now skips the cap only when the path is in the `allowStreamedUpload` registry and the type is multipart. The only `readUpload` callers are `/api/files/upload`, `/api/attachments` (both registered) and `/capture` (outside `/api/*`). Registration happens at route setup, before any request. The new test "a multipart Content-Type on a JSON route does not skip the cap" passes (see commands).
- Review 1 blocking 2 (e2e pairing an iPhone with a non-phone code): `e2e/pr/fix-handoff-device-gates.spec.ts` now passes `phone: true` (2-line diff). I did not run the e2e spec (Electron and Playwright were out of scope for this pass).
- Round 2 scope: only 5 files changed (http.ts, uploads/multipart.ts, files/upload.ts, qff1.test.ts, the e2e spec). All belong to the spec.
- Other items from review 1 were closed there and nothing changed in them in round 2.

## Minor
- The registry is a module-level Set, which is fine for one server per process but is shared across test servers in one process. No bug seen.
- Review 1's minor notes still stand (relayed phones fail the stored-row platform checks; `relayJson` callers in peers.ts have no mark; the PR body should mention both).

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` gave 14; merge-tree gave the 4 conflicts above.
- `git diff cdb8159a7 HEAD` read in full.
- `npx tsx --test --test-timeout=120000 src/plugins/devices/qff1.test.ts` via heavy.sh at 9e2807281: 12 pass, 0 fail.
- Fail-without-fix proof: blocked by tool-guard, not done. No probe files were written. The tree is unchanged (nothing was checked out).
