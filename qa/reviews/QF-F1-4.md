# QF-F1 review 4 (fix/qa-qf-f1, efc799676)
Verdict: pass.

## Closed items
- Review 3 blocking 1 (command token escape): `relayedAsPhone` returns the principal unchanged for `via === CLI_VIA`. Probe (removed): the command token with the mark absent, with `x-tabs-relayed-phone: 1` and with an empty value, on 16 paths (`/api/devices/me`, `/api/settings`, `/events`, `/events?token=`, claude-code, files, agents, devices, pair/start, audit, plugins, dot-segment and encoded paths) with GET, POST and PUT: status identical in all 144 cases, no diffs.
- Review 3 blocking 2 (scoped run): scoped run on this head has failures only from load. Daemon group: "a daemon restart ... bootId changed" passed. The failures were peers.alwayson.integration.test.ts and upload.edge.test.ts (120 s file timeouts while heavy.sh had the machine at pressure level 2), "stdin -> stdout round trip" (a Mac-offline error in the scripts group) and "the device stamp is its own key" ("The time must be in the future", a date-dependent test, not in this package's files). The two timed-out files re-run alone with qff1.test.ts and the probe: 36 pass, 0 fail.
- New test fails without the fix: parent `auth.ts` restored, qff1.test.ts gave 12 pass, 1 fail, the failure being "the relay mark does not turn the tabs command token into a device". Restored with git checkout HEAD; `git status` clean.
- Base: branch is 34 commits behind origin/build, but `git merge-tree --write-tree --name-only origin/build HEAD` gives a clean tree with no conflicts.
- Typecheck: server and protocol `tsc --noEmit` exit 0 through heavy.sh.
- Earlier items (sec-5-01, 5-04, 5-05, 5-09, 5-10 with the upload path registry, 5-12) read in the diff again, no flaw found.

## Blocking
None.

## Minor
- Branch is 34 commits behind build; the main session should merge build before the PR (clean merge predicted), and re-run the scoped check there.
- `relayJson` callers (workflow run answer/cancel/resume, session stop, move, repo browse) send no relay mark, so a phone's action there arrives at a linked server as the owner. Same permission a phone already has at home for those routes, so not an escalation I could show, but the sec-5-01 fix does not cover them. Say so in the PR body (earlier minor stands).
- A relayed phone fails stored-row platform checks on the linked server (fails closed); in the PR body.
- Desktop and daemon typechecks and suites were not re-run by me this round (the diff there did not change since review 3; round 4 touched only `auth.ts` and `qff1.test.ts`). Full server suite not run: round 4 changed no new core file beyond `auth.ts`'s one-line guard.
- Scoped-run flakiness: peers.alwayson.integration and upload.edge time out when the heavy queue is saturated.

## Commands run
- `git fetch origin`; rev-list: 34 behind, 7 ahead; merge-tree clean.
- `git diff origin/build...HEAD` (auth, http, multipart, peers) read.
- `pnpm test:scoped --no-e2e` through heavy.sh: server group 232 pass, 2 file timeouts (re-run clean), other groups 9/25/12 pass; scripts-group and device-stamp failures noted above.
- tsx --test peers.alwayson.integration, upload.edge, qff1, probe4: 36 pass, 0 fail.
- Fail-without-fix check on auth.ts as above.
- `tsc --noEmit` server and protocol: exit 0.
- Probe file deleted; working tree clean.
