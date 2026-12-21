# Tabs inventory: models, providers, coding engines and the orchestration layer

Build commit 68a506a21 (origin/build, checked 2026-12-20; `git rev-parse origin/build` = 68a506a21). Read from git objects only. Nothing was run.

Paths are shortened. `S/` = `packages/server/src/`, `D/` = `packages/desktop/src/renderer/src/`, `P/` = `packages/protocol/src/`. A bare `file:line` is at 68a506a21. "Branch X" means the line is on that branch, not on build.

The owner's request: "also look at t3 settings and le'ts do the same for auto connecting models and changing settings for the orchestration layer". The main session's reading: find and connect every model source by itself, show each one's state as T3 does, and let the owner change the orchestration layer's settings in one place. This file is the Tabs side only. The T3 side is `audit-1219/design/t3-settings.md` section 3.1 (Providers cards: status dot, version, auth email, enable switch, "Checked <time>", Update all) and the row map in section 7.2. I did not re-read T3 here.

## 0. Findings in short

1. **There is no single place that lists every model source with its state.** Settings > Models is six stacked sections (Settings.tsx:178): Models (two selects), Connect (ChatGPT card, Claude plan card), Models on this Mac (one select), Coding agents (collapsed, up to six cards), Coding CLIs (versions), Spending. A source's state is a badge on its own card, and each card polls on its own.
2. **Auto-detection exists but is uneven.**
   - Local model servers are probed on their own every 30 s and on every picker read, so a server started later appears with no click (local/index.ts:143-152, 189-195).
   - Claude plan: the CLI and its sign-in are detected, but the route stays off until the owner presses "Use my Claude plan". The switch defaults off (claude-plan/status.ts:17-23).
   - ChatGPT: sign-in only, by hand.
   - Cursor and Grok chat routes and the coding CLIs: probed lazily, on the first read of their card or picker, then cached 60 s. Nothing probes at boot.
   - Other ACP agents on PATH are detected only in first-run onboarding (providerupdates/index.ts:82), never on the Settings page.
3. **Pasted API keys are gone** (providers/index.ts:6, keys.ts:70-75). The only model routes are: Claude plan, ChatGPT login, local servers (including one hand-typed "Other server"), Cursor and Grok CLI chats. The ChatGPT "If my ChatGPT plan runs out" row can never show, because `openaiKey` is hard-coded false (SettingsAdvanced.tsx:101, providerStates.ts:40).
4. **The orchestration layer has no settings page.** Its knobs are spread over: Settings > Models (default model, background model, coding engine), Settings > Safety (autonomy), Settings > Advanced and Dev mode (effort, persistence, concierge), the Bot editor (per-Bot model, coding engine, coding model, permissions), and hard-coded constants (delegate limits, mission parallelism, mission retries). Several real limits have **no UI at all** (section 3.3).
5. **In-flight work already touches this.** MA-1 (onboarding and a read-time default-model fallback), MA-2 (hosted "Other server" form), MA-3 (capabilities and the model-details form) have code on branches. MA-4, MA-5, MA-6 have no branch. GP-2 changes which Bots start with coding on. None of them adds a unified provider list, a Claude-plan auto-enable, or an orchestration page. Detail in section 4.

## 1. Every control that configures models, providers, keys, local servers, coding CLIs and engines

Storage key: **settings** = the one JSON blob (`kv` row `settings`, written at S/settings.ts:586, zod schema in S/settings.ts, defaults in `DEFAULT_SETTINGS` P/index.ts:683-827). **kv** = a separate plugin row. **Bot** = a field on the Bot record (S/agents.ts). Settings are per server instance. Registry ids come from `P/settings-registry.ts` (search and deep links).

### 1.1 Settings > Models page (Settings.tsx:176-178; page order `SETTINGS_GROUPS` D/lib/nav.ts:11 puts it in the "Agents" group)

