# T3 Code settings and provider auto-connect inventory

Source: T3 Code at commit `bad5d26a5b` (read only through git objects). All paths are relative to the repo root. Format of references: `path:line` or `path:start-end`.

Scope note. Sections 1 to 6 are verified from code I read. Section 8 lists files I did not read, so nothing there is claimed. "Orchestration layer" has no single T3 equivalent. Section 7 maps it to the nearest T3 settings.

---

## 1. Architecture in one page

1. Two settings stores.
   - Client settings (per device): `ClientSettingsSchema`, `packages/contracts/src/settings.ts:435-668`. UI, notifications, chat behaviour. Every field has a decoding default.
   - Server settings (per environment): `ServerSettings`, `packages/contracts/src/settings.ts:1482-1773`. Providers, models, runtime mode, text generation, workflows, background work. Stored sparse. Updates travel as sparse wire patches with `set` and `reset` (`settings.ts:2272+`, `ServerSettingsPatch`).
   - `UnifiedSettings` is the union of both.
   - Per-project overrides: `ProjectSettingsOverrides`, keys listed in `PROJECT_SCOPED_SERVER_SETTING_KEYS` (`settings.ts:1265-1339`). Absent key means inherit. `providerInstances` is overridden per instance with `enabled` only.
2. Driver versus instance.
   - A driver kind is the integration: `codex`, `claudeAgent`, `cursor`, `fx`, `opencode`, `antigravity`, `kiro`, `pi`, `muse`, `acpRegistry`. Built-in order is `apps/server/src/provider/builtInDrivers.ts:31-42`.
   - An instance (`ProviderInstanceId`) is one configured copy, for example a second Codex account. Shape: `{driver, displayName, accentColor, environment, enabled, usageAccess, config}` (`packages/contracts/src/providerInstance.ts:79-87`). Mutations are create, upsert, remove (`providerInstance.ts:97-113`).
   - Each driver has a default instance whose id equals the driver kind (`providerInstance.ts:119`, `defaultInstanceIdForDriver`).
3. Auto-connect is automatic and has no "scan" button. The server creates a default instance for every built-in driver, probes each one, and publishes a `ServerProvider` snapshot. The web app only renders snapshots (sections 3 and 4).

---

## 2. Every settings page

Navigation map: `apps/web/src/components/settings/settingsSearch.ts:145-183`.

| Group | Pages |
|---|---|
| Preferences (heading hidden) | general, appearance, chat, diffs, keybindings, voice, snap-shot |
| Agents | providers, tools, threads, browser, devices, scheduled-tasks |
| Code | projects, source-control, worktrees |
| Connections | connections, access, secrets |
| More | maintenance, labs, about, archived |

Tools and Secrets are hidden unless available (`settingsSearch.ts:189-210`). Settings search is Cmd/Ctrl+F or "/" (`SettingsSidebarNav.tsx`). Section labels: `settingsSearch.ts:104-129`.

Setting-id to line anchors in `settingsSearch.ts` (page in brackets): default-model 350, fallback-model 357, default-permissions 365 (threads); compact-idle-threads 841 (providers); snooze and resume 537/545/551 (threads); auto-settle 833-865 (threads); response-streaming 914 (threads); follow-up-behavior 975 (chat); provider-update-checks 994, continue-threads-after-server-update 1003, keep-awake-while-agents-work 1014, background-activity 1021 (maintenance); new-threads 1032, text-generation-model 1110, prompt-suggestions 1117, thread-title-instructions 1128 (threads); agent-feedback 1200 (maintenance); providers 1262, usage-providers 1273, text-generators 1284, provider-auto-update 1296, provider-health-check-interval 1302 (providers); scheduled-tasks 1311, mcp-servers 1316 (tools); thread-groups 569, workflows-beta 651, workflow-skipped-runs 658, background-compaction-beta 667, mcp-gateway-beta 676 (labs); git-fetch-interval 1481, branch naming, writing style, writer model, review guides 1492-1559 (worktrees and source-control).

### 2.1 Providers page (the model and provider settings)

Component `apps/web/src/components/settings/ProviderSettingsPanel.tsx` (1564 lines).

