# Settings audit, 2026-11-12

Scope: Settings UI as it is in this checkout (`settings/reorg-audit`, based on origin/build). Read-only; nothing was run. Paths are relative to `packages/`. D = `desktop/src/renderer/src`, S = `server/src`. "Not verified" means I did not trace it to the end.
Tiers come from `protocol/src/settings-registry.ts:64-263` (everyday / more = collapsed "More" group / dev = Dev mode). Pages: `D/lib/nav.ts:7-9`, labels `D/pages/Settings.tsx:49-64`.

## 1. Provider setup today

All routes land on **Bots & Models > Providers** (`D/pages/Settings.tsx:152-161`, `D/pages/SettingsAdvanced.tsx:103-119`). Card order: ChatGPT plan, Claude plan, one card per key provider, custom providers, "Add provider", then (Dev only) Local backend. The first-run wizard offers only ChatGPT sign-in and the three key providers (`D/components/onboarding/WizardSteps.tsx:34-72`); it has no Claude plan, custom or local step.

| Route | Where | Steps for the owner | "Connected" shown | Credential lives in | Rough edges |
|---|---|---|---|---|---|
| Anthropic key | Providers card "Anthropic" (`SettingsAdvanced.tsx:218-261`) | Add key, paste, Save. Server lists the provider's models first; only a working key is stored (`S/providers/keys.ts:154-161`, `PUT /api/providers/:id` `S/plugins/providers/index.ts:53-57`) | Badge Connected / Not working / Not connected (`:232`), "Key •••• abcd", model count (`:240-241`), Test button (`:252`) | `provider_keys` store, AES-256-GCM sealed with `<dataRoot>/secrets.key` (`keys.ts:27,39-42`, `S/secrets.ts:9-12`). Fallback: server env (`ANTHROPIC` via config, `keys.ts:17-23`) | No link or text on where to get a key or which provider to pick. Save needs 8+ chars (`:248`). Env keys cannot be removed in the UI (`:254,257`). Error text is the provider's check message (`keys.ts:59-66`). |
| OpenAI key | Card titled "OpenAI (API key)" (`:231`) | Same | Same | Same, env `OPENAI_API_KEY` | Title distinguishes it from the plan, but a signed-in plan makes this card read "Not connected" (see ChatGPT row). |
| Fireworks key | Card "Fireworks" | Same | Same | Same, env `FIREWORKS_API_KEY` | Brand name with no explanation. Only 2 locked Fireworks rows are advertised (`keys.ts:78`). |
| Custom OpenAI-compatible | "Add provider" button, then form (`D/components/CustomProviders.tsx:78-130`) | Optional preset (OpenRouter, Groq, Together, Mistral, DeepSeek, xAI, Gemini, LM Studio, Ollama: `:7-17`); Name; Base URL; optional key; Test connection (`:43-46`); Add provider. Routes `S/plugins/providers/index.ts:66-111` (owner only) | Own card with same badge, URL, key tail, model count (`:104-108`) | Provider record in Settings `customProviders` (`index.ts:79`), key sealed under `custom:<slug>` (`keys.ts:26`) | Copy: "Any service that speaks the OpenAI chat API" (`:84`). If `/models` fails the owner must type a model ID by hand (`:117`, free text; only shown while not connected). Removing a provider resets Bots/settings that used it (`index.ts:106-123`). |
| Local model | **Dev mode only**: "Local backend" select (`SettingsAdvanced.tsx:114,176-215`) | Choose a runtime (Ollama, llama.cpp, LM Studio, MLX, LiteLLM, any OpenAI-compatible: `S/plugins/local/runtime.ts:33`); for the generic one enter server address + key, Save. `GET /api/local-runtimes`, `PUT /api/local-endpoint` (`S/plugins/local/index.ts:195-210`) | Each runtime shows Running / Installed / Not installed (`:193`). Models appear under "On this Mac (free)" in pickers only while the runtime is running (`D/components/ModelSelect.tsx:27,30`; `keys.ts:99-103`) | kv `local_endpoint`, key sealed (`local/index.ts:13-30`) | Not reachable in everyday mode, yet quick checks and background work fall back to it silently (`local/index.ts:171-178`). Installing the runtime is outside the app. |
| ChatGPT plan | Card "ChatGPT plan" (`SettingsAdvanced.tsx:137-174`) | Click "Sign in with ChatGPT". Browser opens, owner approves, app returns. See 1a | Badge "Connected" only when `status==='connected' && sharing` (`:148,154`); then "Using ChatGPT plan · email" (`:156`) and "Manage usage" link (`:159`) | siwc encrypted file `<dataRoot>/chatgpt/chatgpt-auth.json` (`siwc/src/storage.ts:92`, encryption `S/plugins/chatgpt/session.ts:22-29`); non-secret flag `chatgpt/status.json` (`session.ts:63-69`) | Signed in without token sharing shows "Not connected" with no reason (`:154-160`; the server hint at `S/plugins/chatgpt/index.ts:20` is never rendered). Usage branch `:158` is unreachable: server always sends `usage: null` (`session.ts:77`). While waiting, the button only spins (`:162`). |
| Claude plan (CLI) | Card "Claude plan (CLI)" (`D/plugins/claude-plan/ClaudePlan.tsx:21-60`), mounted by `PluginSettings place="models"` (`SettingsAdvanced.tsx:111`, `claude-plan/index.ts:7`) | Outside the app: run `claude auth login` in a terminal, click "Check again", then flip "Attended chats". See 1b | Badge Signed in / Not signed in / Session expired / Not installed (`:7-12`), plan + CLI version (`:34,41`) | No credential held. Switch lives in kv `claudeplan:config` (`S/plugins/claude-plan/status.ts:13`) | Whole card is hidden for non-owners (403, `:25,31`). Long paragraph of jargon (`:43`). Design doc recommends an API key instead and flags the subscription route as policy-risky (`docs/design/claude-plan-backend.md:11,26-31`); owner decision pending per notes. |