| # | Control (label) | Where rendered | Options | Default | Storage | Readers |
|---|---|---|---|---|---|---|
| 1 | **Main model** (`models.default`) | SettingsAdvanced.tsx:46-48, `ModelSelect` | Every model of every connected route, grouped by provider (`modelOptions`, ModelSelect.tsx:57) | `claude-cli:claude-opus-5-5` (P/index.ts:48,684) | settings.`model` | `SettingsStore.modelFor` (S/settings.ts:593-598) for every Bot with no own model; `globalModel` (S/settings.ts:~606); `providers/index.ts:23` tells the model its own id |
| 2 | Warning "Your main model is not connected" | SettingsAdvanced.tsx:42 | shown when the stored model is not in the usable list | n/a | derived | n/a |
| 3 | Warning "{name} is not on your ChatGPT plan, so it is billed to your API key" | SettingsAdvanced.tsx:43-45 | only if some ChatGPT-plan model exists | n/a | derived | stale: there is no API key route any more |
| 4 | "N Bots use their own model" hint | SettingsAdvanced.tsx:49 | count of non-archived Bots with `model` | n/a | derived | n/a |
| 5 | **Background model** (`models.reviewer`) | SettingsAdvanced.tsx:50-52, `ModelPicker` with groups from `backgroundGroups` | "Automatic (matches your provider)" plus every model | `'auto'` = `REVIEWER_MODEL` (P/index.ts:64,690) | settings.`reviewerModel` | `lowModel` (S/settings.ts:611-617): titles, activity line, memory, quick checks, auto-approval review, routing, workers (P/index.ts:196). Choices from `GET /api/providers/background-model` (providers/background.ts:23-36): excludes Cursor and Grok chats and models that cannot run unattended |
| 6 | `LocalFallbackHint` under it | SettingsAdvanced.tsx:53, components/LocalFallbacks.tsx | text only: features running on local stand-ins | n/a | derived from `api.providers`, `api.chatgpt`, `api.localRuntimes` | n/a |
| 7 | **Connect** section | `ProvidersSec` SettingsAdvanced.tsx:92-106 | banner "Nothing is connected yet" when no model is usable; hint "Connect at least one plan" | n/a | n/a | n/a |
| 7a | ChatGPT plan card (`models.chatgpt-plan`) | `ChatGptPlan` SettingsAdvanced.tsx:111-152 | buttons: Sign in with ChatGPT, Manage usage (link), Sign out; paste box when the server has no browser (ChatGptPaste) | Not connected | session flag file `<dataRoot>/chatgpt/status.json` (chatgpt/session.ts:86-91) plus the CLI-style session client | `readFlag` (session.ts:105): onboarding, health, `planModels` (session.ts:121-137) |
| 7b | "If my ChatGPT plan runs out" (`models.plan-fallback`) | SettingsAdvanced.tsx:139-148 | Use my API key / Stop | `planFallback: true`, `planOnly: false` (P/index.ts:819-820) | settings | **Never shown**: `billingShown(st, openaiKey=false)` is always false (SettingsAdvanced.tsx:101, providerStates.ts:40) |
| 7c | Claude plan card (`models.claude-plan`) | `PluginSettings place="models"`; D/plugins/claude-plan/index.ts:7; ClaudePlan.tsx:15-75 | steps Install Claude Code (link), `claude auth login` in-app (ClaudeSignIn), buttons Check again, **Use my Claude plan**, Turn off; usage-window lines; Dev mode only: version, "Faster first reply" prewarm switch (ClaudePlan.tsx:62-70) | switches off: `enabled:false, prewarm:false` (claude-plan/status.ts:17-23) | **kv** row `claudeplan:config` (status.ts:16). Not in settings on purpose, so `PUT /api/settings` cannot turn it on (status.ts:15) | `planConfig` read by `hasModelRoute`, `providerInfo('claude-cli')` (keys.ts:49-56), the CLI client (claude-plan/index.ts:32), health (index.ts:38-42) |
| 8 | **Models on this Mac / "Models on <server>"** (`models.local-backend`) | `LocalModels` SettingsAdvanced.tsx:86-89, `LocalBackends` 154-192 | select of 6 runtimes with status text "Running / Installed / Not installed": Ollama, llama.cpp, LM Studio, MLX, LiteLLM, Other server (runtime.ts:9-13). With "Other server": a free-text address box and Save | `capabilities['local-runtime']` unset (= first running; P/index.ts:802); address empty | settings.`capabilities['local-runtime']` via `PUT /api/capabilities` (`api.setCapability`); address in **kv** `local_endpoint` (local/index.ts:17-42); `BOATHOUSE_LOCAL_URL` env as fallback (local/index.ts:24) | `pickRuntime` (runtime.ts:28-42), `runtimeFor`, `activeBase`, `listedLocal` (local/index.ts:91-152) |
| 9 | **Coding agents** (collapsed `MoreSec`, `INSIDE` regex opens it for search hits) | D/components/CodingAgents.tsx:12-25 | hosts `PluginSettings place="coding-agents"`: the cards 9a to 9g | n/a | n/a | n/a |
| 9a | **Coding engine** card | D/plugins/claude-code/CodingEngine.tsx:12-60 | Coding engine select: all of `CODE_ENGINES` = claude-code, codex, cursor-cli, grok, acp, cursor (P/index.ts:105) | claude-code when unset (S/plugins/claude-code/engines.ts:69-71) | **kv** `claude-code:default-engine` (engines.ts:58-66), `GET/PUT` via `api.defaultCodingEngine`/`setCodingEngine` | `pickEngine` (engines.ts:69-76): Bot's `codingEngine`, else this, else Claude Code. Throws if the chosen engine is not available. Never silently falls to another |
| 9a-2 | same card: Coding model picker (`models.coding-models`) | CodingEngine.tsx:30-32 | textarea, one id per line, "id \| display name" | `[]` (P/index.ts:788) | settings.`codeCustomModels` | the coding model menu (tab/claude.ts `modelChoices`) |
| 9a-3 | same card: Effort in the model chip | CodingEngine.tsx:33-35 | Name / Bars | label (P/index.ts:793) | settings.`codeEffortDisplay` | model chip |
| 9a-4 | same card: Fallback coding model (`models.coding-fallback`) | CodingEngine.tsx:45-47 | None plus Claude Code and Codex model ids from `tabApi.engines()` | `''` none (P/index.ts:790) | settings.`codeFallbackModel` | new coding sessions start on it while the plan is out (S/plugins/claude-code/runner.ts:1705, projectdefaults.ts:45) |
| 9a-5 | same card: When a coding session hits its usage limit (`models.coding-limits`) | CodingEngine.tsx:48-50 | Resume at reset / Snooze until I resume / Stop with the error | resume (P/index.ts:789) | settings.`codeLimitRecovery` | runner.ts:750 |
| 9a-6 | same card: Compact long idle sessions; Auto-compact after | CodingEngine.tsx:51-56 | never / on-return / before-expiry; Off, 100k, 200k, 400k, 600k, 800k, 1M | never; 0 (P/index.ts:791-792) | settings.`codeIdleCompaction`, `codeAutoCompact` | Claude Code sessions |
| 9a-7 | same card: terminal rows (text size 8-20 px, confirm close, screen reader) | CodingEngine.tsx:36-44 | not model settings; they live on this card | 13 px etc. | settings | terminals |
| 9b | **Engine accounts** card (`models.engine-accounts`, `models.accounts.*`) | D/plugins/claude-code/ProfilesCard.tsx (rendered via surfaces.tsx:8) | named accounts per engine (Claude Code, Codex), sign-in, launch env | one `default` profile | server profile store (plugins/claude-code/profileauth.ts) | sessions pick a profile |
| 9c | **Linked servers** card | D/plugins/claude-code/PeersSettings.tsx | other Tabs servers a session can run on | none | peers store | `delegateTarget`, `startRemote` (delegatemachine.ts) |
| 9d | **Codex** card (`models.codex`) | D/plugins/codex-cli/CodexSettings.tsx:11-39 | status only: badge Ready / Not installed / Not signed in / Problem; version, path, ChatGPT or API-key sign-in; plan usage bars; "Check again" | n/a | none; plugin switch `ctx.plugins.isOff('codex-cli')`, default **on** (codex-cli/index.ts:49) | `codexStatus` (codex-cli/status.ts:79-82). Sign-in lives on Connections > Apps > Codex (CodexSettings.tsx:30) |
| 9e | **Cursor** card (`models.cursor`) | D/plugins/cursor-cli/CursorSettings.tsx:11-37 | status: badge, version, path, account, first 8 model names, "Turned off" line, Refresh. Sign-in is `cursor-agent login` in Terminal | plugin on (cursor-cli/index.ts:51) | plugin switch | `cursorStatus` (cursor-cli/status.ts:51-58) |
| 9f | **Grok** card (`models.grok`) | D/plugins/grok-cli/GrokSettings.tsx | same shape as Cursor | plugin on (grok-cli/index.ts:50) | plugin switch | `grokStatus` |
| 9g | **Cursor SDK** card (`models.cursor-sdk`) | D/plugins/cursor-engine/CursorCard.tsx:50-70 | Unverified badge; switch "Use the Cursor SDK for coding sessions"; Sign in with Cursor (polls login every 1.5 s, line 20); Sign out | plugin **off** (cursor-engine/index.ts:44) | plugin switch via `api.setPluginEnabled` (CursorCard.tsx:53) | `cursorSdkStatus` |
| 9h | **Other agents** card (`models.acp-agents`) | D/plugins/acp-engine/AcpSettings.tsx:63-127 | per agent: Use switch, Remove; "Browse agents" registry (line 83), preset select plus Custom command, Add agent (max 12, line 119), Check again | none configured; plugin on (acp-engine/index.ts:57) | acp agent list (S/plugins/acp-engine/agents.ts) | `findBinary` for "Ready to start / Not installed" |
| 10 | **Coding CLIs** section (`models.cli-updates`) | D/pages/SettingsCliUpdates.tsx:16-58 | one row per CLI (Claude Code, Codex, Cursor, Grok, Antigravity): version, "Update now" / "Copy update command" / "Show command" / "Set up", advisory label (Limited support / Unsupported / Incompatible), Check now, Update all, log pane with Cancel | n/a | n/a | `ProviderUpdates` (S/plugins/providerupdates/service.ts) |
| 10a | Check for CLI updates (`models.cli-update-checks`) | SettingsCliUpdates.tsx:50-52 | switch; off sends nothing to the network | on (P/index.ts:739) | settings.`providerUpdateChecks` | providerupdates/index.ts:60,64; scope `mac` |
| 10b | Update coding CLIs automatically (`models.cli-auto-update`) | SettingsCliUpdates.tsx:53-55 | switch, disabled while checks are off | off (P/index.ts:740) | settings.`autoUpdateProviders` | `svc.autoUpdate` (service.ts:109-119): installs a release a day old, only while no Bot or session works, retry after a day |
| 11 | **Spending** section | D/pages/SettingsSpending.tsx:24-47 | See usage (opens the Usage view); Daily limit all Bots, Daily limit each Bot (No limit, $5, $10, $25, $50, $100 plus the current value); Stop at the limit switch | $20 total, $5 per Bot, hard stop on, ntfy on (P/index.ts:670) | settings.`budget` | `ctx.usage.check` (budget enforcement) |