- Layout: device tabs per environment (343-454); header (1047-1163) with Add provider (+), update action, Refresh provider status button with "Checked Xm ago" label; two panes, instance list on the left, editor on the right.
- Instance rows (751-822): default slots for codex and claudeAgent are always shown; other drivers only if configured or enabled. Cursor row is hidden unless its snapshot exists (656-663).
- Refresh button (616-703): calls `serverEnvironment.refreshProviders` with `{ refreshModels: true, reloadSecrets: true }` and records a manual-refresh stamp.
- Disabling the provider that text generation uses resets `textGenerationModelSelection` to the default (884-890).
- Advanced section (1184-1271):
  - Auto-update providers switch (1186-1199), key `autoUpdateProviders`, default false (`settings.ts:1509`).
  - Health check interval seconds field with reset (1200-1269), key `providerHealthRefreshInterval`, default 5 min (`settings.ts:1642-1656`).
  - Compact idle threads row (1270).
- Also renders usage providers (1165), text generators (1174-1182, hidden under a managed allow-list), Add provider dialog (1273-1281).

Per-instance editor, `ProviderInstanceCard.tsx` (1612 lines):
- Enable switch per instance (1305-1316; grok disabled), delete button (1338-1349).
- Rows: Status, Display name plus accent color, Usage access switch (1441-1486).
- Setup (1490-1520), Runtime (1522-1546; managed Codex is folded), Environment variables with sensitive values stored separately (1548-1571), Models section (1582-1609).

Per-driver fields:
- Codex (`settings.ts:778-832`): enabled (default true, hidden), setupMode managed|existing (hidden), binaryPath (default "codex"), homePath (CODEX_HOME), shadowHomePath, launchArgs, customModels (hidden).
- Claude (`settings.ts:857-925`): enabled (true), binaryPath ("claude"), homePath (CLAUDE_CONFIG_DIR), customModels, launchArgs, autoCompactWindow (100000..1000000 or empty), idleCompaction select default|onReturn|beforeCacheExpires|off (labels at 837-841).
- Antigravity (`settings.ts:928-1016`): enabled (default false), authMethod oauth-personal|oauth-business|gemini-api-key|agent-platform, apiKey (secret), gcpProject, gcpLocation, binaryPath (empty means automatic selection), customModels (ignored by the web UI).
- Form control types (`settings.ts:700-719`): text, password, textarea, switch, select, with `visibleWhen` and `clearWhenEmpty`.
- Text generators (`settings.ts:1030-1101`): kind openaiCompatible|anthropic, baseUrl, apiKey (secret), enabled.

Models section (`ProviderModelsSection.tsx`, 730 lines):
- Filter box only appears above 8 models (`:31`).
- Groups in order: Favorites, visible, Hidden from picker (`:82-86`).
- Bulk Enable all / Disable all (`:90-102`).
- Row controls: star (favorite), move up and down, show-in-picker switch (`:725`), edit and remove for custom models.
- Add custom model button (`:417-427`) and "Model ID" input with errors: empty, already built in, too long, already saved (`:485`). Custom models are always shown.
- Capability tags such as "Fast mode" and "No reasoning" (`:35-66`).
- Storage: `favorites` and `providerModelPreferences[instanceId]{hiddenModels, modelOrder}` on the server (`settings.ts:1484-1486`), written by patch ops `setModelFavorites`, `setModelsHidden`, `setProviderModelOrder`. Client settings keep a copy as a migration source (`settings.ts:551-554`).

### 2.2 Threads page (defaults for new work)

`ProjectDefaultsSettings.tsx` plus the Threads panel.

