# QF-M: Security stragglers

Worktree P/wt.noindex/qf-qf-m, branch fix/qa-qf-m, off origin/build f1961cda9. Reports: qa/sec-4.verified.md, qa/sec-7.verified.md (details in sec-4.md, sec-7.md). Paths below are under packages/server/src unless noted.

## Scope
Six low/medium findings that are still open on build. All six were re-checked against the current code; none is fixed. No product code was changed in this step.

## Findings

| id | status | where | fix plan |
|---|---|---|---|
| sec-4-02 | confirmed (missing backstop, no live caller) | plugins/scope.ts:20-21 (`SETTINGS_SAFETY`, `AGENT_SAFETY`) vs http.ts:40 (`AGENT_OWNER_FIELDS`) and http.ts:469 (device-refused top-level list, plus `loop.*`, `assistant.danger/decide`) | Export one list per surface from `@boathouse/protocol` (`SETTINGS_OWNER_FIELDS`, `AGENT_OWNER_FIELDS`); http.ts and scope.ts both import them, so they cannot drift again. Guard `agents.update/create` with `autonomy`, `autonomyOverride`, `skills`, `autoMode`, `plugins`, `codeRunsOn`, `codingEngine`, `codingModel` as well as the current keys; guard `settings.put` with the full top-level list and the `loop.*` and `assistant.danger/decide` sub-keys. `pluginCatalog` is written by plugins/packages/index.ts:63 from an owner route: keep it in the shared list but give the guard an explicit per-plugin allow (`packages` only). Note `settings.ts:261` (`unsafeName`) also reads `SETTINGS_SAFETY`; check that widening does not change what it flags (it only makes it stricter). |
| sec-4-06 | confirmed | plugins/devicepanel/backends.ts:33-41 (`backendFor` ssh `list()` calls `ensureHelpers`), sources.ts:103; `device_list` is `readOnly` (tools.ts:25) and takes `source` | Remove `ensureHelpers` from the tool path. Move it into the owner routes only (the source "test" route and the owner sources list/refresh in routes.ts), where the owner has just asked for that source. `backendFor` for tools never installs; `list()` on a source without helpers returns the sims it can see and a clear "helpers not installed, test the source in Settings" error from the idb-needing tools. |
| sec-4-07 | confirmed | plugins/devicepanel/routes.ts:50-53 (phone `input`; `frame` at :48 too) | `ctx.audit.log('device_phone_input', principal, { kind: b.t, udid })` on every phone input (never the typed text, only its length), and a per-device rate limit (30 inputs per 10 s, then 429). Frames are not audited (high volume), only rate limited lightly. Optional principal restriction left out: the "Let a paired phone use devices" switch is already the owner's grant. |
| sec-7-07 | confirmed | plugins/claude-code/projectactions.ts:38-44 (`runAutomatic`) | Pin by hash like worktreeLayout (`hashOf` in wtlayout.ts:21). Store `projectScriptHashes: string[]` on the repo, set to the sha256 of each automatic action's command when the owner turns "project scripts" on or presses "Approve changed commands" in Settings > Projects. `runAutomatic` runs only actions whose hash is pinned; on mismatch it skips the action and posts one session note ("The project's automatic command changed; approve it in Settings > Projects"). Manual runs of project actions are unchanged (they are an explicit click). Existing repos with `projectScripts` on and no pins: pin the current commands on first load after upgrade would defeat the point, so they get no pins and show the note until the owner approves once (decided: fail closed). |
| sec-7-08 | confirmed | plugins/claude-code/schedtools.ts:14-41 (`scheduleCall`, create and update paths) called from delegate.ts:227; the outside-agent variant asks (outsidetools.ts:159) | Make the create and update paths ask through `ctx.gate.ask` (as delegate.ts:144 does) with the name, schedule, destination and the full prompt, same wording as outsidetools; denial throws "The owner declined". `scheduleCall` becomes async and delegate.ts awaits it. list, delete and run-now stay card-free (they only touch tasks the session itself made). The `agentSchedules` switch copy stays as is: the card is the per-task consent, the switch only lists the tools. Decided here because the owner policy says standing rules need permission. |
| sec-7-09 | confirmed (plan card does not show `workspace` or `baseRef`: missions/card.ts:27 shows only the requested mode) | missions/plan.ts:60-61, missions/runner.ts:137-141, missions/card.ts | (1) The plan card text lists each step's workspace and baseRef ("Step X works in ~/proj, new worktree off main"). (2) `startStep` refuses a workspace that is not an existing directory under a configured project (`config(ctx).repos` paths) or the Bot's own home, failing the step with a note; `plan.ts` keeps the syntax check. The `git worktree add` post-checkout hook only runs in a folder the owner already uses. |

