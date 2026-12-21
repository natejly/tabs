# BG-SV3 review 2 (fix/bg-server-plugins, bbcdf9398)
Verdict: pass.

Base: 0 commits behind origin/build (2b054bbe1); `git merge-tree --write-tree --name-only origin/build HEAD` exits 0 (no conflicts). Review 1's three blocking items (stale base, golden, re-run on merged core files) are all closed.

## Closed items (my own runs at bbcdf9398)
- Blocking 1 (conflicts): none now, see above. The package has 3 commits over build (merge 40797c19c plus 2 package commits), diff is 40 files, +137/-83.
- Blocking 2 (golden): `git diff origin/build...HEAD --name-only` contains no snapshot.golden.json; the package adds no golden hunk. The unexplained `ui_render` hunk is gone with it.
- Blocking 3 (re-run on merged core): typecheck, scoped and full server suite below, all on the merged tree.
- Fail-without-fix: with all 26 non-test changed files (plus hooks.ts) checked out from origin/build and the package's tests over them, 6 fail: guide ("mentions every slash command"), cli-chat providers (new test: registered CLI chat status), coreimports ratchet, rawctx, v3 catalog/description rule, and the new webhooks publicRoutes test. Restored with `git reset` plus `git checkout HEAD -- <files>`; git status empty, HEAD unchanged.
- Code reading (full production diff): every rewritten site is behaviour-identical. `isRunOn` = cloud|local (RUN_ON), `isCodeRunsOn` = mac|box, `isLocalRun`/`isMacWhere`/`isCodeScope` are exact `===` on the old literal; `noteWhere` hoists `isMacWhere(w)` and keeps both branches. `/hooks/:id` moved to routines/hookroute.ts unchanged, still mounted before auth through `publicRoutes` (the webhooks.test.ts auth, limit and 401-on-/api tests all pass). `setCliChatStatus` is registered at module load of cursor-cli/status.ts and grok-cli/status.ts, both imported by the plugin index files that builtin.ts loads, so production always has it; unregistered reads as not installed. `binDirs` body is byte-identical, moved to sandbox/bindirs.ts and re-exported. CtxWeakMap swap is mechanical.
- The ratchet allowlist only lost lines (`hooks.ts`, `approvals.ts ... mac`); none added. Scanner now exempts every folder directly under plugins/; the only non-BUILTIN-id folders are cli-chat (library), boathouse-browser and sshenv (different id spelling), so no previously scanned core code is newly hidden.
- Stale tests: each edit cites its cause; no skip, no deleted test, no weakened number. slots.ts `ids()` filter by `alwaysOn` is a superset of the old hand list; v3 catalog derived from BUILTIN (no longer pins order, accepted in review 1).

## Blocking
None.

## Minor
- Plugin descriptions shortened for the v3 100-character rule lose user-visible content: mac dropped "with approval"; issues dropped "Needs gh, glab, tea or az signed in, or a saved Linear key or Jira token; unverified" (the setup requirement). Consider moving that text to the plugin's help or status hint. PR body mentions the shortening, not these specifics.
- slots.test.ts `ids()` line has a formatting wart (`&&i !==`).
- Full-suite note: the handoff says 18 failures, I saw 27 (see commands); 18 of them fail identically on origin/build, the other 9 pass alone (load flakes), so none is package-caused.

## Commands and results
- git fetch origin; merge-tree: exit 0.
- heavy.sh `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json`: exit 0. `pnpm -C packages/protocol exec tsc --noEmit`: exit 0.
- heavy.sh `pnpm test:scoped --no-e2e`: 256 tests, 256 pass, 0 fail (log /private/tmp/claude-501/s/sv3rv2/scoped.log).
- heavy.sh full server suite (`pnpm test` in packages/server, TMPDIR neutral, http.ts changed): 6694 tests, 6627 pass, 27 fail (full.log).
  - 18 of the 27 fail identically on origin/build (detached checkout, 18 owning files run: 281 tests, 18 fail, same names; approval table golden diff has the same 506125-char size on both). Names include approval table golden, prompt budget x2, import closure (e), device settings writes, crew authority and routine label, creation paths, off by default, Mac set to never, OAuth x2, imessage skipApproval, latency, scan, box_shell, wiring x2. None is a BG-SV3 owned name.
  - The other 9 (audit "a wake the parent refuses", A3 x2, A4, B12 x4, "bound to a different conversation") pass when their files (delegate, claude.stream-failure, claude.thinking) are re-run alone on the branch: 61 tests, only `scan` (a build failure too) fails. Timing flakes under full-suite load.
- Owned-name set: all fix tests (guide, rawctx, coreimports, providers, webhooks, v3 and the stale ones) pass in the full run (none in the 27).
- No probe files written. Worktree back on fix/bg-server-plugins at bbcdf9398, git status empty.
