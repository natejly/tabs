# plugins-core audit (round two)

Checkout: /Users/natejly/Desktop/personal-agent/wt-graph (origin/build fcaede318), read-only. Static reading only; no tests were run. Round-one ids touched: plugins-mcp-V5 (scope guard covers only `settings.put` and `agents.update`), plugins-mcp-V4 (package MCP URLs).

## Findings

### plugins-core-01 (medium, security) Scope guard's safety-key lists are shorter than the keys the HTTP layer treats as owner-only
packages/server/src/plugins/scope.ts:20-21, 76-77. SETTINGS_SAFETY omits `allowUnsignedPlugins`, `pluginCatalog`, `allowWebhooks`, `customProviders`, `reviewerModel`, `fallbackModel`, `modelOverrides`, `instanceName`, `assistant.danger/decide`, `loop.*`. http.ts:439 refuses all of these from a paired device. AGENT_SAFETY omits `autonomy`, `autonomyOverride`, `autoMode`, `skills`; http.ts:37 (AGENT_OWNER_FIELDS) lists them, and agents.ts:111-113 turns `autonomy:'high'` ("Act on its own", the Skip step) into the same state as `skipPermissions`.
Scenario: a scoped built-in calls `ctx.settings.put({ allowUnsignedPlugins: true }, 'owner')` or `ctx.agents.update(botId, { autonomy: 'high' })`. No PluginScopeError; the owner's trust gate or a Bot's approvals are lowered. PLUGINS.md section 4 promises that safety keys throw. Related to plugins-mcp-V5 (other mutators), different surface.
Fix: derive both lists from the HTTP owner lists (one shared constant), or invert to an allowlist of keys plugins may write (`plugins`, `theme`...).
Repro: scopewire.test.ts, scope a manifest with no capabilities; `ctx.settings.put({allowUnsignedPlugins:true},'owner')` and `ctx.agents.update(id,{autonomy:'high'})` must throw PluginScopeError. Both return today.
Confidence: high (first-party code only, so no live exploit traced).

### plugins-core-02 (medium, correctness/privacy) Turning a plugin off does not stop its jobs, `start` hooks or background connections
plugins/jobs.ts:17-28 (`startJobs` never reads `disabledPlugins`/status); plugins/registry.ts:375 (`start()` same); plugins/mcp/index.ts:105 (boot connects every non-package server, only `r.source` is checked); sweep at :107 closes only stdio servers.
Scenario A: owner switches Google off in Apps. `gmailJob` (google/gmail-trigger.ts:121) keeps polling Gmail every minute with the stored tokens; `fire()` skips each routine through `needsOf` (triggers.ts:87, not counted as dropped) so the cursor advances and mail that arrived while off is lost. Scenario B: owner switches off a standalone `mcp:foo` server; the next boot still opens a session and sends its bearer token (mcp/index.ts:105). An already open HTTP session is never closed when the switch flips.
Fix: in `startJobs` tick and in the MCP boot loop skip when `ctx.plugins.isOff(id)`; close the session in `setOff`.
Repro: jobs.test.ts, manifest with a job, `settings.disabledPlugins=[id]`, advance the timer, assert `run` not called (called today). MCP: stub `session`, disable `mcp:x`, call `start`, assert no connect.
Confidence: high for the job, medium for MCP boot.

### plugins-core-03 (low, security/false comment) Package hooks skip the "Ask" policy that the comments say they honour
plugins/packages/hooks.ts:14,29-31; plugins/mcp/servers.ts:221. The comment says "Same gates as a model call". The skip chain checks halted, package intact, server approved, tool pinned, `sendLike`, and `toolPolicy[name]==='block'`. It never reads the effective policy; MCP tools default to `ask` (registry.ts defaultPolicy) and the manifest guide says "every call needs the owner's OK".
Scenario: a package hook `Stop -> srv.delete_all` (not send-like by regex) runs after every turn of every Bot with the package on, without any approval card. The owner saw it only in the install review.
Fix: skip with 'needs approval' unless `ctx.plugins.policy('mcp:'+id, name)==='allow'`; fix the comment.
Repro: hooks test, tool with default policy, assert `callHook` not invoked (it is).
Confidence: medium (owner consent at install is a mitigation; the comment is plainly wrong).