### 1a. ChatGPT plan sign-in, end to end
- It is a real in-app OAuth flow (authorization code + PKCE), not a device code and not a pasted token.
- Click -> `api.connectApp('chatgpt',{step:'start'})` (`D/api.ts:389`) -> `POST /api/apps/chatgpt/connect` (`S/apps.ts:86-93`, no owner check) -> plugin `connect` (`S/plugins/chatgpt/index.ts:27-32`) -> `signIn` (`session.ts:116-121`) -> siwc `signIn` (`siwc/src/index.ts:167-`).
- siwc starts a loopback listener on `127.0.0.1` (`siwc/src/oauth.ts:161,228`; `redirectPort: 0` at `session.ts:51`), builds the authorize URL with S256 challenge and `client_id` `dynamic_agent_client` unless one was issued before (`oauth.ts:270-278`), opens the system browser, only for origin `https://auth.openai.com` (`session.ts:31-42`), waits for the callback, exchanges the code (`oauth.ts:290-300`), verifies the id token and nonce (`:304`).
- The HTTP request stays open until the browser step finishes; whole sign-in times out after 10 minutes (`siwc/src/index.ts:174`).
- "Connected" also requires the scope `chatgpt.tokens.use.direct` ("token sharing", `siwc/src/index.ts:15`, `:21-36`). Without it status is `connected`, `sharing:false`.
- State endpoint: `GET /api/chatgpt` -> `{status, sharing, email?, name?, usage:null, usageNote, manageUrl, planFallback}` (`session.ts:71-80`; status values include `disconnected`, `reauth_required`, `connected`). Sign out: `POST /api/apps/chatgpt/disconnect` (`apps.ts:96-103`, owner only; also purges synced data).
- Plan models are listed from the plan, cached 10 min (`session.ts:98-114`). Billing rules, fallback to key and stop messages: `S/plugins/chatgpt/pay.ts:60-127`; settings `planFallback` (default on) and `planOnly` (`SettingsAdvanced.tsx:165-170`).
- Stale copy: server messages say "Settings -> Models" (`pay.ts:4-7,12`, `keys.ts:44,85,155`); the page is now "Bots & Models".

