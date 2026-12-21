# QF-F1 review 3 (fix/qa-qf-f1, d0875b376)
Verdict: changes.

## Blocking
1. **The relay mark lets the `tabs` command token escape its restrictions (new hole, from sec-5-01).** `relayedAsPhone` (auth.ts) maps any owner principal with a truthy `via` to a phone device principal when `x-tabs-relayed-phone` is present. The command token's principal is `{ kind: 'owner', via: CLI_VIA }`, so it qualifies. Anyone holding the command token (a Bot, which is exactly the party the command allowlist restrains) can add the header and stop being the command: `isCli` becomes false and the `cliMayCall` / `cliRefused` checks never run.
   - Repro (probe test in this tree, removed after): real server from `createApp`, `ensureCliToken(root)`, three GETs with `Authorization: Bearer <cli token>`, with and without `x-tabs-relayed-phone: 1`.
   - Expected: header makes no difference (403 for all). Actual: `/api/devices/me` 403 -> 200, `/api/settings` 403 -> 200, `/events` 403 -> 200 (the all-Bots chat stream the code says the command never reads).
   - Fix direction: in `relayedAsPhone` return `p` unchanged when `p.via === CLI_VIA` (or only map a `via` that is a real link device row). Add a test: the command token with the header stays refused on `/events` and `/api/settings`. Also consider a relayed owner-grant principal that is not a link.
2. **`pnpm test:scoped --no-e2e` fails on this head.** One failure in the daemon group: "a daemon restart with a live spawn ends the server-side stream instead of hanging (bootId changed)" (239 pass, 1 fail in that run; the other groups passed, 9/25/12). The package says round 1 saw daemon spawn tests fail on build too, but I did not prove it fails on a clean origin/build, so it is not closed. Fix direction: re-run that file alone on this head and on origin/build; if it also fails on build, record the evidence in the spec and the scoped run needs to be green or exempted by the main session.

## Closed items
- Base: `git rev-list --count HEAD..origin/build` is 0; `merge-tree --write-tree` returns a tree with no conflicts. Review 2 blocking 1 is closed.
- Review 2 blocking 3 (typecheck): `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json` through heavy.sh, exit 0. I did not re-run desktop, daemon and protocol typechecks.
- Round 2 multipart cap bypass: read in the diff (`isStreamedUploadPath` plus multipart type, only `/api/files/upload` and `/api/attachments` registered). No probe broke it.
- sec-5-04, 5-05, 5-09, 5-10, 5-12 (diff read): pair/complete accepts the relay secret only while a relay code is live, the relay strips tailscale/x-forwarded/x-tabs headers, phone codes gate `ios`, per-address audit cap. No flaw found by reading; not individually probed.

## Not verified
- Review 2 blocking 2 (each added test fails without its fix): I did not run the fail-without-fix proofs this round, so only the round 3 claim by the fixer stands (11 pass, 1 fail with the parent http.ts). The new probe in blocking 1 shows `qff1.test.ts` has no case for the command token.
- Desktop, daemon, protocol tests and the full server suite (http.ts and protocol are core files) were not run by me this round.

## Minor
- `relayedAsPhone` ignores the header's value on purpose; fine, but document that it also applies to every `via` principal, not only links.
- Review 1 and 2 minors still stand (relayed phones fail stored-row platform checks; `relayJson` callers in peers.ts send no mark; the PR body should say so).

## Commands run
- `git fetch origin`; `git rev-list --count HEAD..origin/build` = 0; `git merge-tree --write-tree --name-only origin/build HEAD` clean.
- `git diff origin/build...HEAD` read (server auth, http, devices, sshenv, uploads, peers, bridge).
- Probe `packages/server/src/plugins/devices/probe3.test.ts` via heavy.sh with `tsx --test`: 1 fail, log line `PROBE me 403 200 settings 403 200 events 403 200`. File deleted; `git status` clean.
- `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json` (heavy.sh): exit 0.
- `pnpm test:scoped --no-e2e` (heavy.sh): exit 1, one failing daemon test named above.