### plugins-core-04 (low, security) `scrubToolResult` fails open; `denyTool` fails closed
loop.ts:1905 (and claude-code/browsermcp.ts:215). `try { s = m.scrubToolResult(...) } catch {}` leaves `s` unscrubbed. The hook's whole purpose is keeping passwords and imported cookies from the model (boathouse-browser/vault.ts:60 `scrubPasswords`, chromeimport `scrubText`). `rows(ctx).list()` is not guarded; a closing DB or collection error makes the page text, with a typed password, reach the model. denyTool at loop.ts:1959 refuses on a throw.
Fix: on a throw replace the text with a fixed placeholder (`[result withheld: scrub failed]`).
Repro: loop test with a plugin whose `scrubToolResult` throws and a tool returning a marker; assert the marker does not reach the model message. It does today.
Confidence: medium (needs a throw to occur).

### plugins-core-05 (low, UI copy) A provider on a switched-off plugin reports "not installed"
slots.ts:308. `providers()` filters switched-off plugins (offTest), so `resolve()` answers `reason:'not installed'`; SlotError text then reads "Local model provider "x" is not available: not installed. Choose another in Settings". Nothing says it is off. Same text drives the capabilities row `reason`.
Fix: distinguish off (`Turned off in Settings > Connections`) from missing.
Repro: slots test; disable the providing plugin; `status(slot)` error contains "turned off". Today "not installed".
Confidence: high.

### plugins-core-06 (low, UI truth) "Off for new Bots" badge is false for packages
registry.ts:69 (`defaultOn` excludes `pkg:`) vs registry.ts:278 (`defaultIds()` includes every `installable`, hence `pkg:` ids) and agents.ts:71. A Bot created after install has `pkg:x` in its allowlist, while Apps says "Off for new Bots". Once the owner flips the whole-app switch the new Bot gets the package's skills/MCP tools with no per-Bot step. The comment on line 68 knows the two differ.
Fix: make `defaultIds()` exclude `pkg:` (and its bundle) or make the badge say what happens.
Repro: install a package, create a Bot, assert `agent.plugins` excludes `pkg:x` (it includes it).
Confidence: high.

### plugins-core-07 (low, security/contract) `alwaysOn` plugins can be switched off over the API
packages/index.ts:43-47 refuses only core, `packages` and `partOfCore`; settings.ts:335 (`lockedOn`) and registry.ts:229 (`offTest`) also exempt only `partOfCore`. Eleven manifests set `alwaysOn` (steerplan, ambition, ctxtree, missions, insight, recovery, handoff, crew, botthreads, proactive, chatprefs) and `toDto` reports `alwaysOn:true`, `idsFor` forces them into every Bot.
Scenario: `PUT /api/plugins/recovery/enabled {"enabled":false}` writes `disabledPlugins`; `status()` becomes needs_connection, the plugin's tools and `context` disappear for every Bot while clients still show it as always on.
Fix: reject in the route and exempt `alwaysOn` in `lockedOn`/`offTest`.
Repro: route test, PUT enabled:false for `proactive`; expect 400. 200 today.
Confidence: high.

### plugins-core-08 (low, correctness) Desktop plugin host leaks stops and aborts the whole sync when one hook throws
renderer lib/pluginHost.ts:80-90 (`setEnabled`). `bag` is local; if `shortcuts()` throws after `windows()` returned a stop, the exception propagates, `stops.set` and `enabled.add` never run, and the `windows` stop is lost. `sync()` (the loop at ~127) is inside a React effect (useDesktopPlugins.ts:19) so the remaining plugins are not synced either. The next sync calls `windows()` again: duplicate windows/ipc handlers.
Fix: try/catch per hook, push stops as they come, always set `stops`/`enabled`.
Repro: pluginHost test, plugin with ok `windows` and throwing `shortcuts`; call `sync` for two plugins; the second must still be enabled and `windows` stopped on release. Today the second is skipped.
Confidence: high.

### plugins-core-09 (low, false docs) PLUGINS.md claims that the code contradicts
- docs/PLUGINS.md:183 "Does not work: ... Claude Code plugin manifests". packages/claudeplugin.ts and validate.ts:226-231 import `.claude-plugin/plugin.json` (skills, URL MCP servers, `mcp_tool` hooks).
- :33 "Only `host_shell` and `vault:resolve` are enforced today". `gate` is enforced too (scope.ts:80) and listed in section 4 of the same file; the capability list in that row omits `gate`.
- :96-97 and the agents row list the safety keys without `runOn` (scope.ts:20-21 includes it).
Fix: edit the three lines. Repro: a doc-lint test that compares SETTINGS_SAFETY/AGENT_SAFETY to the table.
Confidence: high.

