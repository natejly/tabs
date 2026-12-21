# Model agnostic: every feature works with any model the app supports

Design, 2026-12-20. Source: `wt.noindex/int-base-1220` (origin/build f1961cda9). Paths are relative to that root. `S/` = `packages/server/src/`, `R/` = `packages/desktop/src/renderer/src/`, `P/` = `packages/protocol/src/`.
Inputs: `audit-1219/design/agnostic-1220/1-gates.md`, `2-providers.md`, `3-features.md`, `K1-check.md`, `5-any-model-driving.md`, `K2-check.md`, `bot-computers-today.md`, `computer-tool-providers.md`, `qa/fix-BC-1.md`. All K1 corrections are applied. I re-read the lines that change a package (cited below). Nothing here was run; anything not read is marked UNVERIFIED.
The bot-computer part (Freefall-style control, tree mode for text-only models, grants, safety) has its own design: `audit-1219/design/bot-full-control.md`. This file does not repeat it. It only says where the two meet.

## 1. Principle

A feature is offered when the model can do what the feature needs. It is never offered or withheld because of a provider id or a model name.

Needs a feature can have, and the flag that answers each (all on `capsOf(model)`, `S/providers/caps.ts:9-30,74-100`):
- Tool calling: `tools`. Image input: `vision`. Images inside tool results: new flag `imageResults` (MA-3). Context size: `contextWindow`. Effort knob: `reasoning`. Native PDF: `documents`. Structured output: new flag `structuredOutput` (MA-5).

Allowed uses of a provider id (wire format only, class (a) in 1-gates.md): choosing the HTTP client (`S/providers/router.ts:22-30`), the OpenAI built-in `web_search` tool (`S/plugins/web/index.ts:10-13`), the Claude plan's own process and limits (`router.ts:41,46,53`), billing as local (`S/usage.ts:99`). Everything else is a bug to fix when a package touches it.

### 1.1 Source of truth for capabilities

One function, `capsOf(model)`. Order today, most specific first (`S/providers/caps.ts:74-100`): owner override, then the provider's own model list (`noteModels`), then a built-in table or name regex, then a default. Keep that order. Changes:

| Field | Today | Target |
|---|---|---|
| `vision` | override > list > regex. `local` list never fills it (`S/plugins/local/runtime.ts:129-141` returns id, label, window). Regex `/vl\|vision\|llava\|maverick\|scout\|gemma-3/` (`caps.ts:50`) misses `gemma3:12b` and matches any id containing `vl`. | override > the endpoint's own modality field when the host sends one > a widened table the owner can extend > unknown. Unknown means "no", and the picker says "unknown", not "no". |
| `tools` | constant `true` in every row (`caps.ts:60-67`), no override (`P/index.ts:94`), read only by `S/claude.ts:352`. | Add override. Default stays `true` (try, then fail visibly). Read by the tool-list gate (MA-4). |
| `documents`, `parallelTools` | constants, no override | Add override. `documents` is already read (`S/loop.ts:1417`). `parallelTools` stays informational until a package needs it. |
| `contextWindow` | override > list > table > 32,768 for `local`, 200,000 otherwise (`caps.ts:34,94`) | Unchanged. Used by MA-6 to size budgets. |
| `reasoning` | override > name regex for OpenAI (`caps.ts:53,64`) | Unchanged order. The desktop stops special-casing Claude (MA-3). |
| `imageResults`, `structuredOutput` | do not exist | New. Defaults: true for plan, ChatGPT and any `local` model that has `vision`; false for `cursor`/`grok` until a live check shows otherwise (their CLIs may drop MCP image parts, UNVERIFIED, `S/plugins/cli-chat/client.ts:324,403`). `structuredOutput` false for `local` and generic endpoints until probed or overridden. |

Overrides: `Settings.modelOverrides` (`P/index.ts:94`, validated `S/settings.ts:57-58,84`), edited in Dev mode "Model details" (`R/components/ModelDetails.tsx:20-58`). Extend `ModelOverride` with `tools`, `documents`, `parallelTools`, `imageResults`, `structuredOutput`. Show every value with its source (`from` already does, `P/index.ts:138-150`) and a third state "unknown" for `vision` and `imageResults`.