| Setting | Control | Default | Key and anchor |
|---|---|---|---|
| Default model ("Model", "Default model for new threads, selected automatically. Projects can override it.") | model picker with effort | null means automatic | `defaultModelSelection`, `settings.ts:1554`; row `ProjectDefaultsSettings.tsx:150-170` |
| Fallback model ("Used for new threads when the default model's provider is out of usage") | model picker | null | `fallbackModelSelection`, `settings.ts:1557`; `ProjectDefaultsSettings.tsx:288` |
| Default permissions | select with icon, one option per runtime mode, managed-policy denials shown | full-access | `defaultRuntimeMode`, `settings.ts:1560`; `ProjectDefaultsSettings.tsx:380-430` |
| Text generation model | model picker limited to text-generation capable models | instance "codex", model `DEFAULT_TEXT_GENERATION_MODEL`, reasoningEffort low | `textGenerationModelSelection`, `settings.ts:1692-1705` |
| Prompt suggestions | switch | true | `promptSuggestionsEnabled`, `settings.ts:1623` |
| Thread title instructions | text | empty | `threadTitleInstructions`, `settings.ts:1706` |
| Response streaming | select turn|paragraph | paragraph | `responseStreamingMode`, `settings.ts:1500` |
| Snooze limited threads, auto-resume | switches, snooze presets | false, false | `settings.ts:1585-1596`, presets `148-154` |
| Sidebar auto-settle | days | 7 | `sidebarAutoSettleAfterDays` |
| Compact idle threads | select | default | `compactIdleThreads`/`idleCompaction` |

Runtime modes (`packages/contracts/src/providerPolicy.ts:25-47`): `approval-required`, `auto-accept-edits`, `auto`, `full-access`; default `full-access` (`:32`); ranking helper `isRuntimeModeAbove` (`:34-43`). Interaction modes default|plan (`:45-47`). Approval decisions accept, acceptForSession, acceptAlways, decline, cancel (`:58-65`). Provider approval policy and sandbox mode enums at `:10-23`. Managed policy can deny a mode (`ProjectDefaultsSettings.tsx:421-425`).

Project scope: the same rows edit `projectSettingsOverrides` (`settings.ts:1564`) when a project is selected, and show "Projects can override it" otherwise. If environments differ the control shows "Mixed" (`ProjectDefaultsSettings.tsx:413`).

### 2.3 Maintenance, Labs, Source control (agent-related)

- Maintenance: `enableProviderUpdateChecks` (default true, `settings.ts:1508`), `continueThreadsAfterServerUpdate` (true, `:1510`), `keepAwakeWhileAgentsWork` (true, `:1514`), background activity profile balanced|performance|battery-saver plus intervals (`:1642-1656`, `:1184-1190`), `agentFeedback.mode` off|on-request|auto, default on-request (`:1503-1507`).
- Labs (beta flags): `workflowsEnabled` false and `workflowSkippedRunsKept` default 500 max 10000 (`:1617-1621`), `threadGroupsEnabled` false (`:1615`), `backgroundCompactionEnabled` false (`:1625`), `mcpGatewayEnabled` false (`:1629`).
- Tools: `mcpServers` (`:1767`), `disabledSkills` (`:1772`), `disabledAgentMcpServers` (`:1635`), scheduled tasks.
- Agent access: `enableAgentBrowserAccess` true (`:1520`), `enableAgentDeviceAccess` false (`:1575`).
- Source control / worktrees: `automaticGitFetchInterval` default 30s (`:1642-1656`), `branchNamingMode` static|semantic|custom default static, `branchNamePrefix` "t3", `branchNameInstructions` (`:1707-1712`), `sourceControlWritingStyle` repo_conventions|conventional_commits|custom, `sourceControlWriterModelSelection`, review guides (`:1713-1723`). `speechPostProcessingModelSelection` null follows text generation (`:1538`).

### 2.4 Client-only settings relevant to agents

- Chat: `followUpBehavior` queue|steer default steer, `sendShortcut`, `toolCallVisibility` showAll|hideSuccessful|hideAll|zen, `showSkillsInSlashMenu` (`settings.ts:562-590`).
- Load balancing: `loadBalancingEnabled` false and `loadBalancingWeights` 0-100 per instance (`:452-453`).
- Confirmation toggles: `confirmQuit` direct|hold|double-click default hold, thread archive, terminal close, thread delete, unpin (`:505-511`).
- Notifications: `notificationMode` off|notifications|sound|both default off, `notificationsOnlyWhenNeeded` (`:436-442`).
- Usage display: `usageLimitsShowUsed` false, `effortDisplay` label|bars (`:443-453`).