## Tests planned
All fail before the fix.
- sec-4-02: scopewire/contract test iterates the shared lists: a scoped plugin calling `settings.put` with each new key (`allowUnsignedPlugins`, `allowWebhooks`, `reviewerModel`, `loop`, `assistant.danger`, ...) and `agents.update`/`create` with `autonomy: 'high'` throws `PluginScopeError`; `packages` may write `pluginCatalog`; a test asserts http.ts and scope.ts use the same exported constants. Update `contract.test.ts` "every safety key is probed" for the longer list.
- sec-4-06: devicepanel test with a fake SSH runner: a tool `device_list {source}` on a source with no `helpersAt` runs no install command; the owner test route does.
- sec-4-07: route test: phone input writes an audit row (kind, udid, no text) and the 31st input in 10 s gets 429; owner input unchanged.
- sec-7-07: projectactions test: automatic run skipped (and a note posted) when the pin is missing or the command text changed; runs when pinned; manual run unaffected; the approve route stores hashes.
- sec-7-08: schedtools test with a fake gate: create and update ask with the prompt in the detail, run only on approval, declined creates nothing; list/delete unchanged.
- sec-7-09: card test: text includes workspace and baseRef; runner test: a workspace outside any configured project fails the step and runs no git command.

## Risks
- sec-4-02: a wider guard could break a built-in plugin that legitimately writes one of the new keys. A grep of the closure test (contract.test.ts (e)) finds those; any hit goes through `rawCtx(ctx)` like the existing ones, or is allow-listed per plugin.
- sec-7-07: owners with project scripts already on see the "approve" note once after upgrade. Needs a small Settings > Projects control and a protocol field.
- sec-7-08: the delegate tool call now waits on a card; a session that was relying on silent scheduling gets a card each time.
- sec-7-09: users with missions that use a workspace outside configured projects fail a step; the error says how to add the project.

## Owner calls
None. (UI copy for the Settings > Projects approve control follows the existing worktreeLayout approve control; say "Dev mode" in UI text.)

## Round 1

Built the plan above. Branch fix/qa-qf-m, off origin/build f1961cda9 (no new commits on build).

### What changed
- **sec-4-02.** New `packages/protocol/src/ownerFields.ts` (exported from the protocol index): `SETTINGS_OWNER_FIELDS`, `SETTINGS_OWNER_SUBFIELDS` (`loop.*`, `assistant.danger/decide`), `SETTINGS_PLUGIN_ALLOW` (`packages` may write `pluginCatalog`), `AGENT_OWNER_FIELDS`. `http.ts` (paired-device refusals) and `plugins/scope.ts` (`SETTINGS_SAFETY`, `AGENT_SAFETY`, guard with nested keys and per-plugin allow) both import them. Built-in plugins that write `plugins`/`skills` on a Bot (migrations and package install) now go through `rawCtx(ctx)`: files, memory, canvas, boathouse-browser, ownerprofile, selfimprove, python, agents, mcp/servers, packages/store. `routes.projectdefaults.ts` only changed `String(fallbackModel)` so the closure test's crude key regex no longer reads `codeFallbackModel` as the guarded `fallbackModel`. `settings.ts` `unsafeName` reads the same list, so it only got stricter.
- **sec-4-06.** `devicepanel/backends.ts`: `backendFor(ctx, id, install = false)`; tools never install. New `installHelpers(ctx, source)`, called by the owner routes (`be(c)` passes `install = true`; the source test route runs `installHelpers` before `testSsh`).
- **sec-4-07.** `devicepanel/routes.ts`: phone `input` writes a `device_phone_input` audit row (principal, kind, udid, text length only) and is limited to 30 per 10 s per principal and device (429); phone `frame` is limited to 200 per 10 s.
- **sec-7-07.** `projectScriptHashes` on `CodeRepo` (protocol). `runAutomatic` runs only actions whose command sha256 is pinned and posts one note otherwise. The config PUT keeps the server's pins (a client cannot set them) and pins the file's automatic commands when the owner turns project scripts on. New owner routes `GET /api/claude-code/repos/:id/scripts` and `POST .../scripts/approve` (in `wtlayout.ts`, audited as `code_scripts_approved`), and a Settings > Projects field "Automatic commands" with an "Approve changed commands" button (`ReposSettings.tsx`, `api.ts`). Existing repos with scripts on and no pins fail closed.
- **sec-7-08.** `schedtools.ts`: `scheduleCall` is async and takes the abort signal; create and update ask through `ctx.gate.ask` (name, schedule, destination, full prompt); a decline throws "The owner declined". `delegate.ts` passes the signal and awaits it.
- **sec-7-09.** `missions/card.ts` `workspaceLines` adds "X works in ~/proj, new worktree off main" to the plan and replan card. New `missions/workspace.ts` `workspaceProblem`: a worktree step needs an existing folder whose real path is inside a configured project (non-remote) or the Bot's own home; `runner.ts` `startStep` fails the step with that message before any git command.

