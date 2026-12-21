# QF-M review 1 (fix/qa-qf-m, 01df1d970b367257d967614d17b33cb808a2d4fa)
Verdict: changes.

The six fixes hold under my probes and each added test fails without its fix. The verdict is "changes" for one reason only: the full server suite is red (63 failures) and I could not show, in a run of my own, that those failures also exist on the parent. See blocking item 1.

## Base
- Branch is 2 commits (8c36ea796, 01df1d970) on origin/build f1961cda9. At review time origin/build had moved to a newer head. `git merge-tree --write-tree --name-only origin/build HEAD` printed a tree id and no conflict lines, so the merge is clean.

## Closed items
- sec-4-02: `SETTINGS_OWNER_FIELDS`, `SETTINGS_OWNER_SUBFIELDS`, `SETTINGS_PLUGIN_ALLOW` and `AGENT_OWNER_FIELDS` live in `@boathouse/protocol` (ownerFields.ts) and are imported by both http.ts and scope.ts. In a probe run, a scoped plugin's `settings.put` threw `PluginScopeError` for `loop.profile`, `loop.maxRounds`, `assistant.decide` and an inherited `autonomy` key. `pluginCatalog` was refused for plugin id `packages2`. `agents.create({plugins})` threw. The contract (d) tests pass at HEAD and fail at the parent (two of them).
- sec-4-06: `backendFor(ctx, id, install = false)` never installs. Only the owner routes (`be()` with `true`, and the source test route via `installHelpers`) do. The security.test.ts sec-4-06 test passes at HEAD and fails at the parent. I found no other `backendFor` caller outside devicepanel.
- sec-4-07: the phone input route audits `device_phone_input` with kind, udid and text length (no text), and returns 429 on the 31st input in 10 s. Frames are limited to 200 per 10 s. The test passes at HEAD and fails at the parent.
- sec-7-07: `runAutomatic` skips an action whose command hash is not pinned and posts one note. A pinned command runs. A changed command is skipped. The approve route is owner-only (403 for a device). The config PUT keeps the server's pins. `/api/claude-code/config` is already refused to paired devices (peers.test.ts). Two of the three tests fail at the parent. The third, the approve route, is new code, so it has no parent form.
- sec-7-08: `scheduleCall` is async. Create and update call `ctx.gate.ask` with the same options as delegate.ts:144 and delegate.ts:383. Decline throws "The owner declined" and creates or changes nothing. List, delete and run-now ask nothing. The claude-code manifest declares `gate`. schedtools.test.ts has three tests; all fail at the parent.
- sec-7-09: the plan card lists "X works in ~/proj, new worktree off main". `workspaceProblem` refuses a missing folder, a symlink out of the project, a `..` escape and a path outside every project and the Bot's home. The step fails before any git command. missions.test.ts and workspace.test.ts pass at HEAD. The missions.test.ts test fails at the parent. workspace.test.ts imports a new file, so it has no parent form.
- Typechecks, run by me and finished: protocol `tsc --noEmit` exit 0, server `tsc --noEmit` exit 0, desktop `tsc --noEmit -p tsconfig.web.json` exit 0.

## Blocking
1. **Not verified: the full server suite is red and I could not show those failures also exist on the parent.**
   - `pnpm -C packages/server test` at HEAD: 6533 tests, 6425 pass, 63 fail. Re-running the 49 test files that held those failures: 748 tests, 92 fail. The extra failures there are mostly `fetch failed` from sandboxed loopback or load, for example ownergate.test.ts "fetch failed", and the same tests passed in the full run.
   - The failures that look unrelated to this package (they read like build-branch drift): approval table golden, canvas/files migrations, `plugins: built-ins...`, prompt budget (18057 over 16965), the core-imports ratchet, the `no raw WeakMap` ratchet (automove.ts, startengines.ts), snapshot golden, routeclass (sourcecontrol, workflows and manual-order routes unclassified, none of them routes from this package), and contract (e) kernel-only reads.
   - I tried to run those files with this package's source files checked out from f1961cda9 to prove they fail there too. The tool-guard refused the `git checkout` ("owner's working copy"). I did not work around it. The tree is clean.
   - Repro: run `pnpm -C packages/server test` on origin/build f1961cda9 and diff the failing test names against this branch.
   - Fix direction: the main session runs the parent-versus-HEAD comparison, or the fixer attaches a failing-name diff. Two items deserve a look, because the fixer's note on `ownergate plugin fields` is the only one touching a changed file (http.ts). The failing case is `{plugins:{'claude-code':{maxSessions:3}}}` returning 400 instead of 403, which reads as a plugin-schema difference rather than the new owner list.

## Minor
- contract (e) was already red before this branch, and this branch adds one more line to it: `routines: claude-code/schedtools.ts:39 reads ctx.gate without the gate capability`. It is the same kind of entry as the existing delegate.ts:144 and :383. It is harmless at runtime, because the claude-code manifest declares `gate`, but it grows a red ratchet.
- The sec-7-07 pin covers only the command text, not the trigger. A command pinned for `runOnWorktreeCreate` also runs on `runOnSettle` if the file is edited to add that flag (probe: it ran). The command text is the same as the approved text, so this is low risk.
- Pre-existing and outside this package: a scoped plugin can still call `ctx.settings.setHalted(...)`, which changes the `halted` key that `settings.put` guards (probe: `halted` changed). The backstop does not cover `setHalted`.
- A paired device that PUTs a changed `capabilities` to `/api/settings` now gets a 403, where before the key was silently dropped. The PR body does not mention it. It is unlikely to matter.
- The phone input rate limit also applies to an owner principal that uses the phone route. The owner's own panel uses the tool route, which is unlimited.
- `workspaceProblem` throws `Bad Bot id` for a malformed assignee id. `startStep` catches it and fails the step, so it is harmless.
- The `hits` map in the devicepanel routes grows with each device and udid key and is never pruned. It is bounded in practice.

## Commands and results
- `git fetch origin`, `git merge-tree --write-tree --name-only origin/build HEAD`: clean.
- Typechecks (heavy.sh): protocol 0, server 0, desktop web 0.
- Probe test (written, run, deleted; tree clean): scope nested keys pass. `setHalted` bypass confirmed. The pin runs on another trigger. The workspace probe edge cases (prefix sibling, remote repo, file, empty) were refused or accepted as expected.
- New and touched tests at HEAD (contract, security, projectscripts, schedtools, workspace, missions, routeclass): 76 tests, 74 pass. The 2 failures are contract (e) and routeclass (not this package's routes).
- Same tests with the changed source files at f1961cda9 (contract, security, projectscripts, schedtools, missions): 55 tests, 11 fail, matching the fixer's list. Restored, `git status` clean.
- Full server suite at HEAD: 6533 tests, 63 fail (see blocking item 1).