### 1.2 Other pages that configure models or engines

| Control | Where | Options | Default | Storage / readers |
|---|---|---|---|---|
| **Thinking effort** (`models.effort`) | Settings > Advanced, Models section; SettingsAdvanced.tsx:59-72 (Settings.tsx:192) | Low / Medium / High | medium (P/index.ts:691) | settings.`effort` |
| **Capability engines** (slots: sandbox, browser, memory, search, transcriber, notify, credential-store, retrieval, local-exec, browser-logins, secure-approval, audio-capture, local-runtime; SLOT_IDS P/index.ts:2914) | Settings > Advanced; SettingsEngines.tsx:13-26 (`visibleSlots` capabilities.ts:37) | per slot: Auto or one provider; each provider pill Ready / Needs setup / Error / Not installed / Not on this platform (capabilities.ts:9-15) | `capabilities: {}` = Auto (P/index.ts:802) | settings.`capabilities`, `PUT /api/capabilities/:slot`; per Bot override via BotEngines (BotEditor.tsx:53-78, Dev mode only, line ~511). The local-runtime slot is the same value row 8 writes |
| **Model details** (`models.model-details`) | Dev mode > Engines; SettingsAdvanced.tsx:75-83 -> components/ModelDetails.tsx | context window, can read images, reasoning effort, price in/out, per model; blank = detected | `modelOverrides: {}` (P/index.ts:827) | settings.`modelOverrides` (S/settings.ts:57-60), read by `capsOf` (S/providers/caps.ts) |
| **Agent loop** (`limits.persistence`, `limits.concierge`) | Dev mode > Tuning; SettingsAdvanced.tsx:201-229 | Persistence: PERSISTENCE list; Concierge routing: Off / Suggest only / Auto | persistence `high` (P/index.ts:640); concierge `auto` (P/index.ts:554) | settings.`loop.persistence`, `crew.concierge` |
| **Per provider caps / per feature caps** (`usage.cap-provider`, `usage.cap-feature`) | Dev mode > Tuning; D/pages/Usage.tsx:306-318 `DevCaps` | USD per provider id and per `BUDGET_FEATURES` (chat, routines, tasks, heartbeat, agents, claude-code, background; P/index.ts:644) | `{}` (P/index.ts:670) | settings.`budget.perProvider`, `perFeature` |
| **Usage details, model prices, aliases, filter, retention, outside quota sources, reset credits** | Models > See usage; Usage.tsx; registry P/settings-registry.ts:296-306 | per row | usageConfig defaults | settings.`usageConfig`, `usageSources` |
| **Bot editor: Model** (`models.per-bot`) | D/components/BotEditor.tsx:502, `ModelField` | "Use default" plus every connected model | `''` (Bot has none) | Bot.`model`; read by `modelFor` (S/settings.ts:593-598) |
| **Bot editor: Coding engine** (`models.per-bot-coding-engine`) | BotEditor.tsx:503 | "Use default" plus the six engines | `''` | Bot.`codingEngine` (S/agents.ts:77,110; P/index.ts:863); owner-only field (S/http.ts:41,86) |
| **Bot editor: Coding model** (`models.per-bot-coding-model`) | BotEditor.tsx:504 | "Engine default" plus that engine's model list from the New tab's engine list (`startEngines`, BotEditor.tsx:191-193); disabled until an engine is picked | `''` | Bot.`codingModel` (S/agents.ts:78,111; P/index.ts:865); read by claudemodel.ts:14, codex-cli/query.ts:371, cursor-cli/query.ts:120, grok-cli/query.ts:130 |
| **Bot editor: Spending tab** | BotEditor.tsx:157-170 | read-only: today's spend and the global per-Bot cap; says to change it in Models > Spending | n/a | n/a |
| **Onboarding step 2 "Connect a model"** | D/components/onboarding/Connect.tsx:14-87 | rows Claude plan, ChatGPT plan; "Do this later" | n/a | same endpoints as 7a and 7c; Continue is disabled until one route is on (line 83) |
| **Onboarding Coding agents dialog** | D/components/onboarding/CodingAgents.tsx:13-69, CodingAgentsMore.tsx:10-50 | per agent: Install (copy command), Sign in (device-code flow), Paste the code; Set up all; plus Antigravity and "other agents found on this Mac" | n/a | `profilesApi`, `api.detectedAgents()` |

### 1.3 What the server tells the UI about each route (`GET /api/providers`)

`allProviders` (S/providers/keys.ts:69-75) returns five `ProviderInfo` rows: `openai` (name "ChatGPT"), `local`, `claude-cli` ("Claude plan"), `cursor`, `grok` (names at keys.ts:11,28-31). Each row has `connected`, `models[]`, and when not connected an `unavailable[]` list whose reason strings say what to do (CLI_WHY keys.ts:18; Cursor/Grok keys.ts:29-30,39). The picker draws those reasons on disabled rows. `usableModels` (keys.ts:63-68) = plan models plus any connected provider's models. Models come from:

- Claude plan: three fixed ids (`CLI_MODELS` keys.ts:17). No list call.
- ChatGPT: `planModels` (chatgpt/session.ts:121-137) lists through the login, filtered by `isChatModel`; cached 10 min, 30 s after an error (line 123).
- Local: `listedLocal` (local/index.ts:143-152), from every running server.
- Cursor, Grok: the CLI's own `models` output through the coding-engine status cache (keys.ts:34-41).

## 2. How a route gets connected today, and what is detected by itself

