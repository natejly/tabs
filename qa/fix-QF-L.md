# QF-L: CLI adapter drift

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/qf-qf-l, branch fix/qa-qf-l (from origin/build f1961cda9). Source: audit-cli.verified.md, cli-01 to cli-11.
Probed with the installed codex-cli 0.172.0 (`codex app-server generate-json-schema`, with and without `--experimental`; `codex features list`). claude, cursor-agent and grok are not on PATH for this agent, so their items stay code-only.

## Scope
Make the CLI compatibility advisory real, move Codex's rewind off a removed method, stop one leaking Codex feature, and fix the small honesty items. Server only (packages/server/src/plugins/{providerupdates,codex-cli,grok-cli,claude-code}) plus docs/cli-manifest.json.

## Findings

| id | status | file:line | fix plan |
|---|---|---|---|
| cli-01 | confirmed | providerupdates/manifest.ts (BUNDLED) and docs/cli-manifest.json: codex min 0.100.0, testedThrough 0.999.0; claude 2.99.99; cursor 2099.1.1; grok 0.999.0; `broken` empty, so `advisory()` (compat.ts:21) can never return `limited` | Set real bounds from what was verified: claude min 2.0.0, testedThrough 2.1.327; codex min 0.150.0 (the gpt-5.5 entry already needs it; `thread/revert` and the permission-profile API are newer than 0.100), testedThrough 0.172.99; cursor testedThrough 2026.12.99; grok min 2.0.0, testedThrough 2.0.99 (args.ts cites 2.0.15). Bump `updated`. Edit both files identically. Add a test that the JSON file equals BUNDLED, and that a version one past testedThrough gives `limited` and one below min gives `unsupported` for each driver. |
| cli-02 | confirmed | codex-cli/query.ts:416 `thread/rollback` | Absent from 0.172's schema, stable and `--experimental` alike. Its replacement `thread/revert` takes `{ threadId, beforeTurnId }` (not a count) and only works on a paginated thread. Plan: keep one try with `thread/revert`: read the thread's turns (`thread/read` with turns), take the id of the first turn to drop (`turns[len - n]`), call revert; if the server answers method-not-found, fall back to the old `thread/rollback`. Failure stays non-fatal but must also post a visible notice to the session (today it only goes to stderr), saying the files were rewound but the Codex conversation was not. Teach fakecodex.mjs `thread/revert` and `thread/read` turns. |
| cli-03 | plausible, not provable here | grok-cli/query.ts:67 `accessOf`, args.ts:39 (`--allow Edit(./**)`) | Needs a real grok. No behaviour change without a live run. Fix: correct the comment in args.ts so it claims only what is checked (edit rule given; the tripwire kills a started disallowed call), and add a test that the default path's argv has the edit allow rule and no `--always-approve`. |
| cli-04 | plausible, unprovable | codex-cli / cursor aliases | Not provable by reading. No change. Recorded as not actionable. |
| cli-05 | plausible, unprovable | n/a | No change. Not actionable without the CLI. |
| cli-06 | plausible, low | claude-code/ccopts.ts (no `systemPromptSnapshot` option) | Behaviour depends on the installed claude. No change; note kept. |
| cli-07 | confirmed (code) | codex-cli/query.ts:~284 `onNote` switch has no default | Add a `default:` that drops unknown methods silently but remembers the first unseen method name per run and writes it once to stderr ("Codex: ignored an unknown notice: <method>"), so protocol drift is visible. Test with fakecodex emitting an unknown notification: no throw, one line. |
| cli-08 | plausible, low | n/a | Detail not in the report; no change. |
| cli-09 | confirmed | codex-cli/cli.ts:107 `ISOLATE` | Probe on 0.172: `--disable plugins --disable apps --disable hooks` leaves `computer_use` true; adding `--disable computer_use` turns it off. Add it to ISOLATE (the doc comment says computer use is isolated). Test on `appServerArgs(true)`. |
| cli-10 | plausible, unverifiable | grok-cli | grok not installed. No change. |
| cli-11 | confirmed, nit | codex-cli/profile.ts:27 "verified live on 0.174" | The installed and tested Codex is 0.172. Change the comment to 0.172. |

