## QF-E2: plugins core (scope guard, off plugins, scrub, alwaysOn, docs)

Branch fix/qa-qf-e2, worktree wt.noindex/qf-qf-e2. Findings: tabs2/plugins-core.audit.md items 01-12, re-checked in qa/r2-plugins-core.reverified.md (including V1).

### Round 1

Starting point: the WIP snapshot d20337f89 (38 files) on top of build f1961cda9; origin/build had nothing newer, so no merge was needed.

#### Finding to change map
| Finding | What changed | Files |
|---|---|---|
| 01 scope guard lists shorter than the HTTP owner lists | New `protocol/ownerKeys.ts` (`OWNER_SETTINGS_KEYS`, `OWNER_LOOP_KEYS`, `OWNER_ASSISTANT_KEYS`, `OWNER_AGENT_FIELDS`, `OWNER_AGENT_TRUST_FIELDS`). `http.ts` and `plugins/scope.ts` both derive from it, so they cannot drift. Nested `loop.*` and `assistant.danger/decide` are checked. | protocol/src/ownerKeys.ts, index.ts, server/src/http.ts, plugins/scope.ts, scopeowner.test.ts |
| V1 setHalted / setMode / grantTool unguarded | Guard covers `setHalted`, `setMode`, `grantTool`, `agents.create`; assigning `lockedOn`/`onChange` on settings is refused; the patch is snapshotted once so a getter cannot show a clean key to the check and a safety key to the write. Kernel writers inside built-ins use `rawCtx` (agents/index.ts, core/guide.ts, core/skillroutes.ts, packages/index.ts, packages/store.ts). | plugins/scope.ts, those files |
| 02 off plugin still runs jobs / MCP sessions | `jobs.ts` tick skips when `isOff(p.id)`. `mcp/index.ts` `sweepSessions` closes a session whose app, or whose source package, is off, for every transport. | plugins/jobs.ts, plugins/mcp/index.ts, jobs.test.ts, mcp/off.test.ts |
| 03 package hooks skip Ask policy | Already fixed on build (`packages/hooks.ts` checks `ctx.plugins.policy(...) !== 'allow'`). Nothing to do. | - |
| 04 scrubToolResult fails open | New `plugins/scrubhooks.ts` `scrubByPlugins` fails closed (a throw or a non-string result replaces the whole result with `SCRUB_FAILED`); used by `loop.ts` and `claude-code/browsermcp.ts`. | plugins/scrubhooks.ts, loop.ts, claude-code/browsermcp.ts, loop.scrubfail.test.ts |
| 05 provider on an off plugin says "not installed" | `slots.ts` resolve says the plugin is turned off in Settings. | slots.ts, slots.test.ts |
| 06 "Off for new Bots" badge false for packages | `defaultOn` now equals what `defaultIds()` does (installable includes packages). | plugins/registry.ts, corefold.test.ts, contract.test.ts |
| 07 alwaysOn plugins switchable off | Route refuses (400), `lockedOn` and `offTest` exempt `alwaysOn`. | ctx.ts, plugins/packages/index.ts, plugins/registry.ts, alwayson.test.ts |
| 08 desktop plugin host leaks stops | `setEnabled` records the plugin first, try/catch per hook and per stop. | desktop/.../pluginHost.ts, test/pluginHost.test.ts |
| 09 PLUGINS.md false claims | Edited the three places. | docs/PLUGINS.md |
| 10 ARCHITECTURE.md false claims | Edited (partOfCore list incl. code, widget location, registry, no addFactory). | ARCHITECTURE.md |
| 11 dead `addFactory` | Removed with the factory branch of `get()`; tests that used it updated. | plugins/registry.ts, plugins/types.ts, v3.test.ts, corefold.test.ts |
| 12 stale renderer fallbacks | `FALLBACK_MODULES` lists every plugin module; test fails when one is missing. | desktop/.../plugins/registry.ts, test/pluginModules.test.ts, pluginRegistryFallback.test.ts |

#### Extras in the snapshot, mapped to findings
- Device-panel SSH helper installs only from owner routes (`backendFor(ctx, id, mayInstall)`): covers **sec-4-06** (readOnly `device_list` ran brew/pipx on a remote Mac). Kept, with test.
- Phone input audited and rate limited (`PHONE_INPUTS_PER_MINUTE = 120` per device; audit row `device_phone_input` carries kind and length, never the text): covers **sec-4-07**. Kept, with test (`devicepanel/installs.test.ts`).
- Manifest `collections: ['device_sources']`: the plugin already stores sources in that collection; declaring it lets the host own and clean it (generic manifest hook). Safe, kept.
- Both extras are in sec-4 (verified "plausible, low"). QF-E1 did not take sec-4-06 or sec-4-07, so they are not duplicated there.

#### Added this round
- The alwaysOn change in `offTest` and the Apps UI counts: Apps rows take `enabledGlobally` from the same `isOff`/`offTest`, so a stale `disabledPlugins` entry for an always-on plugin used to show "off for the whole app" next to `alwaysOn: true`. Now it shows on, and the on/ready counts equal a clean list. No UI change was needed. Test: `alwayson.test.ts` "a stale disabledPlugins entry ... same counts".

#### Tests and proofs
New or changed test files (all from the snapshot unless marked): server `plugins/scopeowner.test.ts`, `loop.scrubfail.test.ts`, `plugins/jobs.test.ts`, `plugins/mcp/off.test.ts`, `slots.test.ts`, `plugins/alwayson.test.ts` (new test this round: stale entry and Apps counts), `plugins/corefold.test.ts`, `plugins/contract.test.ts`, `v3.test.ts`, `plugins/devicepanel/installs.test.ts`; desktop `test/pluginHost.test.ts`, `test/pluginModules.test.ts`, `test/pluginRegistryFallback.test.ts`.