### 1b. Claude plan, how it is enabled and detected
- Boathouse never signs the owner in (`docs/design/claude-plan-backend.md:130`; UI text `ClaudePlan.tsx:13-17`). Sign-in is `claude auth login` in the owner's own terminal.
- Detection: server runs `<claude> auth status --json` (8 s timeout) and `--version`, reading only `loggedIn`, `authMethod`, `subscriptionType` (`S/plugins/claude-plan/status.ts:42,47-61`). Cached 60 s (`:29,77-82`). State: not_installed / signed_out / expired (was seen OK, or a run saw an auth error) / signed_in (`:64-69`). Sealed (offline) server reports not_installed (`:48`).
- Binary: installed `claude` first, SDK-bundled binary as fallback (`:10`, `S/plugins/claude-code/cli.ts:41-44`), so "Not installed" appears only when neither is found. Whether a Mac with only the bundled binary can run `claude auth login`: not verified.
- Endpoints (owner only): `GET /api/claude-plan/status`, `PUT /api/claude-plan/config {enabled?, prewarm?}` (`claude-plan/index.ts:39-49`). Client calls: `D/api.ts:509-510`.
- The "Attended chats" switch appears only once signed in or already enabled, and is disabled otherwise (`ClaudePlan.tsx:47-51`). "Faster first reply" (prewarm) appears once enabled (`:52-56`).
- Models: provider `claude-cli` is `connected` only when enabled and signed_in, else its models come back as `unavailable` rows with a reason ("Turn on Claude plan in Settings -> Models", "Run claude auth login in your terminal": `keys.ts:84-110`). Pickers then show them under "Claude plan (not ready)".

## 2. Where models are listed

`groupModels` (`D/components/ModelSelect.tsx:16-43`) builds groups: Your ChatGPT plan, Your Claude plan, API key (pay per use), On this Mac (free), then always-disabled "Claude plan (not ready)" and "Needs an API key" (`:37-42`, rows carry a reason, rendered as "name · tag — reason", `ModelPicker.tsx:21`). Every picker that uses it shows rows the owner cannot use.

| Picker | Where (file:line) | Options from | Shows unusable models? |
|---|---|---|---|
| Default model | Bots & Models > Defaults (`SettingsAdvanced.tsx:30`) | `ModelSelect` -> `groupModels(list, devMode)` (`ModelSelect.tsx:96`) | Yes, disabled groups. Prices only in Dev mode. |
| Per Bot | Bots & Models > Per Bot (`:54`) | `ModelSelect`, same | Yes. Lists only Bots that already have an override (`:41`); setting one starts in the Bot editor. |
| Reviewer model | More (`:72`) | `ModelPicker` + `groupModels(list, true)` directly | Yes. Passes `price=true`, so prices show in everyday mode too, unlike Default. |
| Fallback model | More (`:75`) | same, option "None" | Yes. |
| Activity line model | More, when activity on (`:85`) | same, option "Automatic" | Yes. |
| Quick check model | More (`D/pages/SettingsVoice.tsx:41`) | `groupQuick` over fixed `QUICK_CHECK_MODELS` (`protocol/src/index.ts:231-236`) | Rows disabled only for local-not-running or `m.unavailable` (`ModelSelect.tsx:51`); no constant sets `unavailable`, so the default OpenAI row is pickable with no OpenAI key. Hint banner covers it (`LocalFallbacks.tsx:50-59`). |
| Spoken replies model | General > Voice > More (`D/plugins/voice/SettingsVoice.tsx:124`) | `ModelPicker` with 3 modes Auto / Same as the Bot / Fast (`:22`) | Not a model list; no. |
| Meetings: Notes model, Answer model | Connections > Meetings detail (`D/plugins/meetings/MeetingsSettings.tsx:70,104`) | `ModelField` -> `ModelSelect` | Yes. Labels "Same as reviewer model", "Fastest" (jargon). |
| Bot editor Model | `D/components/BotEditor.tsx:426` | `ModelField` | Yes. |
| Bot editor Browser fallback model | `BotEditor.tsx:26,30` | Hand-built select: OpenAI `models` + `unavailable` merged, locked ones disabled | Yes (OpenAI only). Does not use `ModelSelect`. |
| Chat composer model | `D/components/Composer.tsx:420` | `ModelField` | Yes. |
| Composer `/model` command | `Composer.tsx:181` | `api.providers()` filtered `connected \|\| custom`, flat list | No locked rows. But a ChatGPT-plan-only owner has OpenAI `connected:false` (`keys.ts:114-116`), so plan models are probably missing here (not verified at runtime). |
| Model details (Dev) | `D/components/ModelDetails.tsx:51` | `ModelPicker` + `groupModels(list)` | Yes. |
| Routines | `D/components/AddRoutine.tsx` | none: no model field | n/a |

