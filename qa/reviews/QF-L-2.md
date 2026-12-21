# QF-L review 2 (fix/qa-qf-l, c75412138)
Verdict: pass.

## Closed items
- Base: 0 commits behind origin/build (f1961cda9); merge-tree clean.
- Review 1 blocker (cli-07 false lines): fixed. notices.ts KNOWN_NOTICES compared against `codex app-server generate-json-schema` ServerNotification.json: 87 of 87 schema methods present, none missing; the only extra is rawResponseItem/completed (intended, the adapter reads it). Server-request methods (requestApproval etc.) go through a different path, not onNote.
- New test "QF-L cli-07: a normal run ... leaves no unknown-notice line" fails with query.ts from HEAD~1 and passes with the fix; the round 1 unknownnote test still passes.
- cli-01, 02, 09, 11, 03: unchanged since review 1, which verified them (proof of failure on parent sources was 8 tests).
- Typecheck (server tsc --noEmit): exit 0.
- Suites codex-cli + providerupdates + grok-cli: 153 tests, 149 pass, 3 skipped, 1 fail under heavy load: "a steer Codex rejects falls back to a new turn" (waitFor timeout). It is a pre-existing test unrelated to this diff; re-run alone it passes (1/1). Treated as a load flake.
- git status clean after restoring query.ts.

## Blocking
None.

## Minor
- thread/read includeTurns vs the schema's thread/turns/list: still unverified live (no authenticated Codex); the visible notice covers failure.
- claude, grok, cursor bounds are code-only (CLIs not installed).
- The ISOLATE comment is still garbled.
- KNOWN_NOTICES is static for 0.172; it needs a refresh when the tested Codex bound moves, so later Codex versions will name newly added notices once per run (by design).
- The steer-fallback test is timing-sensitive under machine load.

## Commands
- git fetch origin; git merge-tree --write-tree --name-only origin/build HEAD: clean.
- Schema comparison script against a freshly generated schema: 0 missing.
- heavy.sh pnpm exec tsc --noEmit: exit 0.
- heavy.sh tsx --test (codex-cli, providerupdates, grok-cli): 149 pass, 1 flaky fail (passes alone), 3 skipped.
- Proof: query.ts from HEAD~1 over HEAD, QF-L tests: 1 fails (the new cli-07 test); restored.