How the values get filled, in this order, per model:
1. Owner override.
2. The endpoint's model list (context window keys at `runtime.ts:110-126` today; modality and tool-support keys added in MA-2 and MA-3 where a host publishes them; which hosts do is UNVERIFIED).
3. A built-in table for known ids (Claude, OpenAI today). A hint, never a gate on provider.
4. A default that fails visibly: no vision (image replaced by `IMAGE_NOTE`, `S/providers/wire.ts:82,95,106`, and an owner notice), tools on, structured output off.
A one-shot probe after the owner adds a model (tiny tool call, tiny image) is a possible fifth source. It costs tokens, so it is only a button in Dev mode, never automatic (MA-3, optional).

## 2. What breaks today for a user whose only model is not Claude

Ranked by how early the user hits it. Evidence is in the agnostic-1220 files; the lines I re-read are cited.

1. First chat fails. A new Bot, and the untouched setting, run on `claude-cli:claude-opus-5-5` (`P/index.ts:48,684`). With the plan off the router throws "Turn on Claude plan" (`S/providers/router.ts:27-30`). `globalModel()` returns the Claude default (`S/settings.ts:605-607`); its comment promises an OpenAI default that the code does not do.
2. The app says no model is connected while one works. `hasModelRoute` counts only a shared ChatGPT sign-in or the plan (`S/plugins/onboarding/models.ts:6-9`); Health reads it with the global model (`S/plugins/health/check.ts:58-60`). Local, Cursor and Grok users see a false warning. Onboarding offers only two routes (`R/components/onboarding/Connect.tsx:15-16`).
3. Any other hosted model (Gemini, DeepSeek, Groq, OpenRouter) has no route. A `provider:model` id with an unknown prefix silently runs Claude Opus (`S/providers/models.ts:14-22`; the comment at `:11-13` says it is refused, it is not). `local` can reach a remote host but sends no key on `/models`, always appends `/v1`, has one endpoint and no hand-typed ids (`S/plugins/local/runtime.ts:52-65,95-100`).
4. Capabilities are guesses, so features vanish silently: `computer` is withheld from a real vision model with an unlucky name (BC-1 uses `capsOf`, so it inherits the guess); a model with no tool calling still gets a full tool list (`caps.ts:60-67`); cost shows $0 for `local:` even when the host bills (`S/usage.ts:99-100`).
5. Image-producing tools succeed on a blind model; the model sees a text note and the owner sees nothing (`S/plugins/boathouse-browser/tool.ts:538-539`, `wire.ts:106`; the owner notice at `S/loop.ts:1313-1316` covers only images the owner sent). MCP images never reach any model (`S/plugins/mcp/servers.ts:393-394`).
6. Background features (titles, memory capture, Auto mode, crew routing) need JSON from the Background model. The local wire sends `response_format: json_schema` and fails the call on a server that rejects it (`S/providers/fireworks.ts:119-131`, UNVERIFIED which servers reject). Medium and low tiers are fixed ids (`S/providers/models.ts:79-91`, `S/routing.ts:11`).
7. No `web_search` on the Claude plan, local, Cursor or Grok without a Brave key (`S/plugins/web/index.ts:49-68`); the owner is not told.
8. Small windows: a 32K local model with a screenshot loop keeps only 2 images (`S/loop.ts:1610`) and the tool list is not shrunk. UNVERIFIED how much of 32K the prompt uses.

Not broken (K1 corrections, do not "fix"): the Claude plan does run unattended when on (`S/plugins/claude-plan/client.ts:769`); only Cursor and Grok are attended-only (`router.ts:38-44`). Spoken replies work with the Mac voice, only the voice list is empty (`S/plugins/voice/index.ts:108-109`, `R/lib/readAloud.ts`). The stale comments at `models.ts:11-13` and `S/providers/background.ts:6-8` are fixed inside MA-2 and MA-5.

## 3. Packages

Order is by value to a user with no Claude plan. MA-1 and MA-2 together get such a user from nothing to a working chat. BC-1 is treated as landed: it adds `model` to `forProvider`, `SnapshotOpts` and the four snapshot call sites, and `offersScreen` in `S/plugins/computer/index.ts`.

Landing order where files overlap: BC-1, MA-1, MA-2, MA-3, MA-4, MA-5, MA-6. MA-1 and MA-2 do not depend on each other except for `settings.ts` and `keys.ts` (see Depends on).

### MA-1: A first chat works with any connected route