Not through `ModelSelect`: Reviewer, Fallback, Activity, Quick check, Spoken replies, Browser fallback, Model details, `/model`. Free-text model entry: the custom provider "Model ID" box (`CustomProviders.tsx:117`, only while the provider is not connected). When the provider list cannot load, `ModelField` shows a disabled select with the stored id (`ModelSelect.tsx:103`), never free text.
Related: Providers footer banner "No provider is connected. Add an API key above." uses `list.some(p => p.connected)` (`SettingsAdvanced.tsx:116`), so a ChatGPT-plan-only owner sees it despite being signed in (same `keys.ts:114-116` cause; not verified at runtime).

## 3. Pages

Tier "d" = Dev mode only. "More" rows are folded under the page's collapsed More group. IDs are registry ids.

### General (`Settings.tsx:132-150`)
| Control | What it does | Tier | Problem |
|---|---|---|---|
| Timezone | Picks the clock Bots use for schedules | everyday | None. Searchable select. |
| Resume interrupted work on launch | Ask or auto-resume work cut off by a crash | everyday | Duplicates "Interrupted work" panel on Bots page (`routines.recovery`). |
| Voice > Dictation | Shows which key starts dictation (text, no control) | everyday | Row with no control; same word "Dictation" is also an engine select in Dev. |
| Voice > Voice | Choose spoken voice, Play sample | everyday | "Natural (OpenAI)" group appears only with an OpenAI key. |
| Voice > Live voice speed | Words per minute slider | everyday | Unit "wpm" jargon-free but unlabeled. |
| Voice > Wake word | Listen for "Hey Boathouse" | everyday | Mic permission is a separate row below. |
| Voice > Microphone | Shows mic permission, Allow | everyday | Same label as the Meetings microphone device select. |
| Voice > Spoken replies model | Auto / Same as the Bot / Fast | more | "Spoken replies model" jargon; not a model list. |
| Voice > On-device transcription | Use Apple speech instead of cloud | more | "Transcription" jargon; why it matters is not said. |
| Dictate anywhere (+ shortcut, Accessibility) | Hotkey pastes speech into any app | everyday (conditional) | Voice settings living on General; shortcut field. |
| Instant commands (fn, search destination, list, speech, Accessibility) | Hold fn, say a fixed command, no Bot | everyday (conditional) | 6 rows on General; 2 are text-only (`commands-list`, `commands-speech`, `D/plugins/commands/CommandsSettings.tsx:45-46`). "Needs the fn key", "Input Monitoring" jargon. |
| Bot computer checklist / Needs attention | Setup health | everyday (conditional) | Docker/runtime/image terms. |
| Setup | Re-run onboarding | everyday | None. |
| Dev mode | Show technical pages | everyday | Hint "tool calls, logs and internal settings" (`lib/plain.ts:5`). |