### 2.1 Step by step, per route

| Route | Steps the owner does | What the app does by itself |
|---|---|---|
| **Claude plan** | 1. Install Claude Code (link, ClaudePlan.tsx:43). 2. Sign in: in-app `claude auth login` (ClaudeSignIn; routes claude-plan/index.ts:49-70) or in a terminal. 3. Press **Use my Claude plan** (ClaudePlan.tsx:58; `PUT /api/claude-plan/config {enabled:true}` index.ts:72-78). Owner only. | Reads `claude auth status --json` and `claude --version` (status.ts:114-129); computes state not_installed / signed_out / expired / signed_in (status.ts:131-136); usage windows through a stream-json `get_usage` call (status.ts:72-93). The CLI is run from the installed binary first (status.ts:13). **Signed in is not enough: with `enabled:false` the route stays "Not connected"** (state.ts:25) and its models show as unavailable with "Turn on Claude plan" (keys.ts:18,54) |
| **ChatGPT plan** | Press Sign in with ChatGPT (SettingsAdvanced.tsx:134; `api.connectApp('chatgpt', {step:'start'})`), finish in the browser, or paste the callback URL when the server has no browser (chatgpt/index.ts:32-37). Token sharing must be on in ChatGPT's own settings, else state "needs_connection" (chatgpt/index.ts:18-20) | Writes the status flag; lists models through the login (session.ts:121-137) |
| **Local server** | Start Ollama, llama.cpp, LM Studio, MLX or LiteLLM yourself. For anything else pick "Other server" and type its address (SettingsAdvanced.tsx:181-186) | Probes fixed ports (runtime.ts:17: Ollama 11434, llama.cpp 8080, LM Studio 1234, MLX 8080 (told apart from llama.cpp by `/props`, runtime.ts:45-49), LiteLLM 4000) with a 400 ms timeout (runtime.ts:51). Lists their models, reads context windows (runtime.ts:107-141). No click needed |
| **Cursor / Grok chat** | Install the CLI, run `cursor-agent login` / `grok login` in Terminal (keys.ts:29-30). Plugin switch is on by default | `cursorStatus`/`grokStatus` read `--version`, `status`, `models` (cursor-cli/status.ts:31-45). Models appear in the picker only when state is ready (keys.ts:38) |
| **Codex / Claude Code / Cursor CLI / Grok / Other agent as a coding engine** | Install and sign in (copy a command from the CLI row or onboarding); pick the default engine (9a) or a per-Bot engine | `engineViews` (claude-code/ownerstart.ts:73-100) asks each engine's `status()` with a hard time limit (`within`, line 61-63; a hung CLI reads as not ready). Used by the New tab and by `list_engines` |
| **Antigravity / other ACP agents** | Set up the CLI from Coding CLIs ("Set up") or onboarding; add it under Other agents | `/api/provider-updates/detected` scans PATH for known agents, onboarding only (providerupdates/index.ts:82) |

### 2.2 Detection matrix: what, when, how long it is cached

| Thing detected | Trigger | Cache / cadence | Evidence |
|---|---|---|---|
| Local servers running, their models, window sizes | local plugin `start` polls every 30 s; every `/api/providers` read; `/api/local-runtimes` (Models page open) refreshes all six | 30 s model cache (`listedLocal` local/index.ts:145); probe timeout 400 ms (runtime.ts:51), model list 3 s (runtime.ts:61) | local/index.ts:189-195, 202-206 |
| Local server installed | Ollama: file in /opt/homebrew/bin, /usr/local/bin, /usr/bin (runtime.ts:19,88); LM Studio: `/Applications/LM Studio.app` (runtime.ts:92); llama.cpp via `llamaInfo()`; Other server: installed = an address is saved | with the probe | runtime.ts:67-94 |
| Claude CLI installed / signed in / plan name / version | first read of `/api/claude-plan/status` (card open) or provider list; `/health` uses `cachedStatus` and never waits | 60 s TTL, stale served while refreshing, waits if older than 5 min (status.ts:32-33,144-155); the card re-reads every 60 s while visible (ClaudePlan.tsx:26-29) | claude-plan/status.ts |
| Claude sign-in "expired" | only when a run reports an auth failure (`noteAuth`, status.ts:36-41); the CLI cannot be asked whether a token is good | n/a | status.ts:36-41 |
| ChatGPT connected / sharing | on sign-in, on a failed call (`markNeedsSignIn` session.ts:201) | flag file, models 10 min | chatgpt/session.ts |
| Codex installed, signed in, plan, models, usage windows | first read of `GET codex status`; Codex card re-reads every 60 s while visible (CodexSettings.tsx:21-24) | 60 s TTL, 5 min hard (codex-cli/status.ts:11-12,79-82); spawns a short `codex app-server`, makes no model call (status.ts:18-41) | codex-cli/status.ts |
| Cursor / Grok installed, signed in, models | first read of the card, the picker, or the New tab | 60 s TTL (cursor-cli/status.ts:9,51-58) | cursor-cli/status.ts |
| Coding-engine readiness for the New tab | New tab / Bot editor open (`revalidateStartCoding`, BotEditor.tsx:194) | the Claude Code model list is cached 10 min (ownerstart.ts:136 comment); fingerprint check refreshes when a binary changes (engines.ts:30-31) | ownerstart.ts |
| CLI versions and latest versions | first tick 60 s after server start, then every 6 h (providerupdates/index.ts:72-74); "Check now" forces; service freshness 6 h (service.ts:6) | skipped when `providerUpdateChecks` is off or the server is sealed offline (index.ts:64,72) | providerupdates/index.ts, service.ts |
| CLI compatibility advisories | bundled manifest (manifest.ts, updated 2026-12-20: claude min 2.0.0, codex min 0.150.0, cursor min 2025.10.1, grok min 2.0.0) plus a copy fetched from the repo on the same tick (index.ts:24,63-70) | 6 h | providerupdates/ |
| Other agents on PATH | onboarding only | on dialog open | providerupdates/index.ts:82 |
| "Is any model route connected" (health row "No model is connected", onboarding "detected.models") | health check and onboarding status | on every call, from flags; no I/O | onboarding/models.ts:6-9, onboarding/index.ts:42, health/check.ts:59 (names only Claude plan and ChatGPT) |

Not detected anywhere today: API keys in the environment (the env path was removed with pasted keys), models in other tools' folders, remote Ollama on another host, a second Claude or ChatGPT account.

### 2.3 What "connected" means differently in different places

- Picker and `usableModels`: any `pays==='plan'` model, or a provider with `connected` (keys.ts:66).
- Onboarding, health: ChatGPT connected with sharing, or Claude plan **enabled** (onboarding/models.ts:8). A running local server, Cursor and Grok do not count at 68a506a21 (MA-1 fixes this, section 4).
- Default model: stored `claude-cli:claude-opus-5-5` even when no Claude route is on (settings.ts `globalModel`; MA-1 adds a read-time fallback).

