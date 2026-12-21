# BG-SV3: server plugin, ratchet, migration, memory and golden tests, and the daemon mesh test

Branch fix/bg-server-plugins, base origin/build 68a506a21. Spec: audit-1219/qa/fix-BG-SV3.md (Round 1).

## What changed and why

Findings 1-18 of the spec (names in bg-sv3.names). Findings 19-22 and 23 pass alone: no change.

Stale tests, each with a comment citing the commit that changed the behavior (6b2dca42e, 2992f8570, 078cadd7e, a337165b5, and others):
- backgroundModel (1), canvas/files/hooks migration lists (2-4), google-hardening zone pinned (5), packages-install uses `mac` (7), claude-code migrate (8) and oneguide (9), slots baseline from `alwaysOn` plugins (13-15), toolrefs `set_title` (17), v3 catalog from BUILTIN and always-on set from the registry (18).

Product fixes:
- **Ratchet (10, 11).** The allowlist only lost lines. The `/hooks/:id` route moved from core `hooks.ts` to `plugins/routines/hookroute.ts` and is mounted through routines' `publicRoutes` (same place in the app, before the owner-token guard). `providers/keys.ts` no longer imports the Cursor and Grok plugins: `setCliChatStatus` registration, the same pattern as `setPlanModels`. `binDirs` moved to `sandbox/bindirs.ts`. Enums that only spell a plugin id use predicates in protocol (`isRunOn`, `isCodeRunsOn`, `isLocalRun`, `isMacWhere`, `isCodeScope`). The scanner skips every folder under `plugins/` (cli-chat is a library folder).
- **rawctx (12).** `CtxWeakMap` in claude-code automove.ts and startengines.ts: a scoped plugin ctx no longer gets its own empty copy of the state.
- **Guide (6).** BOATHOUSE.md documents `/screen` (alias `/computer`) and `/btw`.
- **Catalog descriptions.** The v3 test's rule (100 characters) was broken by eleven plugins (mac, cursor-engine, themes, botcomputer, watches, devicepanel, pulls, issues, homewidgets, liveactivity, sshenv); each description is shortened, the meaning kept.
- **Golden (16).** Regenerated once; four hunks, all explained: html_render tool block and prompt line (c6bb936d6, P44), the tool count in the `execute` description (67 to 68, same cause), `Issues (issues)` in the not-connected list (9e69f6fd8, P79), in both providers. The order of tools did not change.

## Tests and proof

New tests: `a registered CLI chat status reaches allProviders` (plugins/cli-chat/providers.test.ts), `the /hooks/:id route is mounted by the routines plugin (publicRoutes), before the owner-token guard` (webhooks.test.ts). Updated: the 18 server files above.

Fail without the fix (HEAD's tests against 68a506a21's source files, then restored): guide, cli-chat providers, coreimports ratchet, rawctx, v3 (description rule), webhooks (the new test): 6 failed, 58 passed. The stale-test and scanner fixes live in the test files themselves; their failure at the base is the original finding (18 names failing at 68a506a21).

| command | passed | failed |
|---|---|---|
| owned server files (17 files, run 1) | 208 | 3 (guide /btw, v3 list, webhooks async leak: all fixed after) |
| same files plus golden, retrieval index, memory facts (run 3) | 231 | 1 (v3, fixed after) |
| v3.test.ts alone, final | all ok | 0 |
| v3, golden, coreimports, webhooks, corefold (run 7) | 62 | 1 (v3 always-on list, fixed after) |
| daemon mesh.test.ts alone | 13 | 0 |
| full server suite (http.ts changed) | 6446 | 46: 26 names not in i21-m-server.names; 9 files re-run alone, all 510 tests pass; the only real one was v3 (fixed) |
| pnpm test:scoped --no-e2e, final | 261 | 0 |
| server and protocol tsc --noEmit | 0 errors | |

## Round 2 (merged origin/build, 40797c19c)

Conflicts in http.ts (import line), claude-code migrate.test.ts and oneguide.test.ts (build had the same fixes; build's kept), devicepanel/index.ts (build's collections plus the short description), snapshot.golden.json (build's). The package now carries no golden change: regenerating on the merged tree leaves zero diff against build, so the earlier hunks are all build's (P44, P79, GP-3 44cd259f2). Merged tree: 19 owned files 217 pass; server and protocol tsc 0; test:scoped --no-e2e 256 pass; full server suite 6694 tests, 18 fail, 15 names in the i21-m-server baseline, 2 tmp-path artifacts that pass alone (importscan 3 of 3).

## Behavior the owner will notice

None in normal use. Plugin descriptions in Settings are shorter for eleven plugins. The guide lists /screen and /btw.

## Left out

Finding 23 (mesh.test.ts) passes alone: a lease timing failure under a saturated host. Findings 19-22 pass.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