### 2.5 Where settings are stored and how they change

- Server settings are sparse in `settings.json` in the server state dir. I did not confirm the exact path and write code in `apps/server/src/serverSettings.ts` (see section 8).
- Changes go as `ServerSettingsWirePatch` with `set` and `reset`. Required scopes per patch: `requiredScopesForServerSettingsPatch` (`settings.ts:2522`).
- `ProviderInstanceRegistryHydration.ts:137-172` watches settings and reconciles live instances on change.

---

## 3. Provider detection (how T3 auto-connects)

### 3.1 Which instances exist and which are on

- `deriveProviderInstanceConfigMap` (`apps/server/src/provider/ProviderInstanceRegistryHydration.ts:55-87`) adds a default instance for every built-in driver (unless `hasDefaultInstance === false`), plus project-enabled instances even if disabled machine-wide.
- Enablement resolution (`settings.ts:2029-2082`): project override wins, then instance config, then driver default. `DEFAULT_ENABLED_DEFAULT_INSTANCES` = codex, claudeAgent. `DEFAULT_DISABLED_PROVIDER_DRIVERS` = cursor, fx, kiro, muse, pi, opencode, antigravity. grok is always off.
- So by default only Codex and Claude Code are probed and offered. Everything else is discovered only when the user turns it on (Add provider, or enable switch).

### 3.2 Finding the CLI

- Default binary name per driver: "codex", "claude", "kiro-cli", "opencode", "pi", "muse", "fx" (settings fields above; probes below). A configured `binaryPath` overrides.
- PATH comes from the user's login shell, not the app's launch env. `refreshHostPath` (`ProviderRegistry.ts:882-913`) re-reads it (cached 10s) and, if it changed, rebuilds enabled-but-not-installed instances. `ProviderHostPathWatcher.ts:9-17` triggers `rebuildMissingAndRefresh` on desktop PATH change; implementation `ProviderRegistry.ts:1021-1047`.
- Version probe is cached by file fingerprint (`localBinaryProbe.ts`): retry after 60s, launcher TTL 5 min, persisted on success. Launchers (volta-shim, mise, aqua-proxy, shebang scripts) are recognised.

### 3.3 Per-driver checks (version, sign-in, model list)

Claude (`ClaudeProvider.ts`, `checkClaudeProviderStatus` 764-1018):
- `claude --version` first (timeout 20s). Capabilities probe is the SDK init (models, email, subscription, tokenSource, usage), timeout 25s.
- Missing: installed false, status error, "Claude Agent CLI (`claude`) was not found on PATH."
- Timeout or non-zero exit: "installed but failed to run".
- Probe failure: warning, auth unknown.
- Signed out: only `tokenSource: "none"` with no API key, email or subscription counts (213-228). Status error, "Claude Code is not signed in ... run `claude auth login`".
- Custom `ANTHROPIC_BASE_URL`: skips account auth, `auth.type = customEndpoint`, `modelsIncomplete` (928-934).
- Ready: authenticated with email, workspace, subscription label. Models are the bundled catalog filtered by CLI version, plus reported, plus custom. `updateRequiredModels` lists models needing a newer CLI.
- Disabled: "Claude is disabled in T3 Code settings." Pending: "Claude provider status has not been checked in this session yet."

Codex (`CodexProvider.ts`):
- Spawns `codex app-server`, reads version from initialize userAgent, then `account/read`, `skills/list`, `model/list` paginated (762-875, 545-561). ChatGPT accounts fetch models separately with a 3s timeout.
- Signed out: `requiresOpenaiAuth` gives error, unauthenticated, "Codex CLI is not signed in ... `codex login`" (1181-1219).
- Not installed: spawn error, installed false, message pointing at Settings, Providers, Codex Binary path and noting desktop apps may not add `codex` to PATH (1221-1394). Auth timeout 20s.
- Catalog late: warning "Codex did not return its model catalog in time."
- Default model pick: first of `PREFERRED_DEFAULT_CODEX_MODELS` present, else the server's isDefault (389-402; list at `model.ts:140-148`).
- Interval refresh is skipped when unauthenticated or when ready with a good usage probe, to avoid respawning app-server (1398-1400).

