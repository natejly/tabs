# BG-SV3 review 1 (fix/bg-server-plugins, 9ed828b47)
Verdict: changes.

Base: merge-base 68a506a21; origin/build is 52a3a8e2f..bf76608f6, 20 commits ahead. The branch does NOT merge cleanly (see blocking 1).

## Closed items (verified in my own runs, at 9ed828b47)
- Findings 1-15, 17, 18 (stale tests), 5 (zone pinned), 6 (guide), 12 (rawctx), 10 and 11 (ratchet and scanner): the 20 owned/related server files pass, 216 of 216 (log: sv3r1.Bgxr/owned.log under the scratchpad). The allowlist only lost lines (diff of coreimports.test.ts: removed `hooks.ts` and `approvals.ts ... 'mac'`, added none).
- Findings 19-22 (retrieval index, memory facts) pass in that run. Finding 23 (daemon mesh.test.ts) passes alone, 13 of 13, with --test-timeout=120000.
- Fail-without-fix: with the 27 non-test source files checked out from 68a506a21 (hooks.ts restored, then the tree restored and git status empty), guide, cli-chat providers (new test), coreimports, rawctx, v3 and the new webhooks publicRoutes test all fail (6 failed, 58 passed). Matches the PR body.
- Typecheck: server and protocol `tsc --noEmit` both exit 0.
- `pnpm test:scoped --no-e2e`: 261 of 261 pass.
- Full server suite (http.ts changed): 6622 tests, 32 fail. 28 of the 32 names are in i21-m-server.names (pre-existing, none is an owned BG-SV3 name). The other 4 (importscan "scan: counts Claude and Codex", outside "scopes: repos limit", readopt, codex "plain Enter steer") failed only because my TMPDIR path contained "r1" and "scratch"; re-run alone with a neutral TMPDIR: 133 of 133 pass. Not a package fault.
- Code reading: the production diff is generic (predicates in protocol, `setCliChatStatus` in the `setPlanModels` pattern, `binDirs` moved to sandbox/, route moved behind `publicRoutes`). Behaviour is identical at each rewritten site (`RUN_ON` is exactly cloud|local). No deleted test, no skip, no weakened ratchet number.

## Blocking
1. **Stale base, real merge conflicts.** `git merge --no-commit --no-ff origin/build` (then aborted, tree restored to 9ed828b47, status empty) conflicts in four files: packages/server/src/http.ts (protocol import line, both sides edited it; build added `buildInfo()` to /health), packages/server/src/plugins/claude-code/oneguide.test.ts, packages/server/src/plugins/devicepanel/index.ts (the package shortened its description, build also edited it), and packages/server/src/snapshot.golden.json. Expected: merge origin/build into the branch, resolve keeping every build change and every package change. Actual: the PR cannot merge. (`git merge-tree --write-tree --name-only origin/build HEAD` exits 1 and lists the same.)
2. **Golden must be redone against current build.** Build already regenerated snapshot.golden.json (GP-3, 44cd259f2, 50 lines added, 8 removed, prompt.ts changed). After the merge the golden needs one fresh UPDATE_GOLDEN=1 run on the merged tree, and the spec must list every hunk again. Note that the current golden diff has a hunk the spec's four-hunk list does not name: `ui_render` added to "call tool_search for ui_render ui_components" in both providers. The spec does not cite a commit for it (I did not trace its origin; GP-3 44cd259f2 on build also changed the prompt text). It is an unexplained hunk in the branch as it stands (the spec rule: every changed line explained), and it will clash with build's own version of the file.
3. After the merge, re-run the checks that depend on the merged core files (coreimports ratchet: build touched approvals.ts, http.ts, providers/keys.ts; slots, v3 catalog and description rule: build added plugins and edited descriptions; guide: build may add commands). I could not verify the merged tree because of blocking 1.

## Minor
- No handoff note: /Users/natejly/Desktop/personal-agent/audit-1219/handoff/BG-SV3.md does not exist (pkg-common requires the fix agent to write it).
- v3.test.ts catalog check was changed from a pinned id list to `[...BUILTIN ids, 'fakebox']`: it still catches a missing or extra plugin but no longer pins order. The spec records the reason (eleven ids missing), so I do not count it as a weakened assertion, but the owner may prefer a pinned list.
- slots.test.ts: the comment `// the bookmarks plugin is a Core consumer (P94)` now sits on `['core']`, where bookmarks is filtered out; the comment is stale.
- hookroute.ts has a dangling doc comment line between the imports and `readCapped`.
- Eleven plugin descriptions were shortened (user-visible in Settings) to satisfy the 100-character rule of v3.test.ts. The PR body mentions it; the spec table does not list it. Acceptable.

## Commands
- git fetch origin; git merge-tree --write-tree --name-only origin/build HEAD (exit 1, conflicts); git merge --no-commit --no-ff origin/build then git merge --abort (status clean after).
- heavy.sh npx tsx --test --test-timeout=120000 on the 20 files (owned.log): 216 pass. mesh.test.ts: 13 pass.
- Proof run (base sources over HEAD tests): 6 fail, restored, git status empty.
- tsc server and protocol: 0. test:scoped --no-e2e: 261 pass. Full server `pnpm test`: 6550 pass, 32 fail (28 baseline, 4 TMPDIR artifacts that pass alone).
- No probe files were written; the tree is exactly as found (HEAD 9ed828b47, clean).
