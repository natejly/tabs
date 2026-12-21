# QF-M review 3 (fix/qa-qf-m, 408c85c33)
Verdict: changes.

## Closed items
- Base: `git fetch origin`; HEAD is 0 behind origin/build 05f2bb194; `git merge-tree --write-tree --name-only origin/build HEAD` prints a tree id only, no conflicts.
- One owner-fields module: `git ls-files | grep ownerFields` is empty; the three-dot diff against build touches nothing in protocol except index.ts (CodeRepo.projectScriptHashes, CodeScriptsView). Build's ownerKeys.ts split is untouched. http.ts, scope.ts, devicepanel and contract.test.ts are not in the three-dot diff (they match build).
- sec-4-02/06/07: covered by build (scopeowner.test.ts, installs.test.ts). Branch adds nothing there; scopeowner passes.
- sec-7-07 core: unpinned automatic command skipped with a note; pinned runs; changed text skipped; approve route owner-only (device 403). Source read matches the tests.
- sec-7-07 PUT config pinning (probe, deleted): forged `projectScriptHashes` while the switch is off is dropped; turning the switch on pins the file's automatic actions; forged pins while on are ignored (old pins kept); re-enable re-pins. Works.
- sec-7-08: scheduleCall create and update ask via gate (strict, force, with the full prompt); a declined ask throws and changes nothing; list, delete and run-now do not ask. The delegate.ts caller passes `signal`.
- sec-7-09: workspaceProblem requires an existing directory inside a local project or the Bot's home (realpath, so symlinks and `..` are refused); the plan card lists workspace and baseRef.
- Failure proofs (I ran them): with projectactions.ts, schedtools.ts, delegate.ts, missions/runner.ts and missions/card.ts at origin/build, projectscripts (2), schedtools (3) and the missions sec-7-09 test fail (6 fail of 41); workspace.test.ts has no parent form (new module). Restored from 408c85c33; `git status` clean.
- Typechecks, run by me: protocol, server and desktop (tsconfig.web.json) all clean on the restored head (an earlier server run was caught mid-checkout and is not counted).
- `pnpm test:scoped --no-e2e`: 107 tests, 107 pass (/private/tmp/qfm3-scoped.log).
- contract + scopeowner + routeclass: 36 tests, 35 pass. The one red is contract (e) import closure. Its failure list names delegate.ts:144 and :383 as well as the new schedtools.ts:39, so the test is red from build's own sites too. I did not re-run it on a scratch copy of build myself.

## Blocking
1. **sec-7-07: the pin-on-enable hunk in routes.sessions.ts (about line 123) has no test.** projectscripts.test.ts sets the pins directly with `saveConfig` and never goes through `PUT /api/claude-code/config`. That hunk is the gate that stops a client or a saved config from forging `projectScriptHashes`. If the three added lines are deleted, every added test still passes.
   - Repro: delete the `if (r.projectScripts && !was?.projectScripts) ... else delete` lines; the branch's tests still pass. My probe (a Hono app with `sessionRoutes` and an owner principal, PUT with forged hashes) was what showed the behaviour holds today.
   - Fix direction: add a test in projectscripts.test.ts that PUTs the config. It must assert that forged hashes are dropped, that enabling the switch pins the file's current commands, and that a PUT while on keeps the old pins. Prove it fails against the parent's routes.sessions.ts.

## Minor
- queueSetupActions (runner.ts:1776) still announces "runs right after the agent starts" for every runOnWorktreeCreate action. An unpinned one is now skipped, so the New tab stage text overstates what will run.
- The contract (e) red list gains 13 `schedtools.ts:39` lines (one per plugin closure). That is harmless next to build's existing reds, but the ratchet gets noisier. Routing the gate through the gate capability would remove them.
- Pins are not cleared when the switch is turned off. Enabling again re-pins, so this is harmless.
- The PR body at prs/QF-M.md was not checked for a "Merge round 3" line; the spec file has it.
- No screenshots: the one UI change is the new Settings > Projects "Automatic commands" field. Its layout, narrow-window behaviour and the unapproved state were not seen in a window. The fixer states no UI check was done. Not verified: how ScriptsField looks in the smallest window and next to the Layout field.

## Commands
- All through heavy.sh with node 22.23.5. Logs: /private/tmp/qfm3-tsc-p.log, qfm3-tsc-s2.log, qfm3-tsc-d2.log, qfm3-scoped.log, qfm3-proof.log, qfm3-ct.log, qfm3-probe1.log.
- Probe file zzprobe3.test.ts was removed; the worktree is clean at 408c85c33.