Others:
- Cursor (`packages/provider-cursor/src/server/status.ts`): SDK catalog. Signed out: "Sign in with Grok Build or add CURSOR_API_KEY in provider settings." Pending: "Checking Cursor SDK availability...".
- OpenCode (`packages/provider-opencode/src/server/status.ts`): errors classified 84-161 (401/403 "OpenCode server rejected authentication"; ECONNREFUSED "Couldn't reach the configured OpenCode server at <url>"; ENOENT "OpenCode CLI (`opencode`) is not installed or not on PATH."; macOS quarantine and invalid-signature hints). Pending 483-525. Catalog watch re-reads models on `model.updated` (668-792). Ready "OpenCode X lists N models." (794-811). Supports external `serverUrl`.
- Kiro (`packages/provider-kiro/src/server/status.ts`): `kiro-cli --version`, `kiro-cli chat --list-models --format json`, `kiro-cli whoami`. Messages "Kiro CLI (`kiro-cli`) is not installed or not on PATH.", "...installed but not signed in. Run `kiro-cli login`.", "Could not confirm the Kiro sign-in. Run `kiro-cli whoami` to check."
- Pi (`packages/provider-pi/src/server/status.ts`): `pi --version`, RPC `get_available_models`, npm install hint, models only for providers Pi holds credentials for.
- Muse (`packages/provider-muse/src/server/status.ts`): `muse --version`, SDK catalog, `muse login` hint, no auth signal.
- Fx (`packages/provider-fx/src/server/status.ts`): `fx --version`, `fx status --json`, `fx models --json` per backend (gateway, google, codex, grok) exposed as `subProviders`, each with "Signed out. Run `fx login ...`".

Model catalogs: bundled manifest plus remote `model-manifest.json` (`ModelManifest.ts:28-29`), TTL 1h, on-demand 5 min, retry 5 min, timeout 10s (31-40), disk cache with newer `updatedAt` winning, skipped when `enableProviderUpdateChecks` is false (251-254). `refreshModelCatalog` at `ProviderRegistry.ts:1636-1646`.

### 3.4 When checks run

- Boot: `ProviderRegistry.ts:604-650` reads the per-instance disk status cache (`providerStatusCache.ts`) so the UI has data at once, falling back to placeholders. Cached models merge with fallback models, cached custom models are not resurrected (`providerStatusCache.ts:18-28`). Sort order codex, claudeAgent, cursor, opencode, antigravity, fx, kiro, others (30-54).
- First real check runs after server ready (`managedProvider.ts:746-758`).
- Interval: `providerHealthRefreshInterval`, default 5 min (`managedProvider.ts:674-697`; `settings.ts:1181-1182`). Skips disabled instances and runs only when the host reports demand for "provider-status" (656-672). Interval 0 or less disables it. Changing it restarts the timer.
- Failed periodic check over a ready provider is deferred and rechecked in 30s (`managedProvider.ts:68`, 330-340).
- Settings change or force refresh re-probes. Any settings apply also re-checks an enabled signed-out provider (281-345, 292-296).
- Manual: Refresh button on the Providers page, banner Refresh per instance (`ProviderStatusBanner.tsx:179-189`), and `refreshModelCatalog` with `modelCatalogOnly: true` every time the model picker opens (`ProviderModelPicker.tsx:151-162`).
- `refreshAll` is concurrent with shared in-flight de-duplication (`ProviderRegistry.ts:922-992`); single instance `994-1011`.
- Auto-update sweep (`ProviderAutoUpdate.ts:18-126`): only if `autoUpdateProviders && enableProviderUpdateChecks`, no provider work, machine not busy; release must be latest for 24h; a failed install retries once a day later (max 2 attempts); broken or unsupported versions skipped; first pass after 5 min then every 30 min.

### 3.5 What is chosen automatically

