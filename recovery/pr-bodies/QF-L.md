QF-L: CLI adapter drift (manifest bounds, Codex rewind)

## Summary
- **cli-01:** the CLI compatibility advisory can now return "limited" or "unsupported". Real bounds replace the placeholder ones in both `providerupdates/manifest.ts` and `docs/cli-manifest.json`: claude tested through 2.1.327 (min 2.0.0), codex min 0.150.0 and tested through 0.172.99, cursor tested through 2026.12.99, grok min 2.0.0 and tested through 2.0.99.
- **cli-02:** Codex rewind no longer depends on the removed `thread/rollback`. It reads the thread's turns, then calls `thread/revert` with the id of the first turn to drop. If the server answers method-not-found it falls back to `thread/rollback`. Any other failure writes to stderr and adds a visible assistant row saying the files were rewound but the Codex conversation was not.
- **cli-07:** unknown Codex notices are dropped and the first unseen method per run is written once to stderr, so protocol drift is visible. A list of the 87 methods of Codex 0.172 (`codex-cli/notices.ts`, plus `rawResponseItem/completed`) keeps known-but-unused notices from being reported.
- **cli-09:** `--disable computer_use` is added to the isolated Codex app-server arguments, so computer use no longer leaks into isolated runs.
- **cli-11:** the profile comment says 0.172, the tested Codex version, instead of 0.174.
- **cli-03:** the `grok-cli/args.ts` comment now claims only what is checked. The existing test for the default argv (edit allow rule, no `--always-approve`) already covers it.
- cli-04, 05, 06, 08 and 10 were not changed. They cannot be proven without the live claude, cursor-agent or grok CLIs.

## Tests
New or changed: `codex-cli/codex.test.ts` (P09 now expects `thread/revert` with the right turn id; "QF-L cli-02" fallback and visible-notice tests; "QF-L cli-07" unknown notice; a normal run leaves no unknown-notice line; "QF-L cli-09" `appServerArgs`; three existing assertions on the `disabled` list now include `computer_use`), `providerupdates/providerupdates.test.ts` ("QF-L cli-01" real bounds per driver), and `codex-cli/fakecodex.mjs` (teaches `thread/read` and `thread/revert`).

Commands the passing review (round 2) ran:
- Typecheck `pnpm exec tsc --noEmit` in the server: exit 0.
- Suites `codex-cli`, `providerupdates` and `grok-cli`: 153 tests, 149 pass, 3 skipped, 1 fail under heavy load ("a steer Codex rejects falls back to a new turn", a wait timeout). It passes when re-run alone (1 of 1).
- Schema check: `KNOWN_NOTICES` against a freshly generated Codex 0.172 notification schema: 87 of 87 present, 0 missing.
- Fail-without-fix proof for round 2: `query.ts` from the previous commit over HEAD, the new cli-07 test fails and the round 1 unknown-notice test still passes. Round 1 proof: with `query.ts`, `cli.ts` and `manifest.ts` from origin/build, 8 tests failed and 104 passed.

## Review
- `audit-1219/qa/reviews/QF-L-1.md`: round 1, verdict: changes (blocking: cli-07 reported known notices on every real run), covering 847e1f919.
- `audit-1219/qa/reviews/QF-L-2.md`: round 2, verdict: pass, no blocking items, covering c75412138.
- The branch head is c75412138, which equals the head the passing review covered.

## Notes
- Raising the codex minimum to 0.150.0 shows "Unsupported" for owners on older Codex. This matches the existing gpt-5.5 requirement, and the advisory is not a hard block.
- `thread/read` with `includeTurns` may be deprecated for paginated threads, and `thread/revert` only works on paginated threads. The schema's own route is `thread/turns/list`. This was not verified live (no authenticated Codex); the visible notice covers a failure.
- The claude, grok and cursor bounds are code-only, because those CLIs were not installed on the review machine.
- The `KNOWN_NOTICES` list is static for 0.172 and needs a refresh when the tested Codex bound moves; later Codex versions will name newly added notices once per run, by design.
- The ISOLATE doc comment in `codex-cli/cli.ts` is still garbled.
- The steer-fallback test is timing-sensitive under load.
- `origin/build` has moved 14 commits since the review; a trial merge is clean.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