Findings:
- Default model is Claude whatever is connected: `P/index.ts:48,684`; `S/settings.ts:605-607` returns `DEFAULT_MODEL` for an unknown stored value and the code never switches to another route, despite the comment at `:604`.
- The stored default and an owner choice of Opus are the same string, so "untouched" cannot be detected (K1 section 4 item 7). But a Claude model cannot run while the plan is off (`S/providers/router.ts:27-30`), so replacing it then is never worse for the owner.
- `hasModelRoute` ignores local, Cursor and Grok: `S/plugins/onboarding/models.ts:6-9`. Health uses it and the global model: `S/plugins/health/check.ts:58-60`. The fix text names only two routes.
- Onboarding connect step lists two routes: `R/components/onboarding/Connect.tsx:15-16`, `R/components/onboarding/connectLogic.ts:3`.
- `allProviders` already knows every route and its connected state: `S/providers/keys.ts:69-75`; `usableModels` is built from it (`keys.ts:66-67`).
- Automatic Background must never switch silently (`S/providers/background.ts:17-19`, K1 section 4 item 6). This package does not touch `lowModel` semantics.

Required change:
- `S/providers/keys.ts`: add a pure helper `firstUsableModel(ctx)`: the first model of a connected route, order ChatGPT, local, Cursor, Grok, else none. Helper only.
- `S/settings.ts` `globalModel()`: if the stored model equals `DEFAULT_MODEL` and the Claude plan is not enabled, return `firstUsableModel` when there is one. Read-time only; nothing is rewritten. A Bot with its own model is untouched. Fix the stale comment above it.
- `S/plugins/onboarding/models.ts`: `hasModelRoute` = any route in `allProviders` is connected. Reword Health's fix text to list every route (`S/plugins/health/check.ts:60`), and read the Bot's own model for the row when a Bot is in scope.
- `R/components/onboarding/Connect.tsx`, `connectLogic.ts`: add "Local model" (reuses the existing local setup route) and a one-line hint for Cursor and Grok. Use a select or cards for the known option set, not free text. Dev mode wording where it applies.
- No change to `loop.ts`, `http.ts`, `db.ts`, `prompt.ts`, `snapshot.ts`.

Tests:
- Fakes: `S/settings.test.ts`: stored default plus plan off plus a fake ChatGPT or local route gives that route's model; plan on keeps Claude; owner-chosen non-default is never replaced; nothing connected keeps today's value. Health and onboarding tests with a fake `allProviders` for local-only, Cursor-only, Grok-only.
- Renderer unit test for the new connect rows (no real sign-in).
- Manual QA (needs real sign-ins): fresh data root with only a ChatGPT login, then only a local server: first chat answers without opening Settings.

Blocking in review:
- Any rewrite of the stored model, or a silent change of the Background model.
- A provider-name test where a connected-route test fits.
- Claude special-casing beyond "plan off".

Depends on: BC-1 not needed. Touches `keys.ts` (also MA-2): land MA-1 first, MA-2 rebases. Touches `S/settings.ts` (also MA-2, MA-5): land in this order.

### MA-2: One generic OpenAI-compatible provider, several endpoints

Findings:
- Only five routes exist: `S/providers/keys.ts:69-75`, `S/providers/models.ts:7-9`. Pasted-key providers were removed deliberately on 2026-11-28 (`7a1a93e3b`); the stated reason is not in the history I read (UNVERIFIED), so shipping this is an owner call (section 4, decision 1).
- Unknown prefixes become Claude Opus: `S/providers/models.ts:14-22`. The router has a fixed branch list: `S/providers/router.ts:22-30`. Cursor and Grok already show the plugin route: `setProviderClient` (`S/providers/cliclient.ts:5-8`), used at `router.ts:21-25`.
- Dead scaffolding that can be reused: `CustomProvider` type (`P/index.ts:82-93`), `customProviders` and the `custom:<id>` key rule in settings (`S/settings.ts:50-56,83`), `customProvider()` (`S/providers/registry.ts:14`), `CUSTOM_ID_RE` (`P/index.ts:95`). The desktop picker already renders any route outside the fixed set (`R/components/ComposerModel.tsx:55-61`, K1 F13); there is no add or edit UI. E2E specs exist: `packages/desktop/e2e/pr/feat-any-provider.spec.ts`, `feat-provider-setup-routes.spec.ts` (not read).
- `createFireworks` already takes `name`, `base`, `key` (`S/providers/fireworks.ts:73-77`), so a per-endpoint client is a parameter change.
- `local` listing sends no auth (`S/plugins/local/runtime.ts:52-64`), forces `/v1` (`:95-100`), one endpoint (`S/plugins/local/index.ts:17-36`), no hand-typed ids.
- `noteModels` is called only for `openai` and `local` (`S/providers/keys.ts:46,59`); a new route must call it or its listed caps are never used.
- Sealing pattern to copy: `seal`/`open` AES-256-GCM (`S/secrets.ts:19-36`), `last4` only in replies, owner-only routes (`S/plugins/local/index.ts:201-208`), `rememberSecret` for log redaction (`S/secrets.ts:5`).