- Default instances for all drivers (3.1). Only Codex and Claude are enabled.
- Default model when none is configured (`apps/web/src/providerInstances.ts`):
  - `resolveSelectableProviderInstanceEntry` (248-262): requested instance if enabled and available; else first healthy instance (enabled, available, status ready, or warning with usable sub-providers, 56-68); else first enabled available instance whose status is not error.
  - `getDefaultProviderInstanceModel` (231-243): isDefault non-custom model, else first non-custom, else first model, else `DEFAULT_MODEL_BY_PROVIDER` (`model.ts:157-170`).
  - `resolveProjectDefaultProviderModelSelection` (283-297): tries the first driver group first, then any.
- Text generation model (`apps/web/src/modelSelection.ts:418-472`): configured selection if its instance is enabled and available; else first enabled, available instance supporting text generation. Model falls back through the configured model, `DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER` (`model.ts:172-180`), isDefault, first option. Models with `supportsTextGeneration === false` are excluded (378-412).
- Welcome (first run) page groups agents: first-class Claude Code, Codex, Antigravity always first; others "found" or "available" (`apps/web/src/onboarding/welcomePage.logic.ts:48-109`). `readyCount` counts ready agents.
- Turning an instance on clears an old `config.enabled: false` (`welcomePage.logic.ts:111-124`).

---

## 4. States the user sees

Snapshot fields (`packages/contracts/src/server.ts:287-370`): `enabled`, `installed`, `version`, `status` ready|warning|error|disabled, `auth{status authenticated|unauthenticated|unknown, type, label, email, action, canLogout}`, `checkedAt`, `message`, `availability` available|unavailable with `unavailableReason`, `models[]`, `subProviders[]`, `modelsRetained`, `modelsIncomplete`, `updateRequiredModels[]`, `supportsTextGeneration`, `setup{canAuthenticate, canInstall, documentationUrl}`, `versionAdvisory` unknown|current|behind_latest, `compatibilityAdvisory` unknown|supported|graceful|unsupported|broken, `updateState` idle|queued|running|succeeded|failed|unchanged, `usageLimits`.

Onboarding state function (`apps/web/src/onboarding/providerReadiness.logic.ts:36-45`):
- undefined -> checking
- disabled or status disabled -> disabled
- not installed with warning and auth unknown -> checking
- not installed -> install
- unauthenticated -> signIn
- status ready -> ready
- else attention

Welcome adds: unavailable -> attention; broken CLI version -> attention; project-disabled -> disabled (`welcomePage.logic.ts:33-45`).

Provider list summary (`apps/web/src/components/settings/providerStatus.ts:60-134`):
- No snapshot: "Checking provider status"
- Disabled: "Disabled"
- Not installed: "Not found", detail "CLI not detected on PATH."
- Unauthenticated: "Not authenticated" plus method
- Antigravity sign-in unchecked: "Installed - Sign-in not checked"
- Warning: "Needs attention"
- Error: "Unavailable"
- Authenticated: "Authenticated" plus label
- Fallback: "Available"
- Version label "v1.2.3" (136-144). Advisory chips "Limited support", "Unsupported version", "Known broken version", "Update available" (146-216). "Reinstall needed" when the message contains "Missing optional dependency" (221-235). Status dot styles disabled, error, neutral, ready, warning (11-27).

Card details (`ProviderInstanceCard.tsx`): update advisory, reinstall, restart notice, update progress and problem (888-931), attention dot with compatibility labels Incompatible, Unsupported, Limited support (1097-1105).

Chat banner (`apps/web/src/components/chat/ProviderStatusBanner.tsx`):
- Shown unless disabled or ready (35-59); hidden for Antigravity warning with auth unknown (47-55).
- Signed out or not installed with a setup path: "<Provider> is not set up on <computer>" or "is not signed in on <computer>" with a "Set up <Provider>" button (216-254, `welcomeSetupFor` 114-119).
- Otherwise title "<Provider> is unauthenticated", "... <version> is known to be broken", "... is unsupported", or "<Provider> provider status" (255-263). Error is red, warning is yellow.
- Message fallbacks (122-153): "Open provider setup to install ...", "Open provider setup to sign in.", "Sign in via the CLI to authenticate again.", "No models are available for this provider.", "provider is unavailable.", "provider has limited availability."
- Buttons: Open provider setup, Refresh (per instance, `refreshModels: true`), Dismiss. Dismissal lasts the session and is keyed by instance, status and message (77-100).
- Login commands offered for Claude and Codex only: `<binary> auth login`, `<binary> login` (`providerReadiness.logic.ts:48-68`).