## 3. Orchestration layer settings today

"Orchestration layer" here = the Bot that plans and delegates: the Bot's own loop, the `code` tool, `delegate_task` from a coding session, crews and missions, workflows, routines.

### 3.1 Which model plans

| Question | Answer | Where set | Default |
|---|---|---|---|
| Model for a Bot's chat turn | Per-turn override (workflows and mission steps use `setTurnModel`, S/settings.ts:621, workflows/agent.ts:89, missions/runner.ts:171), else Bot.`model`, else settings.`model` (`modelFor` S/settings.ts:593-598) | Settings > Models > Main model; Bot editor > Model | `claude-cli:claude-opus-5-5` (P/index.ts:48) |
| Model for background jobs (titles, activity line, safety/auto-approval review, memory, routing, workers) | `lowModel` (S/settings.ts:611-617): stored `reviewerModel` if not `'auto'`, else the low tier of the Bot's provider (`tierModel` models.ts:79-95), or a local model when that provider cannot run and a local server is up (`lowFallback` local/index.ts:197) | Settings > Models > Background model | Automatic |
| Model for routines, heartbeats, wakes when the Bot is on the Claude plan | `unattendedAgent` (providers/background.ts:12-21): a Bot on the Claude plan runs unattended work on the Background model **only if the owner picked one**; Automatic never switches; else the run throws "needs an unattended model" and a notice carries a picker (routines/triggers.ts:405,497) | Background model | Automatic = no switch |
| Reasoning effort | settings.`effort` Low/Medium/High, Dev/Advanced page | Settings > Advanced | medium |
| Per-Bot ambition ("plans real tasks, aims higher") | Bot.`ambition` | Bot editor (BotEditor.tsx:505) | high |

### 3.2 Which engine and model delegated work uses

There are two delegation paths.

**A. A Bot starts a coding session (`code` tool, S/plugins/claude-code/tools.ts:289).**
- Engine: tool argument `engine`, else `pickEngine` (tools.ts:350-352): Bot.`codingEngine`, else the global default engine (kv), else Claude Code. A natural-language "use codex" in the prompt also fills it (`readIntent`, tools.ts:211-216).
- Model: argument `model` ("opus", "sonnet", a model id) or the words in the prompt; else the engine's own default (tools.ts:303). Bot.`codingModel` is used by the Codex, Cursor and Grok query code as the second choice, then the Bot's chat model (codex-cli/query.ts:371, cursor-cli/query.ts:120, grok-cli/query.ts:130). Claude Code reads it in claudemodel.ts:14.
- Effort: argument `effort` (tools.ts:304).
- Approval: the start is one owner card in every mode when the engine's agent decides its own asks (`AGENT_DECIDES`, tools.ts:121-122, 258, 437). Otherwise the Bot's permission step applies.
- Machine: argument `machine`, else where the repo lives (tools.ts:296-298).
- Free-memory refusal: below 20% free memory a start is refused with a retry message (runner.ts:1243 `LOW_MEMORY_PCT = 20`; tools.ts:445,477).

**B. A coding session's own agent starts helpers (`delegate_task`, S/plugins/claude-code/delegate.ts).**
- Tools: `list_engines, delegate_task, continue_on_machine, task_status, task_send, task_cancel` plus four schedule tools (delegate.ts:33). Reads (`list_engines`, `task_status`, `list_scheduled_tasks`) need no card (delegate.ts:38). The schedule tools are offered only while settings.`agentSchedules` is on (delegate.ts:45; default false P/index.ts:813).
- Arguments: `task` (the brief, max 20,000 chars, delegate.ts:41), `title`, `engine`, `model`, `effort` (low..max), `machine` (a computer id or `auto`), `outputSchema` (delegate.ts:49-51).
- Engine default: `pickEngine(ctx, parent.agentId)` (delegate.ts:115), the same chain as A. A model not in the engine's list is refused (delegate.ts:138).
- Inheritance: a helper is "never broader than its parent": same Bot, repo, participants, start mode, taint (delegate.ts:164-165). It starts from the parent's last commit (delegate.ts:154-155).
- Depth: one level; a helper cannot delegate (`canOrchestrate` delegate.ts:76). An outside agent's session cannot orchestrate.
- Approval: an engine whose agent decides its own asks gets a card in every mode, Skip does not waive it (delegate.ts:142-150). Other engines use the session's normal permission pipeline (delegate.ts:31).

### 3.3 Concurrency, approvals, budgets, review, retries: every setting, where it is set, default

Legend for "set": **App** = settings blob (global), **Bot** = Bot record, **Task** = per call or per object, **Code** = constant, no UI.