Required change:
- New plugin `S/plugins/openai-compat/` (manifest, owner-only routes, an endpoint store through `ctx.store`, model listing with auth, hand-typed model ids, caps from the list). Register in `S/plugins/builtin.ts`. At start it registers one client per endpoint with `setProviderClient`.
- Generic hook (plumbing, the only core edit): a small registry of plugin-provided provider ids that `splitModel` (`S/providers/models.ts:7-22`), `router.pick` (`router.ts:22-30`), `allProviders` (`keys.ts:69-75`) and `runsUnattended` (`router.ts:38-44`) consult. `splitModel` then refuses an unknown prefix with a clear error instead of rewriting to Claude Opus. Fix the stale comment at `models.ts:11-13`. Keep the Claude-plan rewrite only for the old `anthropic:`, `fireworks:` and bare Claude ids.
- Endpoint rules: the base URL is used as typed (no forced `/v1`); the key goes out as `Authorization: Bearer` on `/models` and chat; the model list is merged with hand-typed ids; a preset select (OpenRouter, Gemini compat, DeepSeek, Groq, Together, Custom) fills the URL. The agent can never set a URL or key: routes use `denyNonOwner`.
- `S/settings.ts`: reuse `customProviders` only if the plugin store is not used; do not keep two lists. Either way delete the unused one.
- `R/`: Settings > Models "Add endpoint" form (select for preset, URL, key, model ids). The existing picker row code stays.
- Fix `local` in the same plugin or leave it: it keeps working for localhost servers; do not widen `local`.
- Caps for these models come from MA-3's pipeline. Until MA-3, vision is unknown (no screen tool, honest default).

Tests:
- Fakes: a fake HTTP server (as `S/plugins/local/discover.test.ts` and `runtime.test.ts` do) that requires a Bearer key on `/models` and `/chat/completions`, serves a list with and without context fields, and one that 401s without a key. Tests: base used as typed (`.../v1beta/openai`), key sealed and never returned (only `last4`), non-owner call refused, unknown prefix refused by `splitModel`, a stored `myprov:model` of a removed endpoint gives a clear error and never runs Claude, two endpoints at once, `noteModels` fills caps.
- Router test: registered id routes to its client; `runsUnattended` follows the client.
- Renderer: form validation test.
- Manual QA or gated test (needs a real hosted key): one real call to a hosted endpoint, list and chat, stream, tool call. UNVERIFIED hosts: `stream_options.include_usage` and `response_format` acceptance.

Blocking in review:
- A key printed, logged, returned by a route or stored plain.
- An agent-callable route that sets a URL or key.
- Provider-specific code for one host (OpenRouter, Gemini) beyond a preset URL and a note.
- Any change to `loop.ts`, `http.ts`, `db.ts`, `prompt.ts`, `snapshot.ts`.
- Keeping the silent Claude fallback for unknown prefixes.

Depends on: MA-1 (keys.ts, settings.ts order). Owner decision 1 first. MA-3 for good caps; works without it.

### MA-3: Capabilities from data, owner-correctable, one source