Refuted: none. Already fixed: none.

## Tests planned
- providerupdates.test.ts: manifest JSON equals BUNDLED; per driver `limited` above testedThrough, `unsupported` below min, `ok` at the installed version.
- codex.test.ts: rewind uses `thread/revert` with the right turn id; falls back to `thread/rollback` on method-not-found; failure raises a visible notice; unknown notification is ignored with one stderr line; `appServerArgs(true)` includes `--disable computer_use`.
- grok.test.ts: default argv has the edit allow rule and no `--always-approve`.
Each test is shown to fail on the parent commit by checking out the old source files over a committed fix.

## Risks
- Raising codex min to 0.150.0 shows "Unsupported" for owners on older Codex; matches the existing gpt-5.5 requirement, and the advisory is not a hard block.
- `thread/revert` semantics on non-paginated threads are unverified live; hence the fallback and the visible notice.
- A refreshed remote manifest replaces the bundled one, so owners get the corrected bounds only when the file in the repo is updated too (both edited here).

## Owner calls
None. Items cli-03, 04, 05, 06, 08, 10 need a live grok, cursor or claude run; they are left as notes, not blockers.

## Round 1

Changed (all under packages/server/src/plugins unless noted):
- cli-01: providerupdates/manifest.ts and docs/cli-manifest.json, identical edits. claude testedThrough 2.1.327 (min stays 2.0.0); codex min 0.150.0, testedThrough 0.172.99; cursor testedThrough 2026.12.99; grok min 2.0.0, testedThrough 2.0.99; updated 2026-12-20. The existing "repository copy matches bundled" test covers the pair.
- cli-02: codex-cli/query.ts rewind: `thread/read` (includeTurns) then `thread/revert` with `beforeTurnId = turns[len - n]`; method-not-found (-32601) falls back to `thread/rollback`; any other failure (or too few turns) writes stderr and an assistant text row "The files were rewound, but the Codex conversation was not...". fakecodex.mjs: `thread/read`, `thread/revert`, mode file `<FAKE_CODEX_LOG>.mode` (norevert, norollback, unknownnote).
- cli-07: query.ts onNote `default:` drops unknown notices and writes the first unseen method once per run to stderr.
- cli-09: codex-cli/cli.ts ISOLATE gets `--disable computer_use`.
- cli-11: codex-cli/profile.ts comment says 0.172.
- cli-03: grok-cli/args.ts comment narrowed to what is checked. The argv test (edit allow rule, no `--always-approve`) already existed in grok.test.ts, so no new test.

Tests (codex.test.ts, providerupdates.test.ts): P09 now expects thread/revert with the right turn id; "QF-L cli-02" fallback and visible-notice tests; "QF-L cli-07" unknown notice; "QF-L cli-09" appServerArgs; "QF-L cli-01" real bounds per driver. Three existing assertions on the `disabled` list now include computer_use.
Proof each fails without the fix: see the PR body (run after commit, against the parent's source files).

Left out: cli-04, 05, 06, 08, 10 (unprovable without the CLIs; no change). cli-03 behaviour (needs live grok).
Decisions: unknown-notice line is written once per run (first method only), as the plan said. Rewind fallback only on method-not-found so a real failure is shown, not retried blindly.

## Round 2

Review blocker cli-07: the default branch reported known Codex methods. Fix: codex-cli/notices.ts (KNOWN_NOTICES, the 87 methods of 0.172 plus rawResponseItem/completed); query.ts default branch reports only methods outside it. Test in codex.test.ts: a normal run leaves no "unknown notice" in stderrTail (the round 1 unknownnote test still passes). Minor items left: thread/turns/list route unverified live (no authenticated Codex); ISOLATE comment garble left as is; claude/grok/cursor bounds code-only. Decision: the set is static from the installed schema; refresh when the tested Codex bound moves.