### Appearance (`Settings.tsx:151`)
| Control | What it does | Tier | Problem |
|---|---|---|---|
| Theme | Light, dark, auto, named themes | everyday | None. |
| Accent | Highlight colour | everyday | None. |
| Font | System, Inter, Serif, Monospace | everyday | None. |
| Text size | Compact/Default/Comfortable | everyday | Key is `density`; label and values differ. |
| Show document diffs for agent edits | See and undo what a Bot changed in a doc | everyday | "diffs", "agent". Read by desktop and canvas docs, not by server loop (`S/plugins/docs/index.ts:54`). |
| Dashboard style | Look of pages a Bot builds | everyday | Option "Compact" stores `terminal` (`Settings.tsx:249`); what a "dashboard" is is not said. |
| Custom style prompt | Free-text instructions for built pages | everyday (conditional) | 8000-char free text (`:301`). |
| Animated avatar | Presence animation | everyday (conditional) | None. |
| Notch: Show Bots in the notch, Hide in full screen, Other displays, Display | Little status pill | everyday (conditional) | "Notch", "pill", "rowers" (`D/components/Notch.tsx:85`). 4 rows on Appearance. |
| Corner radius, Chat width, Message bubbles | Cosmetic | more | None. |

### Bots & Models (`Settings.tsx:152-161`)
| Control | What it does | Tier | Problem |
|---|---|---|---|
| Default model | Model for every Bot without its own | everyday | Shows locked groups (section 2). |
| Per Bot | Lists Bots with their own model, Reset | everyday | Only existing overrides; hint points to Bot editor for heartbeat. |
| Providers (cards, section 1) | Connect plans, keys, custom, local | everyday / local is d | Unclear which route to choose; ChatGPT shows "Not connected" without sharing; Claude needs a terminal. |
| ChatGPT: Plan fallback | Use API key when the plan runs out | everyday | Registry puts it on Bots page; "fallback" jargon, billing meaning implicit. |
| ChatGPT: ChatGPT plan only | Never bill the API key | everyday | Two overlapping billing switches. |
| Usage: Range, Today, Daily spend, Spend by Bot, Details (group by Who paid etc.) | Spend reports | everyday (by-source d) | Usage on the Bots page; "Who paid", "Feature" groupings (`D/pages/Usage.tsx:14-17`). |
| Spending caps: Per Bot, All Bots, Stop calls at the limit | Daily USD caps | everyday | Free number inputs, "USD". Needs Save button unlike other rows. |
| Per provider / per feature caps | Per-provider and per-feature USD caps | d | 8+ number fields. |
| Routines (list, add, interrupted work) | Scheduled Bot tasks | everyday | Routines live on Bots & Models, not their own page. Webhook trigger text says "Allow incoming webhooks", the setting is "Incoming webhooks" (`AddRoutine.tsx:99`). |
| Saved jobs | Prompts kept with `/job save` | everyday | Needs a slash command to create; "jobs" vs routines. |
| Reviewer model | Second model checks risky actions | more | "Reviewer model" jargon; shows prices. |
| Fallback model | Retry once on this if the model is down | more | "Fallback", "overloaded". |
| Model details | Edit context window, vision, reasoning, price per model | d | Free numeric fields for known data. |
| Live activity line + Activity line model | Short status while a Bot works | more | Model picker for a cosmetic line. |
| Effort | Low/Medium/High thinking | more | "Effort" unexplained per model; server passes it (`S/loop.ts:919`). |
| Quick checks + Quick check model | Cheap model for yes/no checks | more | "Quick checks" undefined; fixed 4-item model list (section 2). |

### Memory (`plugins/memory/settings.tsx`)
| Control | What it does | Tier | Problem |
|---|---|---|---|
| Bot select, Show, Search memories | Browse a Bot's memories | everyday (conditional) | None. |
| This Bot / Shared lists (Edit, Delete) | Edit what Bots remember | everyday (conditional) | None. |
| Conflicts | Lists contradictions | everyday (conditional) | Prints "Keep which?" with no control (`SettingsMemory.tsx:136`, comment `:121`). |
| Summaries | Conversation summary tree | everyday (conditional) | "Not available yet" state; "Summaries" vs tree in Dev. |
| Save long replies as files | Auto-save long replies to library | everyday (conditional) | Registry id is `models.*`, shown under "Files and backup". |
| Export and import memories | Move memories | everyday (conditional) | "JSON lines, to move memories between engines" (`settings.tsx:15`). |
| Search model status | Embedding download state | d | "retrieval", "embedding". |