| Area | Setting | Value / default | Set where | UI today | Evidence |
|---|---|---|---|---|---|
| Concurrency | Live helpers per coding session | 4 | Code (`LIMIT.children`) | none | delegate.ts:40,127 |
| | Helpers per session over its lifetime | 16 | Code | none | delegate.ts:40,125 |
| | `delegate_task` calls per session per minute | 30 | Code | none | delegate.ts:40 |
| | Wait cap for `task_status wait` | default 300 s, max 540 s | Code (`WAIT`) | none | claude-code/tools.ts:169 |
| | In-app subagents (`task` tool) at once | 4 | App `loop.subagentMaxConcurrent`, range 1-10 | **none** | P/index.ts:638, settings.ts:244, tools/task.ts:50 |
| | Subagent max rounds | 30 | App `loop.subagentMaxRounds`, 1-100 | **none** | P/index.ts:639, settings.ts:245, loop.ts:1559 |
| | Bot max tool rounds per turn | 60 | App `loop.maxRounds`, 1-200 | **none** (the Agent loop section says round brakes "are fixed in code", SettingsAdvanced.tsx:200) | P/index.ts:632, settings.ts:237, loop.ts:1559,1588 |
| | Job stall wake | 10 min | App `loop.jobStallMin`, 1-240 | **none** | P/index.ts:641, settings.ts:247, tasks.ts:187, proactive/index.ts:40 |
| | Mission steps running at once | 2 | Code (`tuning.parallel`) | none | missions/runner.ts:20,310 |
| | Workflow runs of one workflow at once | per workflow definition `concurrency` (none by default); named pools with limits; later runs queue | Task (workflow code) | none | workflows/engine.ts:77,187-189, pools.ts |
| | Coding sessions running at once on a Mac | no cap; only the 20% free-memory refusal | Code | none | runner.ts:1243,1262 |
| Approvals | Autonomy level: Ask first / Auto (review, then act) / Act on its own | `high` ("Act on its own") | App `autonomy`, with presets that write `assistant.decide`, `autoReview.isEnabled`, `approvalModes` (P/index.ts:507-511,519-521) | Settings > Safety (SettingsSafety.tsx:130-131) | P/index.ts:797-799 |
| | Per-surface modes, danger list, trusted domains, allow and block rules | `DEFAULT_APPROVAL_MODES`, `DEFAULT_ASSISTANT = {decide:true, danger: all}` | App | Safety > Approval tuning (SettingsSafety.tsx:154-244) | P/index.ts:498 |
| | Per-Bot step, Skip permissions, auto mode, allowed tools | Bot override of the app level | Bot (`autonomy`, `skipPermissions`, `autoMode`, `allowTools`; owner-only fields S/http.ts:41) | Bot editor `BotPermissions` (BotEditor.tsx:107) | P/index.ts:529-538 |
| | A coding start on an engine that decides its own asks | one owner card, every mode | Code | none | tools.ts:121-122; delegate.ts:142 |
| | Schedule tools in `delegate_task` host | off | App `agentSchedules` | Settings (plugin page) | P/index.ts:427,813; delegate.ts:45 |
| | Gate scripts for routines | off | App `routineGateScripts` | Settings > Advanced hint at routines/index.ts:36 | P/index.ts:812 |
| Budgets | Daily USD, all Bots | $20 | App `budget.dailyUsdTotal` | Models > Spending | P/index.ts:670; SettingsSpending.tsx:37 |
| | Daily USD, each Bot | $5 | App `budget.dailyUsdPerBot` | Models > Spending (global; the Bot editor only shows it) | SettingsSpending.tsx:40; BotEditor.tsx:157-170 |
| | Stop at the limit | on | App `budget.hardStop` | Models > Spending | SettingsSpending.tsx:43 |
| | Per provider / per feature caps | `{}` | App | Dev mode > Tuning (`DevCaps`) | Usage.tsx:306 |
| | The note that today the caps count nothing, since every route is a plan or local ($0 per call) | n/a | n/a | shown at SettingsSpending.tsx:33 | n/a |
| | Crew: most one crew thread may spend per owner message | $1 | App `crew.costCapUsd`, 0.01-1000 | **none** | P/index.ts:554; settings.ts:233; crew/room.ts:153 |
| | Crew: Bot-started floors per crew per hour / all crews per hour | $1 / $3 | App `crew.botHourlyUsd`, `botGlobalHourlyUsd` | **none** | P/index.ts:554; room.ts:155-156 |
| | Mission budget | $5 total, $2 per day | Task: per mission (create body `budget`; patch while paused or needs-you) | mission view shows state; budget raise via `missionPatch` | protocol/missions.ts:142; missions/runner.ts:266-272,499,536 |
| | Routine run budget | the Bot's daily caps; a capped run is "skipped (budget)" | App + Bot | none per routine | routines/triggers.ts:272,441 |
| Review policy | Concierge routing (does the main Bot hand a request to a Bot or crew) | `auto` ("→ Asked Budget" card) | App `crew.concierge`: Off / Suggest only / Auto | Dev mode > Tuning (SettingsAdvanced.tsx:217-226) | P/index.ts:554 |
| | Mission step review | a step with effects (send, spend, delete) and every final step defaults to owner review; the owner approves or asks for changes | Task: per step `review`, `effects` | mission view | missions/plan.ts:94; runner.ts:434, 560-575 |
| | Mission plan review | the lead's plan waits for the owner; an elevated step mode (auto-accept edits, full access) takes effect only if the owner grants it on the plan card | Task | plan card | missions/plan.ts:79; protocol/missions.ts:15-47; runner.ts:546,581-587 |
| | Mission replans | 5 per day, 2 per step | Code (`tuning`) | none | runner.ts:20 |
| | Workflow steps | read-only steps refuse changing tools; Skip permissions never covers an unattended step | Task: `mode` per step | none | workflows/agent.ts:60,155-161 |
| | Coding session result handling | helper's result comes back as a message; `outputSchema` makes it typed `output` | Task | none | delegate.ts:49-51,173 |
| Retries | Persistence: how hard a Bot tries other routes before giving up | `high` | App `loop.persistence` | Dev mode > Tuning (SettingsAdvanced.tsx:206-215) | P/index.ts:640 |
| | Mission step retry | one retry, then failed; the owner can "try again" (attempts reset) | Code | none | runner.ts:186-196,625 |
| | Mission auto-resume ladder | 5, 20, 80 minutes | Code; on/off per mission (`autoResume`) | toggle per mission (`missionPatch`) | protocol/missions.ts:144; runner.ts:262,326-335 |
| | Mission step timeout | per step `timeoutMin` | Task | none | runner.ts:337-344 |
| | Workflow step timeout | 120 min default, 1-1440 per step | Code default plus Task `timeoutMin` | none | workflows/agent.ts:21,92 |
| | Workflow `onEnd` handler retries | three after a normal end, four after a cancel | Code | none | workflows/engine.ts:13 |
| | Coding limit recovery | resume at reset | App `codeLimitRecovery` | Models > Coding engine | P/index.ts:789; runner.ts:750 |
| | Routine run wall clock | fixed per isolated run | Code | none | routines/triggers.ts:25 |
| Routine / workflow targets | A routine can run a coding session instead of the Bot | `code: {repoId, engine?, model?, effort?, destination: new/continue/fresh, send, settle}` | Task: per routine | Routines page | routines/index.ts:24-27 |
| | A workflow `agent()` step can set model, timeout, environment, mode | per call | Task | none | workflows/agent.ts:59-60,89,92 |
| | A mission step can set model, workspace, base ref, timeout | per step | Task | none | missions/runner.ts:171; plan.ts:84-90 |

### 3.4 Where the orchestration settings live today (the scatter, for the "one place" ask)

1. Settings > Models: Main model, Background model, Coding engine card, Spending.
2. Settings > Safety: autonomy level, approval tuning.
3. Settings > Advanced (always visible): Thinking effort; Capability engines.
4. Dev mode > Tuning: Persistence, Concierge routing, per provider and per feature caps, context, system prompt.
5. Dev mode > Engines: Model details, plugin catalog.
6. Per Bot (Bot editor): Model, Coding engine, Coding model, Ambition, Permissions, Engines (Dev mode), Proactivity (heartbeat), Routines.
7. Per object: mission (budget, auto-resume), routine (code target), workflow definition (concurrency), `delegate_task` call (engine, model, effort, machine).
8. Nowhere: loop rounds, subagent counts, job stall, crew caps, helper limits, mission parallelism and retries (API-only or code constants).

## 4. In-flight packages that change any of this

Source: `audit-1219/recovery/PACKAGES-R1.md` and the `PKGS` list in `audit-1219/recovery/workflows/resume-r1.js:20-122`. `git rev-parse origin/build` = 68a506a21 at the time of reading, so `origin/build..branch` shows each branch's own commits (stacked branches also list their dependencies').

### 4.1 Model agnostic (PACKAGES-R1.md:268-327)