### plugins-core-10 (low, false docs) ARCHITECTURE.md plugin section
ARCHITECTURE.md:50 lists the `partOfCore` plugins as memory, web, routines, agents, docs, canvas, genui, files; `code` also sets it (grep of the manifests). :53 says widget renderers live "under `renderer/src/widgets/<plugin>/`"; widgets/registry.ts globs `../plugins/*/widgets.{ts,tsx}` and the widgets folder has no per-plugin folders. :53 also says the renderer "never imports a plugin's UI directly" while plugins/registry.ts and rows.ts import plugin modules and PluginSurfaces globs them. :52 names `addFactory` as part of the registry.
Confidence: high.

### plugins-core-11 (nit, dead code) `Plugins.addFactory` and the factory branch of `get()` have no caller
registry.ts:187 and :199-203. Nothing calls `addFactory` (grep over the server). The branch caches `made` into the map without `register` (no `checkSafety`, no `checkProvisions`, no installed-default), so if a plugin ever uses it, the `skipApproval` rule in docs ("boot or register throws") is silently bypassed.
Fix: delete, or run `register` on the made manifest. Repro: unit test with a factory returning a manifest with `skipApproval` on a non-allowed id; `get` should throw (returns it).
Confidence: high.

### plugins-core-12 (nit, test drift) Renderer registry fallbacks are stale
renderer plugins/registry.ts:34-38 (fallback list of 12 modules when `import.meta.glob` is missing) and plugins/rows.ts (google only). Node tests that rely on the fallback see a subset (no claude-plan, codex-cli, grok-cli, cursor-cli, devices, insight, librarybackup, backup...). Visibility checks tested under node can disagree with the app.
Fix: build the list from a generated barrel or throw when glob is missing. Confidence: medium.

## Checked and sound
- registry.ts: `checkDeclarations` (table collisions, halt requirement), `checkSafety` (`skipApproval` allowlist, static `host_*` surfaces), `register`/`unregister` seen-set handling, `syncInstalled` ordering after `migrate` (ctx.ts:171-175), view proxy memoisation and ctx scoping, `status()` slot readiness, `purgeSource`, `stop()` timeout.
- scope.ts guard identity/memo logic; vault proxy only allows `scrubAll`; `gate`/`bridge` capability checks match the manifests that use them (gate: agents, boathouse-browser, claude-code, crew, health, mac, recovery, vault; ctx.bridge users all declare host_shell or are core). No built-in uses `ctx.approvals`.
- builtin.ts: every `plugins/*/index.ts` is imported and in `BUILTIN`; no duplicate plugin ids.
- types.ts hooks versus callers: every hook documented as called has a caller; `enable`/`disable` are honestly documented as uncalled. Hook error isolation in http onAgentDelete, runEvent, taskEvent, turnDone.
- plugin routes mounting (http.ts:454-472): auth middleware per path, duplicate route check, broken plugin does not stop serving. `/health` plugin block is loopback-only without proxy headers (`isLoopback`).
- versioned.ts: atomic ops, stale-base rule, revert uniqueness check, redaction before diffs, version pruning.
- pluginhealth.ts, manifest.ts helpers, recommended/ resolve logic and owner-only dismiss routes.
- packages: signing.ts (pinned key, algorithm from key, domain separation), zip limits, `install` conflict-first order, `remove` cleanup, `needsReview` path. sign-plugin.ts hashes the same file set as the server (hidden/exec files dropped on both sides); invalid UTF-8 files are rejected only by the server, so a folder that sign-plugin accepts can still fail to install (not filed: harmless, fails closed).
- Settings schema safety-name check and `legacy` mirroring (PLUGINS.md section 5 matches settings.ts).
- Renderer: plugin id mapping between server and desktop modules (codex-cli, grok-cli, cursor-cli match), `enabledDesktopIds` coding family rule, widget registry lazy load, SkillDetail/AddSkillDialog/AddMcpDialog copy against the server routes.

## Not covered
Runtime behaviour (no tests, no app); per-plugin tool implementations; the full `mcp/` and `packages/` surface beyond round one; duplicate tool names across the 60 built-ins (needs a node run); iOS card specs; composer-action and rail-tile registries beyond grep (none found as separate registries); `docs/PLUGINS.md` sections 6 and 7 test-claims (contract.test.ts not executed).