---

## 5. Model picker

Files: `apps/web/src/components/chat/ProviderModelPicker.tsx`, `ModelPickerContent.tsx`, `ModelPickerSidebar.tsx`, `packages/client-runtime/src/modelSearch.ts`.

- Layout: left rail of provider icons (Favorites first, then one per enabled instance, "Add" plus at the bottom when `onAddProvider` is passed, `ModelPickerSidebar.tsx:254-264`), right list of models, search box on top. Rail is hidden while searching (`ModelPickerContent.tsx:705`).
- Which instances show: enabled ones (`providerInstances.ts:85-87`). Which are selectable: `isProviderInstancePickerReady` (71-83): healthy, or models retained from an earlier check, or warning with installed plus authenticated plus models.
- Rail tooltips and disabled states: disabled, not ready with message, or "unavailable" reason (`ModelPickerSidebar.tsx:21-43`). Unavailable instances are not clickable unless they hold the active selection or offer setup (67-69).
- Models not ready but active are kept visible and labelled "(Unavailable)" (`ModelPickerContent.tsx:115-132`; `ProviderModelPicker.tsx:192-196`).
- Setup offers: for a not-ready, not-installed or signed-out instance with a setup path, the list shows its status message and an "Open provider setup" or "Set up <Provider>" button (`ModelPickerContent.tsx:134-147`, `208-252`). Update-required models show a notice with a link to Provider settings (254-274).
- Initial tab: the active instance if locked, unavailable-but-selected, or needing setup; else Favorites if any favorite is pickable; else the active instance (444-471).
- Grouping: per instance tab; favorites sorted on top (`sortProviderModelItems`, `modelOrdering.ts`); legacy models collapsed under a toggle unless favorited (745-765); sub-provider backends (fx) as collapsible sections (769-793); same-driver instances get initials badges (895-907).
- Locked provider (thread already started): other drivers are disabled in the rail and results filtered (648-731).
- Search: tokenised, accent-normalised, fields weighted name, shortName, subProvider, driver, provider display name, combined text, slug; exact name match first; fuzzy subsequence match for tokens of 3+ chars; favorites get a boost of 24 (`modelSearch.ts:25-126`, ranker 128-158). Search spans all enabled instances (708-724).
- Keyboard: next and previous provider commands, jump-to-model by index shortcuts (917-971), arrow keys and Right moves into the effort column.
- Refresh: opening the picker triggers a catalog-only refresh (`ProviderModelPicker.tsx:151-162`). The workspace snapshot hook refreshes the open tab's models for the current directory (`ModelPickerContent.tsx:472-476`).
- Remembered selection: the composer draft store keeps `stickyModelSelectionByProvider` per instance, `stickyOptionsByModelByProvider` (effort and other options per model), and `stickyActiveProvider` (`apps/web/src/composerDraftStore.ts:654-658`, setter 3481, persisted 2691-2697, restored 2718-2732). Favorites and per-instance hidden or ordered models are stored in server settings (section 2.1).
- Selection shape: `ModelSelection = {instanceId, model, options[]}` with legacy `provider` decode (`packages/contracts/src/modelSelection.ts:9-52`). Placeholder `NO_PROVIDER_MODEL_SELECTION` disables send when nothing is targetable (`providerInstances.ts:24-28`).
- Option filtering (`apps/web/src/modelSelection.ts`): hidden models removed per instance, custom models never hidden (115-138); `readInstanceCustomModels` reads `providerInstances[id].config.customModels` (47-62); `preserveUnavailableSelection` keeps a runtime-catalog model flagged unavailable (255-308).

---

## 6. Takeaways for Tabs (design inputs, not claims about Tabs code)

