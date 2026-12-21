# QF-F1 review 1 (fix/qa-qf-f1, cdb8159a747168a4be7b454687dede295a90934c)
Verdict: changes.

## Base
Branch is 0 commits behind origin/build; `git merge-tree --write-tree` shows no conflicts.

## Closed items (read against the diff, plus probes where noted)
- sec-5-01: `relayedAsPhone` is applied at all three auth points (`/api/*`, `/events`, plugin routes). The relay marks every non-owner request. `ownerOrPhone` accepts the mapped principal only if the link's device row exists and is not revoked. The fixer's tests cover it. No probe of my own.
- sec-5-02, sec-5-15: read in the diff. The checkbox is always unticked, and the feed names natejly/tabs in both places.
- sec-5-03: `/device-proof` is keyed on the whole hash, takes 12 hex characters plus a nonce, and only answers for live rows. It is on the public list in sessions-auth.test.ts. `pickHomeRoute` filters with `isPairableUrl`. Residual risk: a stranger who can proxy to the real server could pass the proof (the nonce is not bound to the channel). Minor.
- sec-5-04, sec-5-05: the SSH relay strips the identity headers and adds a per-process secret. `/pair/complete` opens only while a relay code is live. The code goes over stdin into `BH_JOIN_CODE`. Read in the diff only.
- sec-5-06/09-04, sec-5-08, sec-5-11, sec-5-12, sec-5-14, sec-2-07: read in the diff. No problems found.
- sec-5-09: probe through a real server. An `ios` claim on an SSH relay code gives 403, on a mesh/owner link code 403. `phone:"true"` (a string) gives 400.
- The streaming cap works for chunked JSON. A 66 MB chunked JSON body gets 413.

## Blocking
1. **The sec-5-10 body cap is bypassed by a spoofed multipart Content-Type.**
   - Cause: `http.ts` skips the cap for any `Content-Type` that matches `^multipart/form-data`, on every `/api/*` route. Most routes read the body with `c.req.json()`, which ignores the content type.
   - Probe (real server, owner token, `POST /api/agents`, 66 MB body): `application/json` chunked gives 413. `multipart/form-data; boundary=x` gives 400 "Invalid JSON body" both chunked and with Content-Length. `Multipart/Form-Data` gives 400 too. In each multipart case the 66 MB was read and parsed before the 400, so the cap did not apply.
   - Expected: 413. A paired device can still make the server buffer an arbitrarily large body, which is what the finding was about.
   - Fix direction: skip the cap only for the routes that call `readUpload` (a path allowlist, or a flag the upload helper sets). Alternatively apply the streaming cap to multipart too, with the upload route's own 2 GiB ceiling as a per-route override. Add a test with a multipart content type on a JSON route.
2. **An e2e spec still pairs an iPhone with a non-phone code.**
   - `packages/desktop/e2e/pr/fix-handoff-device-gates.spec.ts`, the `pair()` helper at lines 8-11, mints a code with `{ url }` and no `phone:true`, then redeems it with `platform: 'ios'`. The new rule answers 403, so the first `expect(res.status).toBe(200)` fails.
   - The spec says the existing pairing tests now mint phone codes, but this file was missed. `test:scoped --no-e2e` does not run it.
   - Fix: pass `phone: true` in that mint call and run the spec. Also grep `e2e/` for other `platform: 'ios'` redemptions.

## Minor
- Relayed phones on a linked server do not pass checks that read the stored row's platform (phonegate.ts, sharedterm.ts, `notPhone` in devices/index.ts). The link row is a computer, so they fail closed. This is safe, but the "relayed phone" feature is only partly wired. The PR body should say so.
- `relayJson` calls in peers.ts (move, repos browse, stop and so on) use the link token with no relayed-phone mark. I checked that the ones I looked at are owner routes, so nothing is wrong, but this is worth confirming for each caller.
- A chunked text/plain body over the cap shows up to the client as ECONNRESET rather than a clean 413 (the stream errors mid-read). Acceptable.

## Commands run
- Typecheck (via heavy.sh) for server, desktop, daemon and protocol: all clean (rc=0).
- `pnpm test:scoped --no-e2e`: three bridge.reconcile failures plus one daemon join.test `enroll` timeout, all during heavy machine load. Re-run alone, `daemon/src/join.test.ts` gave 9 pass 0 fail and `server/src/bridge.reconcile.test.ts` gave 7 pass 0 fail. Everything else in the scoped run passed.
- Probe file `plugins/devices/zzprobe.test.ts` (body cap with five content-type and framing variants, ios claims with SSH relay and mesh codes). It has been deleted. `git status` is clean.
- Not done: running each added test against the parent commit to prove it fails without the fix. That is not verified. The fixer's own proof exists only for the meetings test.