Proof they fail without the fix: after committing (768317a73), I checked the 22 changed source files out from the parent f1961cda9 (protocol/src/index.ts left in place so the key lists still import), ran the tests, then checked HEAD back and confirmed a clean tree.
- Server run (10 files): 18 failures, 78 passes. Failures: scopeowner (4 tests: guard lists = HTTP lists, V1 and nested keys, getter trick, Skip/create/skills), loop.scrubfail (scrub that throws withholds), jobs (a switched-off plugin runs nothing), mcp/off, slots (provider on an off plugin; 3 slot tests that moved with it), corefold (stale folded entry; rows report defaultOn), contract, v3 (plugins catalog and defaults), alwayson (the old always-on test, and the new stale-entry test once I added the isOff/offTest asserts; the first version of the new test passed without the fix because most always-on rows are not in the Apps list, so I tightened it), devicepanel/installs (the file fails to load without the new exports).
- Desktop run (3 files): 3 failures, 12 passes: pluginHost "a hook that throws ...", pluginRegistryFallback "desktop descriptors keep their registration order" (fallback list incomplete).

Test runs on the final tree (machine was saturated by other agents; heavy.sh waited for slots):
- Typecheck: protocol, server, desktop all pass (after fixing a real error in the snapshot: `devicepanel/routes.ts` read `c.get('principal')` on a context type with no variables; now cast).
- Server full suite (`pnpm --filter @boathouse/server test`): 14 failing of ~1000. 12 are in the 1220 baseline list (qa/baseline-1220/units-server.log): approval table golden, FAST table source scan, canvas/files/profile migrations, host_shell Mac never, calendar verify, OAuth client x2, slash-command guide, imessage skipApproval, and gatecore #7 (the same "Mac set to never"). The other two were load timeouts: `gatecore.test.ts` (120 s timeout) and `latency.test.ts` (1.8 s floor under load); re-run alone, gatecore passes except the baseline "Mac set to never", latency "mid-tool..." still misses its timing floor while the machine was saturated (baseline also failed latency idle). None touch this package.
- Desktop full suite: 2 failing. `webGuard.test.ts` "every app shortcut leaves a page" (sidebar2 Ctrl+Mod+S; belongs to BH-3, already red on build) and "pass is hidden in every mode" (in the baseline list).

#### Left out
- Nothing from items 01-12. Item 03 needed no change (already on build).

#### Decisions
- Packages are on for every Bot once the owner switches the app on, so the badge says so (06) rather than changing `defaultIds()`.
- `capabilities` stays in the settings list because the settings route strips it itself.

### Round 2 (merge build; review QF-E2-merge)

Start: worktree clean at f3e729a49 (merge of 2548415c6, left by the stopped agent, no uncommitted changes to keep or drop). `git fetch` then `git merge origin/build` (68a506a21: QF-G, QF-B, QF-L, I18N) gave merge commit 2f09cf38d, pushed. No conflicts; no source edit was needed in this round.

#### http.ts, what holds from each side (checked with `git diff origin/build -- packages/server/src/http.ts`)
The diff against build is only the QF-E2 part: the import of `OWNER_*` lists from protocol, `AGENT_OWNER_FIELDS = OWNER_AGENT_FIELDS`, and the settings guard reading `OWNER_SETTINGS_KEYS`, `OWNER_LOOP_KEYS`, `OWNER_ASSISTANT_KEYS`. Everything else in http.ts is build's, so these are kept:
- QF-E1: /events and plugin routes outside /api refuse the command token, the ticket route off the CLI allowlist, owner-token checks, pairing codes, webhooks (all untouched).
- QF-G: secret sharing, the wake guard, voice route checks (their changes are in the plugin files, not http.ts, and merged without conflict; `browsermcp.ts` keeps both QF-G's change and the QF-E2 `scrubByPlugins` fail-closed scrub).
- QF-E2: the shared owner-key lists and everything else from round 1.
`OWNER_SETTINGS_KEYS` equals build's old inline list exactly, so no QF-E1 rule lost a key.

#### Tests (all through heavy.sh, tsx --test --test-timeout=120000)
- Typecheck `pnpm -r typecheck` (protocol, server, daemon, desktop, siwc): pass.
- QF-E1, QF-G and QF-E2 server test files (18 files): 189 pass, 5 fail; the 5 also fail on build 2548415c6 (INT-1221 server failure list): contract "(e) import closure", slots x3 (provider joins, two consumers, agent-slot provider) and v3 "built-ins are plugins". Not caused by this package.
- Desktop: pluginHost, pluginModules, pluginRegistryFallback, pairrequest (two files), secretPaste, ptt: 26 pass, 0 fail. Daemon tabs.test.ts: 11 pass.
- `pnpm test:scoped --no-e2e`: 239 pass, 7 fail, all in the same build-baseline set (the 5 above plus the two "SDK gets only the boathouse server" tests, in the 1220 baseline).
- Full server suite (http.ts is core): 6622 tests, 6535 pass, 46 fail, 40 skipped. Against build's failures (/private/tmp/claude-501/i21-b-server.fails) the only names that are not on build were load timeouts that pass when run alone: missions.test.ts (120 s test timeout), readopt.test.ts "the process is truly gone", and remote.integration.test.ts. The last failed for an environmental reason: this shell's TMPDIR is /var/folders (a symlink to /private/var), the Bot computer resolves folders with realpath and then rejects its own home as "outside the Bot computer". With TMPDIR set to a real path it passes (1/1). Not a code regression (the file is identical to build).

#### Left out
- The 5 build-baseline failures above (not this package).

#### Decisions
- No code change in the merge, so no new test and no fail-without-fix proof is needed; the round 1 proofs stand.