Findings:
- `tools`, `documents`, `parallelTools` cannot be overridden: `P/index.ts:94`; `tools` is constant true: `S/providers/caps.ts:60-67`; K2 shows a `'none'` tool mode would be unreachable until this exists.
- `local` vision is a name regex that misses `gemma3:12b` (`caps.ts:50`); the server's list never fills vision (`S/plugins/local/runtime.ts:129-141`).
- Two sources for one fact: `S/providers/fireworks.ts:13` uses its own `VISION.test`; `fireworks.ts:81` uses `capsOf`. The OpenAI wire always sends images and ignores an owner "cannot read images" override: `S/providers/openai.ts:16,34`.
- BC-1 keeps Cursor and Grok out by provider name (`audit-1219/qa/fix-BC-1.md` Design 4). That is a name gate; the real reason is that image tool results may not reach their models (UNVERIFIED). It belongs in caps as `imageResults`.
- `ComposerModel.tsx:70` forces the effort control on for any Claude id; other models follow caps.
- The picker shows no capability: vision, tools, window are visible only in Dev mode Model details (`R/components/ModelDetails.tsx:20-58`).
- `CUSTOM_VISION` (`caps.ts:52`) lists `gpt-4o`, `claude`, and a bare `vl`; do not reuse as is (K1 correction 8).
- Cost: `S/usage.ts:99-100` bills any `local:` as 0 and ignores an owner price; `P/index.ts:94` already has `priceIn/priceOut` overrides.

Required change:
- `P/index.ts:94` and `S/settings.ts:57-58,84`: add `tools`, `documents`, `parallelTools`, `imageResults`, `structuredOutput` (all optional booleans) to `ModelOverride`.
- `S/providers/caps.ts`: add `imageResults` and `structuredOutput` to `ModelCaps` and `capsInfo`; read the new override fields in `resolve()`; read listed modality and tool-support fields where the endpoint sends them (`S/providers/registry.ts` list type, `S/plugins/local/runtime.ts` parse). Replace the name regexes by one exported table (`VISION_IDS`, `REASONING_IDS`) widened to current families and loadable from an owner list; keep unknown as "unknown". Cursor and Grok rows get `imageResults: false`.
- `S/providers/fireworks.ts:13` and `S/providers/openai.ts:34`: both call `capsOf(model).vision`; delete the private regex.
- `S/plugins/computer/index.ts` `offersScreen`: replace the `cursor`/`grok` name line (BC-1) with `capsOf(model).vision && capsOf(model).imageResults`. Same behaviour today, no name. If bot-full-control.md adds tree mode, it reads the same flags.
- `S/usage.ts:99-100`: cost uses `estimateUsd` when the model has an owner or listed price, even for `local:`; unpriced stays 0 and the Models page says "unpriced" (this is display data, not billing).
- `R/components/ComposerModel.tsx:70-78`: drop the Claude shortcut; use caps for every model. `R/components/ModelSelect.tsx`: small chips for images, tools and window from `GET /api/providers/caps` (`R/api.ts:621`). `R/components/ModelDetails.tsx`: new override fields, tri-state for vision.
- Optional: a "Test this model" button in Dev mode (tiny image and tool call) that writes overrides. Never automatic.

Tests:
- Fakes: `S/providers/caps.test.ts` precedence for each new field (override > list > table > default); `gemma3:12b` and `qwen2.5-vl` resolve by the table; unknown id gives unknown vision; a list that reports modalities wins over the table; `from` reports the source. `fireworks.test.ts` and `openai.test.ts`: an owner "no vision" override swaps images for `IMAGE_NOTE` on both wires. `usage.test.ts`: `local:` with an owner price costs money; without, 0. Computer gating table: `openai`, `local` vision, `local` text, `cursor`, `grok`, with and without overrides. Existing BC-1 tests keep passing.
- Renderer unit tests for chips and effort.
- Manual QA: a real local VLM with a non-matching name shows the screen tool after reading its metadata or one owner toggle. Real Cursor or Grok image round trip is a gated test; until it passes `imageResults` stays false.

Blocking in review:
- A new provider or model name test anywhere outside `caps.ts` and the wire clients.
- A regex copied into a second file.
- Owner override fields without Dev-mode editing and `from` reporting.
- Changing what the Cursor/Grok CLI sends.

Depends on: BC-1 (touches `computer/index.ts` `offersScreen`, `types.ts`). Shares `caps.ts` and `fireworks.ts` with MA-5 and `ComposerModel.tsx` with MA-2; land MA-3 before MA-5. `P/index.ts:94` is also edited by bot-full-control.md's grant/setting work if any: rebase on whoever lands first.

### MA-4: Tool lists and tool results follow capability; the owner is told