| Pkg | Branch | State | What it changes that matters here |
|---|---|---|---|
| MA-1 any route works | feat/ma-1-any-route (2 commits: 2a38a056b, 79b33580c) | built | `hasModelRoute` becomes "any connected route" through a 20 s cached `allProviders` (onboarding/models.ts, branch); onboarding `start` refreshes it every 20 s and on `onProvidersChanged` (onboarding/index.ts, branch); `SettingsStore.routeFallback` plus `globalModel` read-time fallback: an untouched default model resolves to the first connected route (ChatGPT, local, Cursor, Grok) while the Claude plan is off, nothing stored (settings.ts and keys.ts `firstUsableModel`, branch); onboarding Connect gets a `local` route and hint rows for Cursor and Grok (connectLogic.ts, branch). Health text is changed in health/check.ts. **Does not change the Models page.** |
| MA-2 hosted "Other server" | feat/ma-2-other-server (4 commits) | built, 3 rounds | `LocalBackends` form (SettingsAdvanced.tsx, branch): a **Preset** select (OpenRouter, Gemini, DeepSeek, Groq, Together, Custom; new `lib/hostedPresets.ts`), address, **API key** field (sealed, shows "Key saved, ends in xxxx"), **Model ids** field merged with listed ones. Server: Bearer on model-list and probe requests, base used as typed, key only for its own origin, hand-typed ids (`cleanModelIds`, max 50) (local/index.ts, runtime.ts, branch). One endpoint only: the "no list of endpoints, no new provider plugin" cut stays (PACKAGES-R1.md:294) |
| MA-3 capabilities from data | feat/ma-3-caps (7 commits; includes BC-1 and MA-1) | built | `ModelOverride` gains tools, documents, parallelTools, imageResults, structuredOutput (P/index.ts:94, settings.ts:57-60, branch); `ModelCapsInfo` gains `visionKnown`, `imageResults`, `structuredOutput` and per-field `from` source; `GET /api/providers/caps` without `model` returns a row per usable model (providers/index.ts, branch); `ModelDetails.tsx` becomes seven tri-state rows ("Detected / Yes / No"); capability chips in the composer model picker (`lib/capChips.ts`, ComposerModel.tsx). The "Test this model" button (Dev mode, never automatic) is not in the diff stat |
| MA-4 tool lists follow capability | none | spec only | adds `ToolDef.requires`, a filter in `snapshot.ts`, an owner notice when an image is dropped, a web-search hint (model-agnostic.md:157-187). Touches Health and Settings text only |
| MA-5 background work on any model | none | spec only | rewrites `tierModel` to read the provider's listed models and pick the cheapest priced one (models.ts), makes `lowFallback` offer a local model to a Claude-plan Bot when the plan is off, JSON-in-prompt review for models without structured output, Health shows which model helpers use (model-agnostic.md:189-217). **This is the one that changes what "Background model: Automatic" means** |
| MA-6 small windows | none | spec only | image budget by window, page-map budget, earlier tool search for small windows (model-agnostic.md:219-242). No Settings control |

### 4.2 General purpose by default (PACKAGES-R1.md:395-454)

| Pkg | Branch | State | Effect |
|---|---|---|---|
| GP-2 new Bots start general | feat/gp-2-general-default (7 commits; includes QF-E2) | built | adds a manifest flag `optIn`; `defaultOn` returns false for it; six plugins opt in: claude-code, codex-cli, cursor-cli, grok-cli, acp-engine, code-mcp (one added line each in their `index.ts`); `registry.ts`, `scope.ts`, `agents/index.ts` change. Existing Bots are untouched. **Effect on this inventory:** a new Bot has no coding tools until the owner turns coding on, so `code`, `delegate_task` and the coding-engine settings do not apply to a new general Bot. The owner-facing "Make Tabby general" toast is GP-6b's |
| GP-5 PRs and Issues in the coding place | feat/gp-5-prs-in-coding (6 commits, "wip-gp5" last; includes GP-1) | WIP | no model, provider or orchestration setting. Edits tab scopes, palettes, menus (tabScope.ts, appMenu.ts, issues and pulls palettes) |
| GP-1, GP-3, GP-4, GP-6a/b, GP-7, GP-8 | gp-1, gp-3 exist; gp-4, gp-6a, gp-6b, gp-7, gp-8 have no branch | n/a | coding-surface hiding and prompt/tool gating; no model settings. GP-3 gates the `code_pr` tool and adds a prompt hint "coding is off" |

### 4.3 Other packages that touch these files

| Pkg | Branch | Files in this inventory | What |
|---|---|---|---|
| TAB-2 | feat/tab-2-server-hooks (7 commits, stacked on QF-I) | providers/openai.ts, fireworks.ts, wire.ts, router.ts; local/complete.ts (new); codex-cli/query.ts, usage.ts | a one-shot `complete()` on the model clients plus `SILENT_BUDGET_SOURCES`; no settings UI yet |
| TAB-6 (design, no branch) | feat/tab-6-settings | a "Completion model" Combobox listing every configured model with Fast / Slow / Not supported / This computer / Your server / Hosted badges and a reason, plus a daily cap (default $1), on the Chat page (tab-complete.md sections 6 and 10). It reads `GET /api/complete/models` over `providers/registry.ts` and `models.ts`. **This is a second per-model state list**, and a candidate to share one provider-state component with a unified Models page |
| NM-D1, NM-A2, NM-S1 | native-mac-nm-d1 / -a2 / -s1 | pages/Settings.tsx; settings-registry.ts; protocol/index.ts; settings.ts | NM-D1 renames the quit switch and flips `warnBeforeQuit` default to `=== true` (Settings.tsx, branch). Unrelated rows, but they edit the same file, registry and protocol blob: conflicts expected with any new Models section. PACKAGES-R1.md:545 says to keep every side's rows |
| QF-M | fix/qa-qf-m | claude-code/delegate.ts, missions/runner.ts, missions/workspace.ts, protocol/index.ts | one call added to the `delegate_task` schedule path (`scheduleCall(..., signal)`), a mission workspace check (`workspaceProblem`), a `projectScriptHashes` field. No setting for the limits above |
| BH-3 | fix/build-health-3 | claude-code/delegatemachine.ts | error text points to `SETTINGS_PATHS.codingAgents` instead of "Settings > Coding" |
| QF-A | fix/qa-qf-a | claude-code/policy.ts, botcomputer/policy.ts | approval policy fixes (the policy file behind the `code` and `delegate_task` cards) |
| QF-I | fix/qa-qf-i | codex-cli/query.ts, usage.ts | Codex model id recorded as `openai:codex`; usage fixes |
| BG-DL | fix/bg-desktop-logic | protocol/settings-registry.ts | test baseline fixes for registry rows |
| LG-RAIL / LG-TABS | feat/lg-rail, feat/lg-tabs | Settings entry point in the rail foot (LGR-7, PACKAGES-R1.md:216) | moves where Settings opens from; no models content. LGR-7 must merge after GP-5 |
| INT-5a/5b | no branch | a new Settings > Integrations page | adds a page to `SETTINGS_PAGES`; a unified Models or Providers page would also add one, so both go through `nav.ts` and `settings-registry.ts` |
| BC-1 | feat/bc-1-vision-screen (1 commit, inside MA-3) | computer/index.ts | gates the `computer` tool on `capsOf(model).vision` instead of the provider name |
| BC-2..BC-6 | bc-2, bc-3 exist | computer tool | Bot computer control; no settings here except BC-6's drive grant and action cap (owner-opened) |