### Connections (`Settings.tsx:163`)
| Control | What it does | Tier | Problem |
|---|---|---|---|
| Search apps and plugins | Filter list | everyday | None. |
| Apps list, Add server | Accounts and servers a Bot can use | everyday | "Add server" is MCP, term in keywords only; "plugins" vs "apps" vs "skills". |
| Plugins, Skills, Add skill | Built-ins and prompt packs | everyday | "Skills" undefined. |
| Per-app detail: Used by, What it can do (allow/ask/block), availability and source | Tool policy per app | everyday (conditional) | "tool policy", "source". |
| Google, Messages, Chrome connection, Claude Code, Meetings, Secrets, Backups details | App-specific setup | everyday (conditional) | Meetings holds 2 model pickers, audio devices, shortcuts (`MeetingsSettings.tsx:64-131`); Secrets/Backups details are mounted on Privacy. |
| Paired devices, Pair a phone, Pair this computer with a home device | Phone and remote server pairing | everyday | "home device", Tailscale steps. |
| Phone access | Tailscale bind | d | "bind". |
| Browser & Mac capture | Capture token, target Bot, Rotate/Revoke | d | "token", points to `clients/README.md` (`SettingsDevices.tsx:169`). |

### Notifications (`Settings.tsx:164-170`)
| Control | What it does | Tier | Problem |
|---|---|---|---|
| Notifications switch | Turn phone pings on | everyday | Stored under `budget.ntfy` (`Settings.tsx:320`), a budget key for a notification setting. |
| Phone alerts: install ntfy, generate topic, send test | Set up pings | everyday | "ntfy", "topic", "Server (optional)" (`NotifySetup.tsx:61-62`); warns topics are not private. |
| Briefings | Meeting cards before meetings | everyday | Not read in detail. |
| Proactive check-ins, Check every, Check-in options | Bot scans mail/calendar and leaves Inbox notes | everyday | Options are a generated schema form (not verified). |
| Run a check now | Trigger one sweep | d | None. |

### Privacy & Approvals (`Settings.tsx:466-522`)
| Control | What it does | Tier | Problem |
|---|---|---|---|
| How much the Bot does on its own | High / Balanced / Ask me first | everyday | Labels differ from the composer modes (`lib/nav.ts:25-30` vs `Settings.tsx:454-458`); "reviewer model" in desc. |
| Waiting on you | Link to Inbox | everyday | None. |
| Always ask me before | Checkbox list of dangerous action types | everyday | None. |
| Standing permissions | Per-Bot always-allowed tools, Remove | everyday | Raw tool ids in `<code>` (`:557`). |
| Trusted domains | Sites that skip approval | everyday | Free text; "web fetch" jargon (`:572`). |
| Messages allowed recipients, Google accounts | Links to Connections | everyday | Duplicate entry points to Connections. |
| Stop all | Kill switch | everyday | None. |
| Local execution | Ask / Always allow / Never for commands on this Mac | everyday | Second permission system beside the level and "Commands on this Mac" mode. |
| Logins, Backups, Secrets | Chrome logins, snapshots, vault | everyday (conditional) | Embedded app views; "vault", "encryption". |
| Activity, Bot messages | Audit log with undo | everyday | Kind column shows raw event names (`Activity.tsx:156`). |
| Set these myself | Hand-edit approval switches | d or already on | Hidden unless Dev or already enabled (`:509`). |
| Let the Bot decide, Review actions automatically, Allow rules, Block rules | Auto-approval layer | more | "Review", "rules" free text; disabled unless "Set these myself". |
| Skip permissions by Bot | List with Turn off | more | Can only turn off. |
| Incoming webhooks | Allow routines to be triggered by URL | more | "webhooks"; server reads it (`S/hooks.ts:59`). |
| Per-surface approval modes (10 rows) | Needs approval / Auto-review / Always allow / Blocked per kind | d | "surface", "Connected app writes". |