### Tests
- `plugins/contract.test.ts` (d): every new settings key, every agent key on both `update` and `create`, the nested keys, `packages` writing only `pluginCatalog`; new test that `http.ts` and `scope.ts` use the shared lists and hold no copy; (e) skips `core/` (raw ctx) and allows the packages key.
- `devicepanel/security.test.ts`: tool path runs no helper probe or install, owner path does (sec-4-06); phone audit row without text, 429 on the 31st input, owner input unlimited (sec-4-07).
- `claude-code/projectscripts.test.ts`: unpinned skipped with one note, pinned runs, changed text skipped, approve route owner-only (sec-7-07).
- `claude-code/schedtools.test.ts`: create and update ask with the prompt, decline creates or changes nothing, list, delete and run-now ask nothing (sec-7-08).
- `missions/workspace.test.ts` and a test in `missions/missions.test.ts`: card text, folder rules (symlink out, missing, inside, Bot home), a step outside every project fails and makes no worktree (sec-7-09).
- Proof each fails without the fix: see "Proof" below.

### Left out and decisions
- The "helpers not installed, test the source in Settings" error text for idb tools on a source without helpers: not added. The existing idb error already says the tool is missing, and the owner path installs. Low value, so left.
- The Settings > Projects approve control is shown only while project scripts are on and the file has automatic actions.
- Existing contract test (e) first test (kernel-only reads for routines, mac, mcp) was already red on origin/build (also listed in P94, P123); not touched.
- Also fixed a bug found on the way: devicepanel used the `device_sources` store without declaring the collection (remote sources threw "undeclared collection"); `collections: ['device_sources']` added to the manifest.
- routeclass.test.ts: classified the new `POST /api/claude-code/repos/:id/scripts/approve` as owner.

### Proof that each test fails without the fix
Committed first (8c36ea796), then `git checkout f1961cda9 -- <fixed source files>` (scope.ts, http.ts, devicepanel backends.ts and routes.ts, projectactions.ts, schedtools.ts, missions/runner.ts) and ran the new tests: failing were sec-7-07 (2 of 3; the approve-route test needs no old code to behave), sec-7-08 (3 of 3), contract (d) both tests, sec-4-06, sec-4-07 and sec-7-09 in missions.test.ts. 11 failed, 44 passed (the (e) closure test of kernel-only reads was red before as well). Then `git checkout HEAD --` the same files; `git status` clean. workspace.test.ts imports a new file, so it has no parent form.

### Verification
- Typecheck (clean): protocol `tsc --noEmit`, server `tsc --noEmit`, desktop `tsc --noEmit -p tsconfig.web.json`.
- Full server unit suite (`pnpm test` in packages/server, under heavy machine load): 6397 pass, 73 fail. Many are whole-file 120 s timeouts or "fetch failed" from the loaded sandbox. The files that touch this package were re-run alone with a 300 s timeout: the 10 failing tests there (approval table golden, canvas and files migration, host_shell Mac "never", MCP pinning, ownergate plugin fields, Bot disable of built-ins, message_bot queue, old-record phase map, route classification of other routes) fail identically with this package's source files restored to f1961cda9, so they are on origin/build, not from this change. Other pre-existing reds seen: contract (e) kernel-only reads, coreimports, rawctx (automove.ts, startengines.ts), routeclass (sourcecontrol, workflows and manual-order routes unclassified).
- Not run: desktop e2e (one small settings field, no layout change).
- Phone frame limit is 200 per 10 s (not "light" by a measured rate): pick high enough for the panel's polling.

## Round 2

Review 1 had one blocking item: show that the red full server suite is not from this branch. No source change was needed.