Packages with no branch yet that the owner's ask would touch: MA-4, MA-5, MA-6, GP-4, GP-6a, GP-6b, GP-7, GP-8, INT-3a to INT-8, TAB-2b to TAB-10, NM-S2 and later.

### 4.4 Overlap map for the new work

Files a "unified Models page plus auto-connect plus orchestration settings" package would edit, and who else is editing them:

| File | Also edited by |
|---|---|
| D/pages/Settings.tsx (Models page composition, line 178) | NM-D1, NM-S1, NM-A2, TAB-6 (a Chat-page place), INT-5a/5b (new page), LG-RAIL |
| D/pages/SettingsAdvanced.tsx (`ModelDefaults`, `ProvidersSec`, `LocalBackends`) | MA-2 (hosted form) |
| D/components/ModelDetails.tsx, ModelSelect.tsx, ComposerModel.tsx | MA-3 |
| D/components/onboarding/Connect.tsx, connectLogic.ts | MA-1, MA-3 (both) |
| S/providers/keys.ts (`allProviders`, `providerInfo`) | MA-1, MA-3, MA-2 (via `noteModels`) |
| S/plugins/onboarding/models.ts (`hasModelRoute`, route cache) | MA-1, MA-3 |
| S/plugins/local/index.ts, runtime.ts | MA-2, MA-3, TAB-2 (`complete.ts` sibling) |
| S/settings.ts (`globalModel`, `lowModel`, zod schema) | MA-1, MA-3, MA-5, NM-D1 |
| P/index.ts and P/settings-registry.ts | nearly every branch (QF-C1, QF-F1, QF-F2, QF-E2, INT-1, INT-2, GP-2, NM-*, MA-3, QF-M) |
| S/plugins/claude-code/delegate.ts | QF-M |
| S/plugins/missions/runner.ts | QF-M |

## 5. Facts the design will have to deal with

These are observations, not recommendations.

1. The Models page has no single list of "sources". The state of a route is split over a ChatGPT card, a Claude plan card, one select for local servers, four to six cards inside a collapsed section, and a CLI-versions section. T3's Providers section is one list of cards with a status dot, version, account, enable switch and "Checked <time>" per provider (t3-settings.md section 3.1).
2. Each Tabs card polls differently (Claude plan 60 s while visible, Codex 60 s while visible, Cursor/Grok/Cursor SDK only on mount or button, local 30 s on the server, CLI versions every 6 h). There is no common "Checked <time>" or refresh-all.
3. The data to build one list already exists: `GET /api/providers` returns connected state, models and "why not" strings for five routes (keys.ts:69-75). It lacks: a per-route version, signed-in account, and last-checked time; ACP agents and Antigravity; the six local runtimes (they come from `/api/local-runtimes`); CLI versions (from `/api/provider-updates`). Coding-engine readiness is a third list (the New tab's engine list, `tabApi.engines()` in CodingEngine.tsx:18, built from `engineViews` ownerstart.ts:100).
4. Auto-connect gaps, in order of effort:
   - Claude plan: signed in but `enabled:false` never connects on its own (status.ts:17-23). Turning it on is an owner action by design (`denyNonOwner`, claude-plan/index.ts:73: "turning on a billing route is the owner's call"). The onboarding step does enable it with one click (Connect.tsx:49).
   - ChatGPT: always a browser sign-in.
   - Local: already automatic.
   - Cursor, Grok, Codex: probed on first read only; the plugin switches are already on by default.
   - ACP agents and Antigravity: detection exists on the server (`/api/provider-updates/detected`) and is used only by onboarding.
   - Probing at server start for installed CLIs and versions does not happen except the 60 s version tick when update checks are on.
5. State vocabulary differs per card: Claude plan "Connected / Sign-in expired / Not connected"; ChatGPT "Connected / Not connected"; Codex, Cursor, Grok "Ready / Not installed / Not signed in / Problem"; ACP "Ready to start / Not installed"; capability slots "Ready / Needs setup / Error / Not installed / Not on this platform" (capabilities.ts:9-15). A shared component would need one mapping.
6. The orchestration limits that have a zod range but no control: `loop.maxRounds` 1-200, `loop.subagentMaxConcurrent` 1-10, `loop.subagentMaxRounds` 1-100, `loop.jobStallMin` 1-240, `crew.costCapUsd`, `botHourlyUsd`, `botGlobalHourlyUsd` 0.01-1000 (S/settings.ts:233-247). The `delegate_task` limits (4, 16, 30) and the mission knobs (parallel 2, replans 5 a day and 2 a step, retry once, ladder 5/20/80) are constants.
7. `Spending` caps count dollars of per-token billing, and every route is a plan or local, so they stop nothing today (SettingsSpending.tsx:33). A budget row for orchestration would count nothing either until a billed route exists (MA-2's hosted "Other server" is the first that could).
8. The default engine and the Bot's coding engine can silently disagree with what is installed: `pickEngine` throws when the chosen engine is unavailable and never falls back (engines.ts:68-76). A picker that shows only ready engines would change this.
9. The default model can be a route that is off: stored default is Claude Opus whether or not the Claude plan is on. MA-1's read-time fallback handles the first chat only; the Models page still shows "Your main model is not connected" (SettingsAdvanced.tsx:42).
10. `models.plan-fallback` and the "billed to your API key" banner are dead UI (row 3 and 7b).

## 6. Open questions for the main session

- Is the "one place" for the orchestration layer a new Settings page (for example "Agents" or "Orchestration"), a section on Models, or a section on the Bot editor with app defaults on the Models page? Today the Bot editor holds per-Bot model and engine, and Settings > Models holds the defaults.
- Which of the code constants in section 3.3 become settings (the helper limits, mission parallelism and retries), and which stay fixed? The `delegate_task` limits are a safety bound, and PACKAGES-R1.md's common rules say no feature code in `loop.ts`, `http.ts`, `db.ts`, `prompt.ts` or `snapshot.ts`.
- Does "auto connecting" include turning the Claude plan on after a detected sign-in? The code and the Connect step treat it as an owner action (claude-plan/index.ts:73).
- Does the unified list wait for MA-1, MA-2 and MA-3 to merge (they all edit `keys.ts`, `SettingsAdvanced.tsx` and `Connect.tsx`), or branch from MA-3's head? MA-3's branch already contains BC-1 and MA-1.
- TAB-6's "Completion model" list and a unified provider list want the same per-model state (speed, where it runs). Decide which package owns the shared component.
