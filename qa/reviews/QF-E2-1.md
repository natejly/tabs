# QF-E2 review 1 (fix/qa-qf-e2, f80729d6e51513d455673520782e0b42943db3f0)
Verdict: pass.

Base: the branch is 0 commits behind origin/build (after git fetch), and `git merge-tree --write-tree --name-only origin/build HEAD` is clean. No earlier reviews exist for this package.

## Closed items (probe or evidence)
- 01 owner key lists: `protocol/ownerKeys.ts` is the only list. http.ts and plugins/scope.ts both derive from it. The new test iterates every key and fails without the fix.
- V1 setHalted, setMode, grantTool, agents.create, lockedOn/onChange assignment: my own probe P5 (setMode, grantTool, update with skills, update with autonomy, create with allowTools) throws PluginScopeError in each case. Ordinary writes still pass.
- V1 patch snapshot (probe P4): a getter-backed `loop` that changes between reads could not smuggle `loop.profile`, and a Proxy with a hidden ownKeys was refused. A patch with an own `__proto__` key was refused by the settings schema and did not set halted (P2). Array, null, string and number patches were rejected (P3).
- 02 jobs and MCP sessions: jobs.ts skips an off plugin, and `sweepSessions` closes sessions of an off app or off package on every transport. The new tests (jobs.test, mcp/off.test) fail without the fix.
- 03: already on build, nothing to do. Agreed.
- 04 scrub fails closed (probe P6): a throw, a non-string result, a Promise and undefined all give SCRUB_FAILED. A normal replace works. An empty string passes through, which is correct.
- 05 off provider message, 06 defaultOn, 07 alwaysOn (route 400, lockedOn, offTest): their tests fail without the fix. The stale-entry Apps-count test fails without the fix, so the spec's step 2 holds.
- 08 desktop pluginHost: the "hook that throws" test fails when pluginHost.ts is reverted.
- 09 and 10 docs: I read the diff and found no false claim. 11: addFactory is removed and nothing else uses it (typecheck passes).
- 12 FALLBACK_MODULES: the registration order test fails when registry.ts is reverted.
- Extras sec-4-06 (SSH install only from owner routes) and sec-4-07 (phone input audit and rate limit): the diff matches the spec. The principal does carry `deviceId`, so the rate limit is per device. `devicepanel/installs.test.ts` fails to load without the fix. The manifest `collections` addition is harmless.
- Existing built-in callers that write guarded keys: I grepped the plugin code and found every settings.put / agents.update call that touches a guarded key goes through rawCtx. The extended lists do not break any plugin.

## Blocking items
None.

## Minor items
- `Object.defineProperty(scoped.settings, 'lockedOn', ...)` is not trapped (probe P1: it did not throw and the target was replaced). `Object.getPrototypeOf(...).put.call(...)` is a similar bypass. The scope guard is an accident guard for in-process plugins, so this is not a regression. Consider adding a `defineProperty` trap that mirrors the `set` trap.
- Behaviour the owner will notice: always-on plugins (steerplan, ambition, missions, ctxtree, handoff, recovery, workflows, insight, crew, botthreads and others) can no longer be switched off from Apps (400 from the route). Check that the PR body says so and that the Apps UI hides or disables the toggle.
- An extra `CLAUDE.md`-style rule is untouched. No scope creep found. `rawCtx` in packages/index.ts is imported at the bottom of the import list, which is purely cosmetic.

## Commands and results
- Typecheck, run myself through heavy.sh: protocol rc=0, server rc=0, desktop rc=0.
- Server full suite (`pnpm --filter @boathouse/server test`): 6415 tests, 6268 pass, 89 fail. This is more than the spec's 14 because the machine was saturated (load average 36 to 70, many timeouts). I compared names against qa/baseline-1220/units-server.log and re-ran the non-baseline failures in groups:
  - Group 1, 14 files covering mcp, ownergate, acp, botcomputer, capture, remoteengine, providers, optmem, and this package's own tests: 237 pass, 6 fail. Of the 6, "device settings writes" and "creation paths" are in the baseline. The four Cursor tests fail with "Cursor is not installed", which is this machine's environment.
  - Group 2, 10 files covering browsermcp, parity, delegate, crew room, missions, proactive, skipnocards, bridge.reconcile, cloud, signin: 354 pass, 3 fail. A daemon-restart test is a timing failure. The two browsermcp "wiring" tests fail because the tool list on build already has `continue_on_machine`, which the test does not expect. The branch's only change to browsermcp.ts is the scrub call, so this is not caused by it.
  - Everything else that failed in the full run was a load timeout and passed on re-run, or is in the baseline list.
- Desktop full suite: 2715 tests, 2685 pass, 30 fail. 24 are in the baseline list. The other six are: 5000-line doc speed (a timing test under load), G-05 and G-09 (CSS font tokens), two chord and shortcut checks, and the locale key check. None of them touch files in this diff (no CSS, locale or chord files changed). They belong to BH-3 or already fail on build.
- Failure proof, with the changed server source files checked out from origin/build (scrubhooks.ts and the protocol key files left in place): 10 test files, 76 pass and 20 fail. The failures include every new test (scopeowner x4, scrubfail, jobs, mcp/off, slots, alwayson x2, corefold, contract, v3, installs). Then the desktop proof, with pluginHost.ts and plugins/registry.ts checked out from origin/build: the "hook that throws" test and the descriptor-order test fail. The tree was restored after both runs and `git status` is clean.
- Probe file zzprobe.test.ts (6 probes, all pass) was deleted. The worktree is clean at f80729d6e.