### Method
Both runs: `pnpm test` in packages/server (the package's own script, 120 s per-test timeout), through heavy.sh, the same machine, back to back.
1. HEAD (01df1d970): 6579 tests, 6485 pass, 54 fail (55 `not ok` lines).
2. Parent: after committing, `git checkout f1961cda9 -- <the 30 modified files of the branch>` (sources and tests, so the tests are the parent's too), same command: 6378 tests, 6224 pass, 102 fail, 12 cancelled (the parent run was under heavier machine load, so it has more timeouts). Then `git checkout HEAD --` the same files; `git status` clean.
3. Diffed the failing names (`not ok` lines, sorted).

### Result
- 51 of the 55 failing names at HEAD also fail at the parent. They are the pre-existing reds the review listed: approval table golden, prompt budget (both providers), core-imports ratchet, no-raw-WeakMap ratchet, snapshot golden, routeclass (unclassified sourcecontrol, workflows, manual-order routes), contract (e) import closure, canvas and files migrations, `plugins: built-ins...`, and the others.
- `ownergate: device settings writes: plugin fields are owner-only unless the schema says device:true` fails at the parent too, so the 400 versus 403 on a claude-code plugin key is not from the new owner list in http.ts.
- 4 names failed at HEAD only: three `audit: ... owed wake ...` tests (delegate.test.ts) and `plain Enter mid-turn: no model cut ...` (midturn.test.ts). Re-run alone at HEAD (`tsx --test --test-timeout=120000`, both files): 52 tests, 52 pass. They are load flakes.
- Net: this branch adds no failing test in the full server suite.

### Left out
- The minor items of review 1 (contract (e) gate line, trigger not pinned, `setHalted`, 403 on `capabilities`, phone limit for the owner, `hits` map) are unchanged: each is harmless or outside this package, and none is blocking.

### Decisions
None new.

## Round 3 (merge round)

Review: qa/reviews/QF-M-merge.md. Merged origin/build 05f2bb194 into f2eca387d (merge commit 408c85c33). Details by hunk: handoff/QF-M.md.

### What changed
- Conflicts (http.ts, scope.ts, devicepanel backends/index/routes, contract.test.ts) all resolved to build's side, because build (QF-E2, QF-F1, INT-1) already fixes the same ground.
- sec-4-02: one owner-fields module left, build's `protocol/src/ownerKeys.ts`. Removed `ownerFields.ts`, its index export, QF-M's rawCtx edits in built-in plugins (agents, boathouse-browser, canvas, files, memory, mcp, ownerprofile, python, selfimprove, packages/store.ts, routes.projectdefaults.ts) and QF-M's contract.test.ts additions. Build's TRUST/CONFIG split is unchanged: plugins may still migrate plugins/codeRunsOn/codingEngine/codingModel. Nothing to port: `capabilities` is in scope.ts SETTINGS_SAFETY and stripped by the HTTP settings route; nested loop.* and assistant.danger/decide are refused by both layers (scopeowner.test.ts lines 26-27); agents.create is guarded (scopeowner.test.ts ~70); the packages plugin writes pluginCatalog through rawCtx, so no per-plugin allow.
- sec-4-06: build's `backendFor(..., mayInstall)` and installs.test.ts cover it; QF-M's `installHelpers` and `devicepanel/security.test.ts` removed.
- sec-4-07: build's audit row and 120 per minute limit and installs.test.ts cover it; QF-M's version removed (the 200 per 10 s frame limit is dropped with it, left out as low value).
- sec-7-07, sec-7-08, sec-7-09 unchanged.

### Verification (head after the merge commit; logs in /private/tmp, listed in the handoff note)
- `tsc --noEmit` protocol and server: clean.
- projectscripts, schedtools, workspace, missions, scopeowner, routeclass, contract, installs tests: 80 tests, 79 pass; the 1 fail is contract (e) import closure. It fails on build 05f2bb194 too (scratch copy of build, 601 hit lines against 614 here). The extra 13 lines are one site, `ctx.gate.ask` at claude-code/schedtools.ts:39 (sec-7-08), counted once in each of 13 plugin closures; delegate.ts:144 is the same pattern on build. Left, since (e) is a build-wide red.
- Failure proofs on the committed merge: with `schedtools.ts` and `delegate.ts` at origin/build, sec-7-08 fails 3 of 3. With `devicepanel/routes.ts` at the pre-fix merge-base 2548415c6, build's installs.test.ts (sec-4-07) fails (it no longer loads, the limit constant is missing; 4 fail). Files restored, status clean. sec-7-07 and sec-7-09 proofs from Round 1 still stand (source unchanged by the merge).
- `pnpm test:scoped --no-e2e`: 102 tests, 100 pass; 2 reds under heavy load were `delegate.test.ts` "owed wake" (load flake, known from Round 2) and a 120 s file timeout in `missions.test.ts`. Re-run alone with 300 s: delegate.test.ts and missions.test.ts, 72 tests, 72 pass.
- Desktop typecheck not re-run: the desktop files are unchanged by the merge and the protocol type they use compiles.

### Left out
Nothing new beyond the frame limit above.

## Round 4 (review QF-M-3, one blocking item)
- sec-7-07 pin-on-enable hunk (routes.sessions.ts ~123) had no test. Added to packages/server/src/plugins/claude-code/projectscripts.test.ts: "PUT config drops forged pins, pins the file on enable, and keeps the old pins while on". It goes through sessionRoutes PUT /api/claude-code/config as owner: forged pins with the switch off are dropped; enabling pins the file's automatic commands (forged pin ignored); a later PUT while on, after the file changed, keeps the old pins. No source change.
- Proof: committed 29d63608a, then `git checkout origin/build -- routes.sessions.ts`: projectscripts.test.ts 3 pass, 1 fail (the new test) (/private/tmp/qfm4-proof.log). Restored from HEAD, status clean.
- Verified: projectscripts.test.ts 4/4 (qfm4-t.log); server tsc clean (qfm4-tsc.log); pnpm test:scoped --no-e2e 108/108 (qfm4-scoped.log).
- Minor review items not changed: queueSetupActions stage text, contract (e) red list noise, pins kept when switch is off (harmless), no UI screenshot.

## Round 5 (review QF-M-4, one blocking item: no UI screenshots)
- Added packages/desktop/e2e/pr/fix-qa-qf-m.spec.ts: temp git repo with .tabs/project.json, project scripts turned on through PUT config (pinned), then the file's command changed (unapproved), then the Approve button clicked. It asserts the texts and that no code/hint/button of the field overflows the window or its pane, and screenshots each state.
- Run: playwright --project small-dark (900x600) and large-dark (1600x1000): both pass. Screenshots in audit-1219/prs/screens/QF-M/ (approved, unapproved, approved-after; small and large): no clipping; long commands wrap.
- The field is under Settings > Connections > Claude Code. The spec stubs /api/pulls/config (500 in the sandbox, a different card) so the console-error fixture stays meaningful.
- No source change. test:scoped --no-e2e 108/108 (/private/tmp/qfm6/scoped.log).
- Left: queueSetupActions stage text, contract (e) red, pins kept when switch off (minor, unchanged).

## Round 6 (review QF-M-5: stale base, 760x480, e2e not run)
- Merged origin/build (merge commit fd26d387a, clean). No renderer styles.css/ui.tsx change, so ui:ref not needed (uiReference test passes in scoped).
- Spec fix-qa-qf-m.spec.ts: body moved into run(); added a second test that resizes to 760x480 (setMainSize, asserts innerWidth/Height) and screenshots min-dark; dead `sc` code removed.
- Run on merged head: playwright small-dark + large-dark, 4/4 pass (/private/tmp/qfm8/pw.log). Screenshots in audit-1219/prs/screens/QF-M/ (9 files); unapproved-min-dark viewed: command wraps, hint and button visible, no clipping.
- tsc protocol/server/desktop(web) clean; test:scoped --no-e2e 108/108 (/private/tmp/qfm8/scoped.log).
- No source change. Minor items unchanged (stage text, contract (e), pins kept when off).

## Round 7 (main-session note QF-M-main7)
- Item 1 (contract (e)): ran packages/server/src/plugins/contract.test.ts on head 33184ede5 (log /Users/natejly/Desktop/personal-agent/wt.noindex/qa-tmp/qfm9/contract.log): 13/13 pass, all three (e) tests ok. Head is up to date with origin/build 64e5c75a4 and contract.test.ts is unchanged vs build. (e) judges each file by its owning plugin's capabilities; schedtools.ts is in claude-code (gate capability), only claude-code/delegate.ts calls scheduleCall, so the gate call is not flagged. No code change, no RAW_CTX_SITES/GATE_PLUGINS change. sec-7-08 untouched.
- Item 2: projectactions.ts adds setupPlan(repo) -> {run, waiting} (same pin test as runAutomatic); runner.ts uses it; wtsetup.ts queueSetupActions(names, setup, waiting=[]) says "X: runs right after the agent starts..." for pinned and "Y: waiting for your approval in Settings > Projects" for unpinned (stage shown even when only waiting). Removed the now-unused readProjectFile import in runner.ts.
- Test: projectscripts.test.ts "setup stage names the pinned command as running and the unpinned one as waiting". Fails on parent 33184ede5 sources (setupPlan missing: file fails to load, pass 0 fail 1, proof.log).
