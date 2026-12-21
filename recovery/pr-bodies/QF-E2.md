QF-E2: plugin scope guard, off plugins, scrub and alwaysOn fixes

## Summary
- **Finding 01 and V1 (scope guard):** one shared list of owner-only keys (`protocol/ownerKeys.ts`) now feeds both `http.ts` and `plugins/scope.ts`, so the two cannot drift. Nested `loop.*` and `assistant.danger/decide` are checked. The guard also covers `setHalted`, `setMode`, `grantTool` and `agents.create`, and refuses assigning `lockedOn` or `onChange`. The patch is snapshotted once, so a getter cannot show a clean key to the check and a safety key to the write. Built-in kernel writers use `rawCtx`.
- **Finding 02:** a plugin that is switched off no longer runs jobs, and its MCP sessions (or sessions from an off source package) are closed on every transport.
- **Finding 04:** `scrubToolResult` fails closed. A throw or a non-string result replaces the whole tool result with `SCRUB_FAILED`. Used by `loop.ts` and `claude-code/browsermcp.ts`.
- **Findings 05, 06, 07:** a provider on an off plugin says the plugin is turned off in Settings, not "not installed". The "Off for new Bots" badge now matches `defaultIds()` for packages. Always-on plugins cannot be switched off (the route answers 400), and a stale `disabledPlugins` entry no longer shows an always-on plugin as off in the Apps list or its counts.
- **Findings 08, 09, 10, 11, 12:** the desktop plugin host records the plugin first and wraps each hook and stop in try/catch, so one throwing hook no longer leaks stops. `FALLBACK_MODULES` lists every plugin module. False claims in `docs/PLUGINS.md` and `ARCHITECTURE.md` are corrected, and the dead `addFactory` is removed.
- **Extras (sec-4-06, sec-4-07):** the device-panel SSH helper installs only from owner routes, so a read-only `device_list` no longer runs brew or pipx on a remote Mac. Phone input is audited (kind and length only, never the text) and rate limited to 120 a minute per device. Finding 03 needed no change (already fixed on `build`).

## Tests
- New or changed server tests: `plugins/scopeowner.test.ts`, `loop.scrubfail.test.ts`, `plugins/jobs.test.ts`, `plugins/mcp/off.test.ts`, `slots.test.ts`, `plugins/alwayson.test.ts`, `plugins/corefold.test.ts`, `plugins/contract.test.ts`, `v3.test.ts`, `plugins/devicepanel/installs.test.ts`. New or changed desktop tests: `test/pluginHost.test.ts`, `test/pluginModules.test.ts`, `test/pluginRegistryFallback.test.ts`.
- Fail-without-fix (review 1, at f80729d6e): server, 10 test files with changed sources from `origin/build` gave 76 pass and 20 fail, and every new test failed. Desktop, `pluginHost.ts` and `plugins/registry.ts` from `origin/build`: the "hook that throws" test and the descriptor-order test failed.
- Review 2 (merged head 2f09cf38d): `pnpm -r typecheck` (protocol, server, daemon, desktop) rc=0. Targeted run of 18 files (QF-E1, QF-G and QF-E2 server tests): 194 tests, 188 pass, 6 fail. Five are the `build` baseline (contract import closure, slots x3, v3 "built-ins are plugins"). The sixth, v3 "L9 follow-up with worker", is a load timeout that passes alone (3 of 3).
- `pnpm test:scoped --no-e2e`: 246 tests, 239 pass, 7 fail, exactly the `build` baseline (the five above plus two "SDK gets only the boathouse server" wiring tests).
- Full server suite (`http.ts` is core): 6504 tests, 6351 pass, 102 fail, 40 skipped, at memory pressure level 2. The 16 files holding failures not on the baseline list re-ran as 238 tests, 223 pass, 15 fail, all on the `build` list except delegate "rule 6", which passes alone (15 of 15). Nothing new fails.
- A reviewer HTTP probe confirmed a paired device PUT to `/api/settings` gets 403 for each owner key whose value differs from the stored one.

## Review
- `audit-1219/qa/reviews/QF-E2-1.md`: round 1, verdict pass at f80729d6e51513d455673520782e0b42943db3f0, with a per-item probe and fail-without-fix proof for items 01 to 12 and V1.
- `audit-1219/qa/reviews/QF-E2-merge.md`: the main session's brief for merging `build` (it conflicted in `http.ts` with QF-E1 and QF-G).
- `audit-1219/qa/reviews/QF-E2-2.md`: round 2, verdict pass, no blocking items, covering the merge commit 2f09cf38d0d0b2d9a7509929ac79639a984308bf. It read the `http.ts` merge as new code: exactly three hunks (the `OWNER_*` import, `AGENT_OWNER_FIELDS = OWNER_AGENT_FIELDS`, and the settings guard), with no QF-E1 or QF-G line changed. The `ownerKeys.ts` lists equal the removed inline lists key for key.
- The branch head is 2f09cf38d, which equals the head the passing review covered. The branch is 0 behind `origin/build` (68a506a21) and merges clean.

## Notes
- **Owner-visible change:** always-on plugins (steerplan, ambition, missions, ctxtree, handoff, recovery, workflows, insight, crew, botthreads and others) can no longer be switched off from Apps; the route answers 400. The spec says no UI change was needed, and the review asked to confirm the Apps UI hides or disables the toggle. No screenshots, since no UI changed.
- Minor, left open: `Object.defineProperty(scoped.settings, 'lockedOn', ...)` and `Object.getPrototypeOf(...).put.call(...)` are not trapped by the scope guard. It is an accident guard for in-process plugins, so this is not a regression; a `defineProperty` trap would close the first.
- Known failures that are not from this package: the 1220 baseline list, two browsermcp wiring tests (the tool list on `build` already has `continue_on_machine`), four Cursor tests ("Cursor is not installed" on the review machine), and desktop `webGuard` plus CSS font token and shortcut checks.
- INT-1 is stacked on this branch's earlier commits, so merge this PR first.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
