# QF-E2 review 2 (fix/qa-qf-e2, 2f09cf38d0d0b2d9a7509929ac79639a984308bf)
Verdict: pass.

## Base
- `git fetch origin`: the branch is 0 commits behind origin/build (68a506a21 is an ancestor). `git merge-tree --write-tree --name-only origin/build HEAD` is clean.

## Merge commit 2f09cf38d, read as new code
- `git diff origin/build...HEAD -- packages/server/src/http.ts` is exactly three hunks: the protocol import of the OWNER_* lists, `AGENT_OWNER_FIELDS = OWNER_AGENT_FIELDS`, and the settings guard reading the shared lists. No QF-E1 or QF-G line in http.ts differs from build (/events and plugin routes outside /api, ticket route, owner-token checks, pairing, webhooks, secret sharing, wake guard, voice checks).
- `protocol/src/ownerKeys.ts` equals the removed inline lists key for key (settings 24, loop 5, assistant 2, agent fields 13), so no QF-E1 rule lost a key.
- browsermcp.ts and loop.ts differ from build only by the `scrubByPlugins` swap; QF-G's browsermcp changes are intact. scrubhooks.ts fails closed.
- Round 2 made no source edit beyond the merge.

## Closed items
- Items 01-12 and V1: source is unchanged since review 1, whose per-item probes and fail-without-fix proofs (at f80729d6e) still apply. All the package's tests pass on the merged head, apart from the build-baseline failures listed below.
- My own HTTP probe (deleted): a paired device PUT /api/settings with each key of OWNER_SETTINGS_KEYS, OWNER_LOOP_KEYS and OWNER_ASSISTANT_KEYS got 403 whenever the value differed from the stored one. Four keys (toolPolicy, allowUnsignedPlugins, allowWebhooks, modelOverrides) returned 200 only because the probe sent the stored default; the guard compares to the stored value by design, as on build.
- PR body P/audit-1219/prs/QF-E2.md exists and states the always-on change (cannot be switched off over the API) and the sec-4-06 / sec-4-07 extras.

## Blocking items
None.

## Minor items
- Still open from review 1: `Object.defineProperty(scoped.settings, 'lockedOn', ...)` is not trapped by the scope guard (an accident guard, not a regression).
- No UI changed in this package, so no screenshots apply.

## Commands and results (through heavy.sh, tsx --test --test-timeout=120000)
- `pnpm -r typecheck`: protocol, server, daemon, desktop all Done, rc=0.
- Targeted run, 18 files (QF-E1, QF-G and QF-E2 server tests): 194 tests, 188 pass, 6 fail. Five are the build baseline (contract "(e) import closure", slots x3, v3 "built-ins are plugins"). The sixth, v3 "L9 follow-up with worker", is a waitFor timeout under load and passes alone (3/3).
- `pnpm test:scoped --no-e2e`: 246 tests, 239 pass, 7 fail, exactly the build baseline (the five above plus two "SDK gets only the boathouse server" wiring tests).
- Full server suite (http.ts is core): 6504 tests, 6351 pass, 102 fail, 40 skipped, with the machine at memory pressure level 2. Failures not on build's list (i21-b-server.fails) were load failures ("fetch failed", waitFor timeouts). I re-ran the 16 files holding them (routeclass, mcp/off, rawctx, coreimports, settingsSync, toolrefs, snapshot.golden, skip-ui-copy, crew authority, remoteengine, delegate, browsermcp, midturn, promptbudget, crew room, missions): 238 tests, 223 pass, 15 fail, all on the build list except delegate "rule 6", which passes alone (15/15). Nothing new fails.
- Desktop suites: not re-run; the merge touched no desktop file of this package and the fixer's desktop run was green.
- Probe file deleted; `git status` clean at 2f09cf38d.