### Dev pages
| Page | Controls | Problem |
|---|---|---|
| Context (`SettingsContext.tsx:102-143`) | Conversation tree, Preset, 8 size selects, Tool search, Compaction, Context index, Quote relevant passages, Retrieval options, Prompt size preview, Per-Bot overrides | Token and "retrieval", "rerank" jargon; all read by server. |
| Agent loop (`SettingsAdvanced.tsx:270-327`) | Max steps, Persistence, subagent steps and parallelism, Job stall, Crew cost cap, Concierge routing, two hourly crew caps | Free numeric inputs; "Concierge", "crew", "subagent". Keys all consumed (`S/loop.ts:1358-1366`, `S/tasks.ts:169`, `S/plugins/crew/floor.ts:113-116`). |
| Computer (`D/plugins/computer/SettingsComputer.tsx`) | Runtime Docker/Apple containers, per-Bot box (memory limit, dock), Unused storage | "Docker", "container", "volumes". |
| Engines & plugins (`SettingsEngines.tsx`) | Capability engines per slot, plugin catalog, install from URL or file | "engine", "capability", install from URL. |
| Voice engines (`D/plugins/voice/SettingsVoice.tsx:134-199`) | Dictation engine, local model, setup link, shortcuts, push-to-talk, spoken reply engine, Wake word engine, Pause before done | "Wake word engine" row has no control (`:189`); "VAD", "Input Monitoring". Voice keys are desktop-local, not server. |
| Server (`SettingsAdvanced.tsx:359-418`) | Current server check, Local/Remote, URL, owner token | Token in a password field; "Restart Boathouse to switch". |
| Logs (`Settings.tsx:354-380`, `Health.tsx`) | Loop log, Recent errors, Raw health, Errors by surface, Daily digest + threshold | "surface", "wake", "loop". |

Dead-key check: I grepped the server for each editable key (`dashboardStyle`, `docDiffs`, `jobStallMin`, `botGlobalHourlyUsd`, `allowWebhooks`, `healthDigest`, `retrieveExcerpts`, `agentBox`, `ctxtree`, `effort`, `concierge`, `subagentMaxConcurrent`, `dailyUsdPerBot`, `trustedDomains` and the rest of the registry list). Each has a reader outside the schema (examples: `S/plugins/canvas/tools.ts:30`, `S/tasks.ts:169`, `S/plugins/crew/floor.ts:115`, `S/hooks.ts:59`, `S/usage.ts:134`, `S/plugins/health/index.ts:43`). `docDiffs` is read only by the desktop. `voice.*` and Notch/Dictate/Commands prefs are desktop-main files (`desktop/src/main/voice.ts:41-52`), not server settings. No dead server key found; dead UI instead: the `usage` number branch (`SettingsAdvanced.tsx:158`), "Keep which?" with no control, the "Wake word engine" row.

## 4. Top problems (ranked)
1. Claude plan cannot be set up in the app: owner must run `claude auth login` in a terminal; the card is hidden entirely for non-owners and its copy is a jargon paragraph (`ClaudePlan.tsx:13-17,43`).
2. ChatGPT sign-in works (real OAuth) but gives no feedback: button just spins up to 10 minutes, and "signed in, token sharing off" shows as plain "Not connected" with no reason (`SettingsAdvanced.tsx:154-162`, `siwc/src/index.ts:21-36`).
3. A plan-only owner sees "Not connected" on the OpenAI card and the footer "No provider is connected. Add an API key above." because OpenAI `connected` ignores the plan (`keys.ts:114-116`, `SettingsAdvanced.tsx:116`).
4. Seven provider routes sit in one card list with no "which should I use" guidance, no key-acquisition help, and an onboarding wizard that covers only two of them (`WizardSteps.tsx:34-72`).
5. Every model picker lists models the owner cannot use ("Needs an API key", "Claude plan (not ready)"); 8 pickers bypass `ModelSelect`, so rules differ (Reviewer shows prices in everyday mode; quick-check default is pickable without a key).
6. Too many model slots for a non-technical owner: Default, Per Bot, Reviewer, Fallback, Activity, Quick checks, Spoken replies, Notes, Answer, Browser fallback, all with undefined jargon.
7. Misplaced features: routines, usage, spending caps and saved jobs on Bots & Models; voice, Dictate anywhere and Instant commands (about 17 rows) on General; notch on Appearance; Meetings model pickers inside an app detail view.
8. Overlapping permission controls: autonomy level, "Let the Bot decide", "Review actions automatically", Local execution, per-surface modes, Skip permissions, Standing permissions (Privacy page, 3 labelling schemes: `Settings.tsx:454-458`, `nav.ts:25-30`, `MODE_LABEL`).
9. Jargon with no explanation: ntfy/topic/server, MCP "Add server", webhook, Reviewer/Quick checks/Fallback, "OpenAI-compatible", Docker/containers, VAD, "token sharing".
10. Stale and inconsistent copy plus dead UI: server messages point to "Settings -> Models" (`pay.ts:4-12`, `keys.ts:44,85,155`); routine webhook hint names a setting that is labelled differently (`AddRoutine.tsx:99`); "Keep which?" with no control; empty "Wake word engine" row; unreachable usage branch.