Findings:
- A model with no tool calling gets tools anyway; nothing in the loop or snapshot reads `caps.tools` (`S/providers/caps.ts:60-67`, `S/claude.ts:352` only).
- `ToolDef.when(ctx, agent, session)` has no model (`S/tools/types.ts:133`), so each plugin would reimplement a vision gate. Image-producing tools: `boathouse_browser` screenshot (`S/plugins/boathouse-browser/tool.ts:538-539`), `box_view_image` (`S/plugins/computer/tools.ts:111`), `attachment_read` (`S/plugins/files/attread.ts:64,81`), HTML preview (`S/plugins/genui/htmlpreview.ts:80`), device screenshot (`S/plugins/devicepanel/tools.ts:30`). They attach with no capability check.
- Blind model: the wire swaps the image for a text note and the tool still says "attached" (`S/providers/wire.ts:106`); the owner is only told about images the owner sent (`S/loop.ts:1313-1316`).
- MCP image parts are flattened to `[image image/png]`: `S/plugins/mcp/servers.ts:393-394`.
- `snapshot.ts:162,193` default a missing provider to `'anthropic'` and decide native tool search from `providerCaps(provider)`; no live route has native search (`caps.ts:60-67`). Callers: `S/loop.ts:1096,2173`, `S/context.ts`, `S/plugins/ctxpanel/system.ts:13` (K1 section 4 item 2). BC-1 already feeds `model` to these.
- Web: `S/plugins/web/index.ts:64` has a dead `=== 'anthropic'` check; `SERVER_TOOLS.anthropic` unreachable (`:10-13`). Search tools are wire-specific (legit) but the Claude plan, local, Cursor and Grok get no `web_search` without a Brave key, and the model is told but the owner is not (`:49-68`).
- The core prompt names `computer` to every model (`S/prompt.ts:32`).

