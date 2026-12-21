QF-F1: remote, relay and phone route hardening

## Summary
- sec-5-01 (medium): a paired phone no longer acts as the owner on a linked server. The relay marks non-owner requests with `x-tabs-relayed-phone`, and the receiving server maps a link token that carries it to a device principal (`relayedAsPhone` in `auth.ts`). The `tabs` command token is never mapped. sec-5-04 (medium): SSH environment pairing now completes through `/pair/complete`. sec-5-05 (low): the SSH relay drops forwarded and Tailscale headers, and the pairing code no longer appears in a command line.
- sec-5-06 = sec-9-04 (medium): `file/range` and `file/raw` obey "Let a paired phone review code". sec-5-09 (low): an `ios` device needs a code minted with `phone: true`. sec-2-07 (low): the phone watch socket closes when "watch" is turned off.
- sec-5-02, 5-03 (low): the Join checkbox always starts unticked, and route racing verifies the server with a `/device-proof` HMAC before an address can win, so the device token no longer goes to whichever address answers first.
- sec-5-08 (low): `autoUpdateProviders` and `providerUpdateChecks` are owner-only. Build's `OWNER_SETTINGS_KEYS` check in `http.ts` is kept (not replaced by the older inline list). The two new keys were added to `OWNER_SETTINGS_KEYS` in `packages/protocol/src/ownerKeys.ts`, which also keeps a plugin from changing them.
- sec-5-10, 5-11, 5-12 (low): a streaming 64 MB body cap on `/api/*` (multipart upload routes are exempt), gated pressure, lease and Live Activity routes with row caps, and a per-address limit on `auth_failure` audit rows. sec-5-14, 5-15 (nit): lock-screen push can hide Bot names (on by default), and the update feed names `natejly/tabs`.
- All fourteen findings assigned to the package are fixed (sec-5-01 to 5-15 except 5-07 and 5-13, which belong to other packages, plus sec-9-04 and sec-2-07).

## Tests
- New: `plugins/devices/qff1.test.ts`, `plugins/claude-code/peers.relayphone.test.ts`, `plugins/claude-code/phonefiles.test.ts`, `sshenv.test.ts`, `daemon/src/join.test.ts`, `desktop/src/main/qff1.test.ts`, `desktop/src/main/connection.test.ts`. Extended: `liveactivity.test.ts`, `view.test.ts`, `phonegate.test.ts`, `files/upload.stream.test.ts`, `plugins/scopeowner.test.ts`, `plugins/contract.test.ts` (d: the probe list has the two new keys), and the existing pairing tests, which now mint phone codes.
- sec-5-08 test (`qff1.test.ts`): a device PUT of either key gets 403 and the owner PUT gets 200. With `ownerKeys.ts` restored to `origin/build`, `qff1.test.ts` and `scopeowner.test.ts` give 15 pass, 2 fail; with the fix, 17 pass, 0 fail (with `scope.test.ts`).
- Review 4: the new test that the relay mark cannot turn the `tabs` command token into a device fails without the fix in `auth.ts` (12 pass, 1 fail). Server and protocol `tsc --noEmit`: exit 0.
- Review 5 (head 69fe66b41): protocol and server `tsc --noEmit`: exit 0. `pnpm test:scoped --no-e2e`: server group 258 pass, 1 fail, other groups 9, 25 and 12 pass, 0 fail. The one failure is `contract.test.ts` (e) "import closure", which fails the same way on build.
- Leftover failures check (`QF-F1-leftover.md`, each file 3 runs alone): the failures the fix agent saw in `browsermcp.test.ts` (2), `v3.test.ts` (1) and `contract.test.ts` (e) are build failures: the same tests fail with the same diffs on build 2b054bbe1, and no QF-F1 file touches those subjects. `bridge.reconcile.test.ts` passes 7 of 7 in each run: its failure was a load flake in the scoped run. Nothing there comes from QF-F1.

## Review
- `audit-1219/qa/reviews/QF-F1-1.md`, `QF-F1-2.md` and `QF-F1-3.md`: changes (the streamed body cap, a spoofed multipart type on JSON routes, and the command-token escape in the relay mark). `QF-F1-4.md`: pass at efc799676. `QF-F1-merge.md`: main-session note, changes (a content conflict with build in `http.ts` over the owner settings list). `QF-F1-5.md`: pass, no blocking items, covering 69fe66b41, the merge of `origin/build` 2b054bbe1. `QF-F1-leftover.md`: none of the leftover failures come from QF-F1.
- The branch head is 69fe66b41, which equals the head the passing review 5 and the leftover check covered. At review 5 it was 0 behind build and the merge was clean.
- **Integration (INT-1225):** this head was merged on build bbd7b0f67 together with QF-I, TAB-2, MA-2, TAB-2b and BG-TS. The merges had no conflicts, both trees typecheck with 0 errors, and no test fails only on the merged tree. An independent check of the raw logs agrees (`audit-1219/recovery/INT-1225.md`). The batch's one changed e2e spec, fix-handoff-device-gates, passed on the merged tree. It lands as a merge commit pinned to this head.
- **One commit is a backup:** 612ae4430, "WIP snapshot: qf-qf-f1 (backup 2026-12-20)", was made during the 12-20 recovery. Its 44 files are this package's own fixes, and a scan for secrets found none. History is not rewritten.

## Notes
- Known limits: a relayed phone on a linked server fails checks that read the stored row's platform (they fail closed). `relayJson` callers in `peers.ts` send no relay mark and were not audited one by one. A linked server that is not updated yet still treats a relayed phone as the owner, so update both ends. A server without `/device-proof` is never chosen as a faster route.
- Behaviour the owner will notice: `pnpm pair` needs `--phone` to create an iPhone; the Join box starts unticked; the lock-screen push shows "Tabs" and "Working" or "Done" by default.
- Manual QA still to do: pair a real iPhone from Settings, Devices and from "Add a phone"; link two servers and answer an approval from the phone with "Always" (must be allow-once on both); add an SSH environment against a real host (tested against fakes only); move networks with a saved LAN route.
- QF-M changes the same `http.ts` region and lands after this PR. `/device-proof` is a separate route from QF-E1's `/health?proof=` (PR #1769) and does not touch that line.
- No screenshots.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