1. T3 never asks the user to "find" a provider. A snapshot exists for each built-in driver from boot, from a disk cache, then a real probe after server ready, then every 5 min, plus on PATH change and on settings change.
2. Only two drivers are on by default, the rest are one switch away. Disabled drivers are not probed.
3. State is a small enum derived from installed, auth, status, availability, compatibility. Every state has a one-line message and a next action (Install, Sign in, Update, Refresh).
4. Models come from the CLI or SDK, merged with a bundled and remote manifest, plus user custom models. The user can favorite, hide, reorder and add custom models per instance.
5. The default model is automatic when unset, so the app always has a working choice. A separate fallback model covers a limit-exhausted provider. A separate cheap model handles generated text.
6. Everything is overridable per project and inherits otherwise. Settings travel as sparse patches with reset.

---

## 7. Mapping "orchestration layer settings" to T3

T3 has no dedicated page for a planning Bot. The nearest controls:

| Need in Tabs | Nearest T3 setting | Anchor |
|---|---|---|
| Model the orchestrator uses for new work | defaultModelSelection (+ fallback) | `settings.ts:1554, 1557` |
| Approval or permission level for delegated work | defaultRuntimeMode (4 modes, default full-access) | `settings.ts:1560`, `providerPolicy.ts:25-47` |
| Model for short generated text | textGenerationModelSelection | `settings.ts:1692-1705` |
| Workflows on or off, run retention | workflowsEnabled, workflowSkippedRunsKept | `settings.ts:1617-1621` |
| Auto-pause and resume when a provider is out of usage | snoozeLimitedThreads, autoResumeLimitedThreads, fallbackModelSelection | `settings.ts:1585-1596` |
| Parallel work grouping | threadGroupsEnabled | `settings.ts:1615` |
| Background compaction of long runs | backgroundCompactionEnabled, compactIdleThreads | `settings.ts:1625, 1585-1596` |
| Agent feedback | agentFeedback.mode off|on-request|auto | `settings.ts:1503-1507` |
| Tools the agents can reach | mcpServers, disabledAgentMcpServers, disabledSkills, mcpGatewayEnabled, enableAgentBrowserAccess, enableAgentDeviceAccess | `settings.ts:1520, 1575, 1629, 1635, 1767, 1772` |
| Do not sleep while agents work, continue after update | keepAwakeWhileAgentsWork, continueThreadsAfterServerUpdate | `settings.ts:1510, 1514` |
| Load spreading across accounts | loadBalancingEnabled, loadBalancingWeights (client) | `settings.ts:452-453` |
| Scheduled runs | scheduled-tasks page | `settingsSearch.ts:1311` |

Pattern worth copying: each of these rows is one control with a description, a reset-to-default button when changed, a project-scope variant, and a managed-policy denial reason. Row structure: `SettingsRow` with `settingKeys`, `serverScoped`, `mixed` (`ProjectDefaultsSettings.tsx:150-170, 380-430`).

---

## 8. Not read (do not rely on this document for these)

- `apps/server/src/orchestration-v2/*`, `packages/provider-core/src/server/orchestrationInstructions.ts`, and how `defaultRuntimeMode` is consumed at turn start.
- `apps/server/src/serverSettings.ts` write semantics and the exact settings.json path; `apps/desktop/src/settings/DesktopClientSettings.ts`.
- `SettingsPanels.tsx`, `TextGeneratorsSettings.tsx`, `AddProviderInstanceDialog.tsx`, `ProviderSetupSection.tsx`, `CodexSetupSection.tsx`, `ProviderAuthenticationSection.tsx`, `LabsSettingsPanel.tsx`, `BackgroundActivitySettings.tsx`, `CustomModelEditor.tsx`.
- `apps/server/src/mcp/toolkits/environment/tools.ts` (agent-facing settings tool) and `policy/managedSettings.ts`.
- Mobile model memory files.
- Control types and option labels for rows listed in section 2.2 only come from the schema and the rows I read; rows marked with a key but no control text were not opened in the panel code.
- Note: `PROVIDER_DISPLAY_NAMES` at `packages/contracts/src/model.ts:208-220` shows Cursor as "Grok Build"; treat as a T3 branding quirk.