Required change:
- Generic hook first (one small core change, plumbing): `ToolDef.requires?: ('vision' | 'imageResults')[]` in `S/tools/types.ts`, evaluated in `shown()` inside `S/snapshot.ts` (`snapshot.ts:~167`) with `capsOf(o.model)` when a model is given. A missing model means "all met" (today's behaviour, so `toolrefs.test.ts` holds). Also: when a model is given and `capsOf(model).tools` is false, `buildSnapshot` returns no tools. Both are one generic filter; no feature names in snapshot.ts. Replace the `?? 'anthropic'` default at `snapshot.ts:162,193` by "no provider means no provider-specific list" and read `toolSearch` from the model's caps.
- Plugins declare `requires` on image-producing tools: `boathouse-browser` (screenshot action stays text-capable; split the action so only the image part needs vision, or return the page text with a plain note), `computer` `box_view_image`, `files` `attachment_read` image mode, `genui` preview, `devicepanel` screenshot. Text-only paths stay.
- `S/plugins/mcp/servers.ts`: map `image` parts to `c.attach` so models with `imageResults` see them; blind models get the existing note.
- Owner notice, once per turn, when a tool result carries an image and the model cannot take it. This needs a generic hook (an `onToolImageDropped` style callback on the wire, or the loop's existing notice call generalised); add the hook as its own first commit and keep the notice text in a plugin.
- `S/plugins/web/index.ts`: remove the dead `anthropic` branch and the `=== 'anthropic'` check; add a Health/Settings hint "web search needs a Brave key on this model" when the search slot yields no `web_search`. A key-free search source is optional (owner decision 4).
- `S/prompt.ts:32`: do not edit; the guide text lives in the `computer` plugin's `guide`, which BC-1 and `toolrefs.test.ts` already keep in step. If the core line still names the tool for models that lack it, move it behind an existing prompt hook in a separate generic-hook commit.

Tests:
- Fakes: `snapshot.test.ts`: a vision-only tool is absent for a blind model and present with no model; `tools:false` override gives an empty list; the context panel (`ctxpanel/system.ts`) and the turn build the same list for the same model (one test over both call sites). Loop test with `FakeClaude`: a blind model plus an image tool result posts one owner notice per turn. MCP test: a fake server returning an image part is attached for a vision model, noted for a blind one. `toolrefs.test.ts` unchanged and green.
- Web test: no key, non-OpenAI model: hint shown, `web_fetch` present.
- Manual QA: a text-only local model in the app: no screenshot tools offered, chat says so once, the model still uses shell, files and fetch.

Blocking in review:
- Any model or provider name in the new filter.
- Feature code in `snapshot.ts` or `loop.ts` beyond the generic filter and notice call.
- A tool that becomes hidden with no notice or hint.
- A different tool list between the turn and the context panel.

Depends on: BC-1 (`SnapshotOpts.model`, same call sites, `snapshot.ts`, `types.ts`). MA-3 (`tools` override and `imageResults`). bot-full-control.md tree mode: if it lands first, its `screenMode` uses the same `capsOf` flags; both edit `S/plugins/computer/index.ts` and `S/snapshot.ts`, so land MA-4 before or after as a single sequence, never in parallel.

### MA-5: Background work runs on any model

Findings:
- `lowModel` is the one design all helpers use (`S/settings.ts:611-617`; callers listed in 1-gates 1.4); no helper names a model. The gaps are underneath it.
- Tiers are fixed ids: `S/providers/models.ts:79-91` (`TIERS`, `OPENAI_DEFAULT`, `FIREWORKS_LOW`), `S/routing.ts:11` `MEDIUM` has `claude-cli` and `openai` only. `tierModel` keeps the Bot's own model for any other route (`models.ts:95`). `migrateOpenAi` rewrites a stored id by name at boot (`models.ts:168-173`).
- `lowFallback` skips `claude-cli` and a connected `openai` (`S/plugins/local/index.ts:191`).
- `review()` needs structured output; the local wire sends `response_format: json_schema` with no fallback (`S/providers/fireworks.ts:119-131`); the OpenAI wire sends strict (`openai.ts:106-111`); CLI chats parse JSON from text with `reviewJson` (`S/plugins/cli-chat/client.ts:158,416-447`).
- Auto mode waits 3000 ms (`S/automode.ts:14-15`) and any error becomes "ask"; a CLI-backed Background spawns a process (`cli-chat/client.ts:416-432`), so it likely always times out (UNVERIFIED, no timing run). Cursor and Grok are never offered as Background (`S/providers/background.ts:27`).
- Stale comment: `S/providers/background.ts:6-8` says the plan is attended-only; it is not (`claude-plan/client.ts:769`).
- Single-slot local servers may serialise chat and helpers (UNVERIFIED, K1 section 4 item 9).

Required change:
- `S/providers/models.ts`: `tierModel(provider, 'low')` reads the provider's listed models and picks the cheapest priced one (`priceOf`), else the cheapest listed by size hint, else the medium one; `TIERS` stays only as the fallback when no list is cached. `S/routing.ts`: drop `MEDIUM`, same lookup. `migrateOpenAi` runs only when the id is no longer in the provider's own list, not by name pattern.
- `S/providers/fireworks.ts` and `S/providers/wire.ts`: when `capsOf(model).structuredOutput` is false, `review()` asks for JSON in the prompt and parses with `reviewJson` (move it from `cli-chat/client.ts` into `wire.ts`). On a 400 about `response_format`, retry once in text mode and record `structuredOutput: false` as a session-only learned value (not written to settings).
- `S/plugins/local/index.ts:191` `lowFallback`: also offer a local model for a `claude-cli` Bot when the plan is off. Never a silent switch for Automatic (K1 correction): it may only be returned when the Bot's own provider cannot run at all.
- `S/automode.ts`: no edit. If the Background model's client reports `slow` (CLI chat), Auto uses the owner's "ask" fallback and says why. Do this through the existing client capability object, not by name.
- Fix `background.ts:6-8` comment.
- Health shows which model the helpers use and "runs only when you are in the chat" for Cursor and Grok Bots (policy, not capability).

Tests:
- Fakes: `models.test.ts` low tier from a fake list (cheapest priced; no prices; empty list falls back to `TIERS`); fake local server that rejects `response_format` gets the retry and parses text JSON; one that accepts it gets the schema path; `reviewJson` unit tests moved with it; `lowFallback` cases (plan off plus local running; plan on; Automatic never changed for a working provider). Auto mode test: slow client leads to "ask" with a reason.
- Manual QA: local-only user, titles and memory capture produce output.

Blocking in review:
- A model id added to `TIERS` or `MEDIUM`.
- A silent Background switch.
- Writing a learned capability into the owner's settings.

Depends on: MA-3 (`structuredOutput` flag, `caps.ts`, `fireworks.ts`), MA-1 (`settings.ts`), MA-2 (`models.ts`: the provider registry). Land after all three.

### MA-6: Small windows and long loops

Findings:
- Only two screenshots are kept in history, fixed: `S/loop.ts:1610` (`pruneImages(..., 2, ...)`); `ToolDef.keepImages` is a boolean (`S/tools/types.ts:143`). A 32K local model (`caps.ts:34,94`) with a screenshot loop fills fast.
- Context clearing for models without native editing works at request time: `S/loop.ts:1613-1623`; `ctxtree` defaults on when `contextEditing` is false (`S/plugins/ctxtree/tree.ts:16`).
- The full tool list and prompt are sent regardless of window. Native deferred tool search is Claude-API only and dead; the local `tool_search` starts above 15 tools (`S/snapshot.ts:14,196`).
- Page map and tree budgets are a fixed 8000 tokens (`S/plugins/computer/pagemap.ts:9`); K2 M3: it can exceed a small window.
- Thinking state is replayed only when the same model ran it (`S/providers/openai.ts:26-31`), so a Bot that changes model loses reasoning state quietly (K1 item 5).

Required change:
- Generic hook: let a tool say `keepImages: number | boolean`, and let the loop's call at `loop.ts:1610` read a value from a function `imageBudget(model)` provided by a plugin hook, not computed in the loop. Default plugin: 2 images for windows above 100K, 1 below 64K. No model names.
- `S/plugins/computer/pagemap.ts` (and the tree budget in bot-full-control.md): budget = clamp(5 percent of `capsOf(model).contextWindow`, 1500, 8000) tokens (K2 correction 10). The model reaches the tool through `ToolCtx` or the closure BC-1 and tree mode use.
- Small window rule: below about 64K, turn on local tool search at a lower tool threshold. This is a value in `S/snapshot.ts`'s existing constant read from caps; measure first how much of 32K the prompt and tools use (UNVERIFIED) and record the numbers in the PR.
- Notice, once per Bot, when the model changes and reasoning state was dropped (generic notice call, plugin text).

Tests:
- Fakes: `loop` test with a 32K fake model and ten screenshot results keeps the budgeted number of images; budget function table over windows (32K, 128K, 1M); pagemap budget test for a 32,768 window; snapshot test that tool search starts earlier for a small window; model-switch notice test.
- Manual QA: a real 32K local vision model completes a short browser task in a bot computer without overflow errors.

Blocking in review:
- Hard-coded model names or window thresholds outside one constants block.
- Raising any fixed cap for large models silently (the 60-action cap and the Mac cap `S/plugins/computer/desktop.ts:9,193` stay fixed).

Depends on: MA-3 (window source), BC-1 and bot-full-control.md tree packages (`computer/pagemap.ts`, `computer/tool.ts` order). `S/loop.ts` hook goes in as its own generic-hook commit before the plugin change.

## 4. Open owner decisions

True owner calls only (money, accounts, data):

1. Bring back hosted API-key routes (MA-2)? The 2026-11-28 removal was deliberate (`7a1a93e3b`); I could not find the reason. The plugin makes the owner or users paste keys for paid hosts, and hosted usage then bills outside the app while cost shows only what prices are known (MA-3). Decide: ship MA-2, ship it behind Dev mode, or keep `local` Other server only. Without MA-2 a Gemini-only or DeepSeek-only user has no route.
2. Direct Anthropic API-key route (own Messages wire)? Money and account. Not in this plan: the Claude plan already serves Claude, and a key route is a separate package and an owner call. UNVERIFIED reason for removal.
3. Probe or test button (MA-3, optional): it spends the user's tokens on their endpoint. Default is a Dev-mode button, never automatic. Confirm.
4. Key-free web search (MA-4, optional): a keyless source avoids a Brave account but scraping a search page may break a site's terms and breaks often. Decide between a Brave key (account) and a keyless source, or leave the hint only.

Decisions taken in this design (reversible, listed so the owner can veto):
- Cursor and Grok are kept out of `computer` through the capability `imageResults`, not by name (MA-3). They qualify for the text-only tree mode in bot-full-control.md only if that design says so; the live image check is a gated test, not an owner call.
- Plan off means the default model may move to a connected route at read time (MA-1); the stored value is never rewritten.
- Hosted-endpoint cost stays "unpriced" unless the owner or the list supplies a price; no billing data is stored anywhere new.
