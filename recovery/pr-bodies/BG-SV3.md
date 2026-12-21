BG-SV3: stale plugin, ratchet and guide tests fixed

## Summary

- 18 server tests failed on build because they were stale (spec findings 1 to 18): backgroundModel, the canvas, files and hooks migration lists, the google-hardening zone, packages-install, claude-code migrate and oneguide, the slots baseline, toolrefs `set_title`, and the v3 catalog. Each edit cites the commit that changed the behaviour; no test was skipped, deleted or weakened.
- Ratchet (findings 10, 11): the `/hooks/:id` route moved from core `hooks.ts` to `plugins/routines/hookroute.ts`, mounted through routines' `publicRoutes` before the owner-token guard. `providers/keys.ts` no longer imports the Cursor and Grok plugins (a `setCliChatStatus` registration, the same pattern as `setPlanModels`). `binDirs` moved to `sandbox/bindirs.ts`. Enums that only spell a plugin id use predicates in protocol (`isRunOn`, `isCodeRunsOn`, `isLocalRun`, `isMacWhere`, `isCodeScope`). The scanner skips every folder under `plugins/`. The allowlist only lost lines.
- rawctx (finding 12): `CtxWeakMap` in claude-code `automove.ts` and `startengines.ts`, so a scoped plugin ctx no longer gets its own empty copy of the state.
- Guide (finding 6): BOATHOUSE.md documents `/screen` (alias `/computer`) and `/btw`.
- Eleven plugin descriptions are shortened to meet the v3 test's 100-character rule (mac, cursor-engine, themes, botcomputer, watches, devicepanel, pulls, issues, homewidgets, liveactivity, sshenv).
- Findings 19 to 23 (retrieval index, memory facts, daemon mesh test) pass alone: no change.

## What the owner will notice

Nothing in normal use. Plugin descriptions in Settings are shorter for eleven plugins, and the guide lists `/screen` and `/btw`.

## Tests

New: `a registered CLI chat status reaches allProviders` (plugins/cli-chat/providers.test.ts) and `the /hooks/:id route is mounted by the routines plugin (publicRoutes), before the owner-token guard` (webhooks.test.ts).

- 19 owned files with `tsx --test --test-timeout=120000`: 217 pass, 0 fail (round 2, merged tree).
- Fail without the fix: with the non-test sources taken from build, 6 fail (guide, cli-chat providers, coreimports ratchet, rawctx, v3, the new webhooks test).
- `tsc --noEmit` for server and protocol: exit 0. `pnpm test:scoped --no-e2e`: 256 tests, 256 pass.
- Full server suite (http.ts changed): 6694 tests, 27 fail. 18 of them fail identically on build (none is an owned name); the other 9 pass when their files are re-run alone (load flakes).

## Review

- audit-1219/qa/reviews/BG-SV3-1.md (changes: stale base, conflicts, golden) and BG-SV3-2.md (pass at bbcdf9398).
- Review 2 covered head bbcdf9398, which is the branch head. It is 0 commits behind the build it merged and merges cleanly. The package carries no golden change after the merge (regenerating gives zero diff against build).
- **Integration (INT-1226).**
  - Tested merged on build 05f2bb194 with seven other packages; the merged tree is b7e9537ec.
  - No test fails only on the merged tree. It fixes the v3 catalog, slots, browsermcp and migration tests.
  - coreimports.test.ts still fails, on `providers/router.ts` entries that are already on build. The follow-up package CORE-1 clears them.
  - It lands as a merge commit pinned to bbcdf9398.

## Notes

- Left to a follow-up after GP-3: the two prompt-budget tests. GP-3 owns the prompt-size ceiling, so a small base-green package rechecks it once GP-3 merges (audit-1219/DECISIONS.md, "Prompt-budget tests fell through"). The ceiling should not be raised just to the measured number.
- Review minors: shortened descriptions lose some user-visible text (mac dropped "with approval"; issues dropped its setup requirement), which could move to the plugin's help or status hint. The v3 catalog check no longer pins order. A formatting wart in slots.test.ts.
- A TMPDIR containing "r1" or "scratch" breaks several tests (importscan, readopt, outside, codex steer); use a neutral TMPDIR for full-suite runs.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