## 5. What exists versus what was asked

| Asked for | Today | Gap |
|---|---|---|
| Connect a Claude plan | Exists, as a card that detects the `claude` command-line sign-in. Sign-in itself happens in a terminal; Boathouse never holds the login. Works for chats the owner is sitting at only (no routines, heartbeats, voice or Bot-to-Bot). | No in-app sign-in, and there will not be one in this pass: the design doc keeps the login outside the app on purpose. The card needs plain steps and a plain state. |
| Connect a ChatGPT plan | Exists and is a real browser sign-in (OAuth with PKCE). | No progress text while the browser is open; "signed in but not usable" reads as "Not connected"; a plan-only owner is told no provider is connected. |
| Add a key for a provider | Exists for Anthropic, OpenAI, Fireworks and any OpenAI-style service (presets for OpenRouter, Groq, Together, Mistral, DeepSeek, xAI, Gemini, LM Studio, Ollama). Keys are checked before they are saved and stored encrypted. | All of it sits in one undifferentiated card list under "Providers" at the bottom of a long page. |
| Only show usable models | The server already keeps usable and locked models apart. The desktop pickers add the locked ones back as disabled rows. | Renderer-only fix in one function (`groupModels`), plus the quick-check list and the Bot editor's browser fallback. |
| Voice out of General | Voice, Dictate anywhere and Instant commands (about 17 rows) render on General. | Needs its own page. |
| Minimal Bots and Models | One page holds default model, per-Bot models, providers, usage charts, spending caps, routines, saved jobs and seven "More" rows. | Split it. |

## 6. Decisions for the reorganisation

Pages after the change (everyday): **General, Appearance, Models, Bots, Voice, Memory, Connections, Notifications, Privacy & Approvals, Usage**. Dev mode pages are unchanged. Every old page id keeps resolving through the alias map, and registry ids do not change, so search and deep links keep working.

- **Models** holds only: the three ways to connect (Claude plan, ChatGPT plan, API keys) each with one Connected / Not connected badge, then Default model. Everything else (backup model, safety-check model, thinking effort, activity line, quick checks) goes under More. Local models and per-model details stay Dev mode.
- **Bots** holds per-Bot models, routines and saved jobs.
- **Voice** is a new page for voice, Dictate anywhere and Instant commands.
- **Usage** is a new page for spend. (Its daily limits, and every other spending cap in this audit, were removed later.)
- **General** shrinks to timezone, resume after a crash, setup and Dev mode.
- Model pickers list only usable models. A saved model that is no longer usable stays selected and reads "(not connected)" so a setting never changes silently. With nothing connected the picker shows a "Connect a model provider" link.
- "Connected" on the page means "you can pick its models now". The ChatGPT card says why when a sign-in is not usable, and a plan counts as a connected provider.
- Copy rules for every page: labels of one to four words, one help line, no product-internal terms (reviewer, fallback, quick checks, engine, surface, ntfy, MCP, webhook) without a plain gloss, selects for known sets.

Not in this pass, listed as follow-ups: iOS Settings parity; folding the overlapping approval controls on Privacy (problem 8) into one model; the first-run wizard's missing Claude plan step; in-app Claude sign-in (a policy call, see `docs/design/claude-plan-backend.md`).
