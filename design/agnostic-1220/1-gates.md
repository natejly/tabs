# Where behaviour depends on a provider or model name, not a capability

Read-only research, 2026-12-20. Source: `/Users/natejly/Desktop/personal-agent/wt.noindex/int-base-1220` (origin/build f1961cda9). Paths are relative to the checkout root. BC-1 (the `computer` tool for every vision model) is treated as landed and is not redone here. I searched `packages/server`, `packages/desktop`, `packages/protocol` and `packages/daemon`. Tests were skipped.

Classes: (a) wire format, legitimately per provider. (b) should be a capability check. (c) a feature only one provider gets, with no capability reason. (d) a hard-coded model a user without Claude cannot change.

## 0. How the model layer is built today

- Provider ids: `anthropic`, `openai`, `fireworks`, `local`, `claude-cli` (`packages/protocol/src/index.ts:77-78`), plus chat-only `cursor` and `grok` (`packages/server/src/providers/models.ts:7`). There is no `codex` chat provider.
- `splitModel` maps `anthropic:`, `fireworks:`, bare ids and any unknown prefix to `claude-cli` (`packages/server/src/providers/models.ts:17-21`). So `providerOf()` never returns `anthropic` or `fireworks`.
- The router has three real branches: `openai`, `local`, else the Claude plan client (`packages/server/src/providers/router.ts:26-27`), plus `cursor`/`grok` through their plugins (`router.ts:21-25`).
- `capsOf(model)` already exists and is the declared single source (`packages/server/src/providers/caps.ts:5-9,74-76`). It holds `contextWindow, vision, documents, tools, parallelTools, reasoning, promptCache, contextEditing, cacheBreakpoints, toolSearch` (`caps.ts:9-30`). Owner overrides and the provider's own model list win over the built-in guess (`caps.ts:78-100`).
- Only these call sites read `capsOf` for a decision: effort on the OpenAI wire (`providers/openai.ts:54,110`), images and effort on the local wire (`providers/fireworks.ts:80-81`), the "can't read images" notice (`loop.ts:1316`), PDF vs text (`loop.ts:1417`, `plugins/files/attach.ts:221`), context editing and cache breakpoints (`loop.ts:1613-1623`), context window (`context.ts:13`), the context-tree default (`plugins/ctxtree/tree.ts:16`), and the fallback-model check (`claude.ts:350-356`).
- `forProvider` hooks exist in exactly two plugins: `plugins/computer/index.ts:77` and `plugins/web/index.ts:55`. The hook gets a provider id only (`plugins/types.ts:52`); BC-1 adds the model.

## 1. Hits by area

### 1.1 Provider ids and the router

| path:line | What it does | Class |
|---|---|---|
| `packages/server/src/providers/router.ts:26-27` | Picks the client by provider: `openai`, `local`, else the Claude plan. A model whose prefix is not built in goes to the Claude plan. | (a) for the three wires. See 1.7 for the custom-provider hole. |
| `router.ts:41,46,53` | `limitedUntil`, `prewarm` and `runsUnattended` only ask the Claude client. | (a): only that client has a process and a plan limit. |
| `packages/server/src/providers/models.ts:93` | `warmable(p)` is true for `anthropic` and `claude-cli` only; used at `loop.ts:1071` for prewarm. | (b) prompt caching or a client that can pre-spawn. Low harm. |
| `models.ts:85-90` | `TIERS`: per provider medium and low model ids. Claude: opus 5.5 / sonnet 5.5. OpenAI: `gpt-6.1-terra` for both. Fireworks: glm. Local: `local:default` for both. | (d) |
| `models.ts:95` | `tierModel(provider, tier, own)`: a provider that is not built in (cursor, grok, custom) keeps the Bot's own model for every tier. | (b) fine as a default, but it means a Cursor-only user has no cheaper background model. |
| `models.ts:79-82` | `OPENAI_DEFAULT`, `OPENAI_CHEAP`, `FIREWORKS_LOW` constants. | (d) |
| `models.ts:144` | `SKIP` regex hides `embed|whisper|tts|audio|realtime|...|computer-use` ids from the chat catalog. | (a) name match to find non-chat models. A new non-chat id with another name leaks in. |
| `models.ts:168-173` | `migrateOpenAi`: an unlisted `gpt-3/4/5`, `o*`, `chatgpt` id is rewritten to `OPENAI_DEFAULT`; `OLD_CHEAP` rewrites small old models. | (d) boot-time rewrite of a user's stored model by name. |
| `packages/server/src/routing.ts:11,15` | `MEDIUM` map has only `claude-cli` and `openai`. A Bot on `local`, `cursor`, `grok` keeps its own model for "medium" jobs. | (d) for the two entries. |
| `packages/server/src/settings.ts:605-607` | `globalModel()` returns `DEFAULT_MODEL` (`claude-cli:claude-opus-5-5`, `packages/protocol/src/index.ts:48`) when the stored model is unknown. The comment above it says the untouched default becomes OpenAI when only OpenAI has a key; the code does not do that. | (d) |
| `settings.ts:610-617` (`lowModel`) | Background model: owner pick, else `lowFallback(p)`, else `tierModel(p,'low',m)`. A local Bot stays on its own model. | (d) via TIERS. |
| `packages/server/src/plugins/local/index.ts:191` | `lowFallback` returns nothing for `claude-cli`, `opencode`, cursor and grok, and for `openai` when connected. So a Bot on `claude-cli` with the plan off gets `claude-sonnet-5-5` for background work even when a local server runs. | (d) |
| `settings.ts:498` | Migrates a stored reviewer model named `claude-cli:claude-haiku-5-5` to automatic. | (d) cosmetic migration. |
| `packages/server/src/providers/background.ts:27` | Background options drop every `cursor:`/`grok:` id by regex. | (c) deliberate: those CLI sign-ins run only attended chats (`router.ts:40`). A policy reason, not a capability. |
| `background.ts:31` | "Suggested" background model is the cheapest of `tierModel(p,'low')` ids. | (d) |
| `packages/server/src/plugins/onboarding/models.ts:6-9` | `hasModelRoute` is true only for a shared ChatGPT sign-in or the Claude plan. Local, Cursor and Grok do not count. | (c) |
| `packages/server/src/plugins/health/check.ts:60` | Shows "No model is connected" from `hasModelRoute`; the fix text names only Claude plan and ChatGPT. | (c) |
| `packages/server/src/providers/keys.ts:17` | `CLI_MODELS` lists three Claude ids for the plan. | (a)/(d): the plan's list is hard-coded, not read from the CLI. |
| `keys.ts:71` | `allProviders` lists only `openai`, `local`, `claude-cli`, then cursor and grok. | (a) |
| `packages/server/src/budget.ts:5` | Provider display names for caps: no `cursor` or `grok`. | (b) UNVERIFIED whether a missing name breaks a cap. |
| `packages/protocol/src/localFallbacks.ts:36` | Note logic keyed on `anthropic`, `openai`, `fireworks` prefixes; any other prefix counts as keyed. | (b) |
| `packages/server/src/usage.ts:99`, `loop.ts:1680`, `claude.ts:373` | Billing = local when the id starts with `local:`. | (a) fine. |
| `packages/server/src/claude.ts:341,344` | `onPlan(m)` = starts with `claude-cli:`. The background fallback never picks a plan model. | (a) the plan is the thing that ran out. |
| `claude.ts:340` | A plan limit under a background turn may be answered by another model. | (a) |

### 1.2 Provider-specific tool lists (`forProvider`)

| path:line | What it does | Class |
|---|---|---|
| `packages/server/src/plugins/computer/index.ts:77` | `computer` tool only for `anthropic` and `claude-cli`. | (b) vision. BC-1 fixes it. |
| `packages/server/src/plugins/computer/tools.ts:29` | `box_shell` text without the browsing sentences when `computer` is withheld. | (b) follows the same gate; BC-1 keeps it in step. |
| `packages/server/src/tools/task.ts:23` | A worker allowlist with `box_shell` gets `computer` added whatever the model. | (b) works after BC-1 for vision models. For a non-vision worker model the name is "Unknown tool". |
| `packages/server/src/plugins/web/index.ts:11-12,30` | Server-side search tools are keyed by provider: `anthropic` (never reached, see 1.1) and `openai`. | (a) the OpenAI built-in tool is wire-specific. The `anthropic` key is dead code. |
| `web/index.ts:49` | Slot text: "Anthropic and OpenAI search with their built-in tools; other models use Brave Search when BRAVE_API_KEY is set". | (b) A local or Claude-plan user has `web_fetch` only unless a Brave key exists. There is no key-free search for them. |
| `web/index.ts:64` | The prompt guide for web tools is skipped when `providerOf(...) === 'anthropic'`. That never happens, so every model gets the guide. | (a) harmless, but a dead gate. |
| `packages/server/src/snapshot.ts:162` | `forProvider(o.provider ?? 'anthropic', ...)`: a missing provider is treated as Anthropic. | (b) wrong default; any caller that omits it gets the Claude tool list. |
| `snapshot.ts:193` | `providerCaps(o.provider ?? 'anthropic').toolSearch`: native deferred tool search is decided per provider. The Claude plan gets `toolSearch: false` (`caps.ts:61`) and the local tool-search path. | (a) wire-level, but should read `capsOf(model).toolSearch`; same missing-provider default as above. |

### 1.3 Capability table (`caps.ts`) and where it guesses by name

| path:line | What it does | Class |
|---|---|---|
| `packages/server/src/providers/caps.ts:41,44` | Claude context windows by id regex (`opus-4-7..9`, `sonnet-5+`, `fable-5` get 1M). | (b) acceptable as a table, but only Claude and `gpt-6` have rows (`caps.ts:42-46`). Other models get 200K, or 32K for `local` (`caps.ts:94`). |
| `caps.ts:50,65-66` | Vision for `fireworks`/`local` from a name regex `vl|vision|llava|maverick|scout|gemma-3`. The server's own list and an owner override win (`caps.ts:95`). | (b) name guess. Misses `qwen2.5-vl` only by luck of `vl`; misses `pixtral`, `gemma-4` and other new names. |
| `caps.ts:52,67` | Custom endpoints: wider vision regex including `gpt-4o`, `gpt-5`, `claude`, `gemini`. | (b) name guess. Dead today, see 1.7. |
| `caps.ts:53,64` | OpenAI reasoning (`effort`) from `^(o\d|gpt-[56])`. | (b) name guess. A new OpenAI id outside the pattern gets no effort. |
| `caps.ts:60-61` | `anthropic`/`claude-cli`: vision true, `documents` false for the plan, `reasoning` true. | (a) |
| `caps.ts:62-63` | `cursor`/`grok`: vision false, reasoning false, tools true. | (a) real: their CLIs take text only (UNVERIFIED for MCP images; see the earlier BC-1 note). |
| `caps.ts:66-67` | `local` and `fireworks`: `tools: true` for every model. | (b) A local model without tool calling is sent a tools array anyway. UNVERIFIED how llama.cpp or Ollama answer. |
| `caps.ts:17` | `parallelTools` is "recorded for the picker's sake; no code gates on it yet". | (b) unused. |
| `caps.ts:20` | `promptCache` has no consumer either (only `cacheBreakpoints` is read, `loop.ts:1623`). | (b) unused. |
| `caps.ts:15` | `tools` is only read by the fallback check (`claude.ts:352`), never by the snapshot builder or loop. | (b) |
| `packages/server/src/providers/openai.ts:16`, `fireworks.ts:13` | Wire `Caps` (`images`, `documents`, `serverWebSearch`...) set per client. OpenAI `images: true` for every id; local `images` from the same name regex as `caps.ts`. | (a), but `fireworks.ts:13` uses `VISION.test(model)` directly and ignores the owner override and the server's list; `fireworks.ts:81` does use `capsOf`. Two sources for one fact. |

### 1.4 Background and helper models

Every helper goes through `settings.lowModel(agent)`, which is the one right design. Callers (all use `ctx.claude.review` or `stream`): `automode.ts:106,108`, `decisions.ts:32-33`, `plugins/memory/facts.ts:112`, `plugins/memory/decide.ts:90`, `plugins/optmem/optmem.ts:430`, `plugins/activity/index.ts:32`, `plugins/agents/botid.ts:65,75,96,187`, `plugins/steerack/ack.ts:42`, `plugins/proactive/greet.ts:21`, `plugins/routines/watch.ts:88`, `plugins/crew/route.ts:55`, `plugins/core/ctxindex.ts:82`, `plugins/meetings/{live,model,assist}.ts`, `plugins/claude-code/{autotitle,branchname,routes.review,routes.git}.ts`, `approvals.ts:139`, `tools/task.ts:99,163`.

What this means: no helper names a model. The only hard-coded tier is `TIERS` (class d, 1.1). Two caveats:
- `plugins/memory/facts.ts:189` skips boot catch-up when the background model's provider is not connected (a correct capability-style check).
- `review()` needs structured output. The local wire sends `response_format: json_schema` (`providers/fireworks.ts:120-124`) with no check that the server supports it; the OpenAI wire sends strict `json_schema` (`providers/openai.ts:108-111`); the Claude plan passes `--json-schema` (`plugins/claude-plan/client.ts:694`); Cursor and Grok parse JSON out of text (`plugins/cli-chat/client.ts:158,416-447`). There is no `structuredOutput` cap, so a local model that ignores `response_format` fails every helper. UNVERIFIED how common.

### 1.5 Hard-coded non-chat models (voice, audio, embeddings)

| path:line | What it does | Class |
|---|---|---|
| `packages/server/src/plugins/transcription/key.ts:4` | `getOpenAiKey` always returns `undefined` ("pasted keys are gone"). | (c) The OpenAI branches below are dead. |
| `plugins/voice/speech.ts:27,53` | Text to speech calls OpenAI `gpt-4o-mini-tts` with `getOpenAiKey`; no key means no TTS. | (c)/(d) No other TTS engine exists. |
| `plugins/voice/index.ts:109` | Reports `tts: { engine: 'local', voices: [] }` when there is no key: an empty voice list. | (c) Spoken replies are off for everyone. |
| `plugins/voice/live.ts:19,120` | Live dictation uses OpenAI `gpt-live-transcribe`; the renderer falls back to file transcription. | (c) dead without a key. |
| `plugins/transcription/transcriber.ts:17,23` | `gpt-transcribe`, legacy `gpt-4o-transcribe`. | (c) dead without a key. Local whisper takes over (`plugins/transcription/index.ts:17-20`), good. |
| `plugins/transcription/index.ts:52`, `plugins/builtin.ts:94` | Default transcriber slot is `openai`; falls back to local whisper. | (d) works, but the default points at a dead engine. |
| `plugins/retrieval/openai.ts:6,9-20`, `plugins/retrieval/fireworks.ts:9`, `plugins/builtin.ts:95` | Embeddings: default slot `openai` (`text-embedding-3-small`), `fireworks` (`qwen3-embedding-8b`). `resolve()` rewrites both to `local` (`plugins/retrieval/index.ts:32`). | (d) Local EmbeddingGemma needs `llama-server` (`plugins/retrieval/llama.ts:16-21`: Homebrew). Search is keyword-only without it. |
| `packages/server/src/plugins/meetings/index.ts:48`, `assist.ts:31` | Question check modes `off`, `local`, `openai`; the `openai` mode actually asks the background model. | (b) label says OpenAI, behaviour is the background model. Misleading only. |

### 1.6 The Claude plan and CLI-chat clients

| path:line | What it does | Class |
|---|---|---|
| `packages/server/src/plugins/claude-plan/client.ts:500,694` | Strips `claude-cli:` and spawns the `claude` CLI. | (a) |
| `plugins/claude-plan/mcphost.ts:26-28` | Tool-result images become MCP image parts. | (a) |
| `packages/server/src/errors.ts:203`, `claude.ts:150`, `providers/background.ts:11-19` | Plan models do not run unattended (routines, heartbeats, wakes); the UI offers a Background model instead. | (c) policy, not capability. A Claude-only user has no unattended Bot work until they add a second model. |
| `packages/server/src/plugins/cli-chat/client.ts:458`, `router.ts:40` | Cursor and Grok run only attended chats. | (c) same policy. |
| `plugins/cli-chat/client.ts:24` | `toolChoice: 'none'` is ignored by the CLI chat client. | (a) |
| `plugins/cli-chat/prompt.ts:38` | A user image becomes "[... sent an image you cannot see]". | (a) correct for vision false. |
| `plugins/cursor-cli/models.ts:40`, `plugins/grok-cli/models.ts:46` | `FOREIGN` regex keeps another provider's ids and Claude aliases out of the CLI's model arg. | (a) |
| `packages/server/src/plugins/claude-code/*` (`ownerstart.ts:38`, `handoff.ts:190`, `ctxcalc.ts:21-22`, `claudemodel.ts:10`) | Coding-session engines, with opus/sonnet/haiku aliases. | Out of scope: coding engines, not the chat model layer. Listed so nobody re-searches them. |

### 1.7 Custom providers: a silent hole

`packages/server/src/settings.ts:24,51` still accepts configured custom providers, and `caps.ts:67` has a default branch for them. But `splitModel` sends any non-built-in prefix to `claude-cli` with the id rewritten to `claude-opus-5-5` (`providers/models.ts:19-21`), and the router has no branch for them (`router.ts:26-27`). So a custom OpenAI-compatible endpoint cannot run, and a stored `myprov:model` id silently runs Claude. The only free-form route left is the `local` provider with the "Other server" runtime (`plugins/local/runtime.ts:9-12`). Class (c). UNVERIFIED whether the UI still lets an owner add a custom provider.

### 1.8 Desktop UI

| path:line | What it does | Class |
|---|---|---|
| `packages/desktop/src/renderer/src/components/ComposerModel.tsx:70,77` | `useEffortSupport`: effort is always shown for `anthropic:`/`claude-cli:`, else it asks `api.modelCaps`. | (b) The Claude shortcut is redundant (caps say reasoning true) and hides a future Claude model without effort. |
| `ComposerModel.tsx:19-20,36-39` | Rail icons, logos and titles per route (`claude-cli`, `chatgpt`, `local`, `grok`, `cursor`). | (a) cosmetic branding. |
| `ComposerModel.tsx:97` | `LEGACY` regex folds old families (`claude-3`, `gpt-4`, `o1`, `llama-3`) into a collapsed section. | (b) cosmetic, by name. |
| `packages/desktop/src/renderer/src/components/ModelSelect.tsx:27-28,40,46` | Groups models by pay route; `routeOf` special-cases `cursor`/`grok` by prefix. | (a) |
| `packages/desktop/src/renderer/src/components/onboarding/Connect.tsx:15-16`, `connectLogic.ts:3` | Onboarding offers only "Claude plan" and "ChatGPT plan". No local server, no Cursor or Grok. | (c) |
| `packages/desktop/src/renderer/src/lib/makerOf.ts:7-12` | Maker logo from the model id (`gemini`, `llama`, `qwen`...). | (a) cosmetic. |
| `packages/desktop/src/renderer/src/components/ModelDetails.tsx:20-58` | Dev mode lets the owner correct context window, vision, reasoning, price per model. | Good: this is the escape hatch for every class (b) guess. |
| `packages/desktop/src/renderer/src/plugins/claude-code/tab/{labels,modelPickerModel,subagentModel}.ts` | Friendly names and legacy folds for coding sessions. | Out of scope (coding engines). |
| Attachments UI | There is no read of `caps.vision` before send; the owner learns only from the notice after the turn (`loop.ts:1316`). | (b) |

`packages/daemon`: grep for claude, openai, anthropic, opus, sonnet, haiku, gpt- found no model or provider gate. Nothing to fix there.

## 2. What breaks today for a user without Claude

**ChatGPT login only**
- A new Bot, and any chat with the untouched setting, starts on `claude-cli:claude-opus-5-5` (`packages/protocol/src/index.ts:48`, `settings.ts:605-607`). It fails with "Turn on Claude plan" (`router.ts:27`) until the owner picks a ChatGPT model by hand.
- BC-1 gives them `computer`. Without BC-1, no screen (`computer/index.ts:77`).
- Web search works through OpenAI's built-in tool (`web/index.ts:12`).
- No spoken replies (TTS dead, 1.5). Dictation falls back to local whisper.
- Search embeddings need Homebrew `llama-server` or fall back to keyword (1.5).
- Medium and low jobs use `openai:gpt-6.1-terra` (`models.ts:79-81,87`); if the ChatGPT account does not serve that id, helpers fail. UNVERIFIED which ids a plan serves.

**Local model only**
- Onboarding and Health say no model is connected (`onboarding/models.ts:6-9`, `health/check.ts:60`) although chat works.
- The default model is Claude, so the first chat fails until a local model is picked. Helpers for a Bot still on `claude-cli` ask Claude Sonnet because `lowFallback` skips `claude-cli` (`plugins/local/index.ts:191`).
- `capsOf('local:...')` says `tools: true`, `reasoning: false`, `parallelTools: false` (`caps.ts:66`); the window is 32K unless the server reports it (`caps.ts:34,94`). The tool list is not shrunk for a small window. UNVERIFIED how much of 32K the system prompt and tools use.
- No web search without a Brave key (`web/index.ts:49`). `computer` only when the model is vision (after BC-1).
- Helpers need `response_format: json_schema` support from the server (1.4).

**Cursor or Grok only**
- Health says no model (same `hasModelRoute`). Routines, heartbeats and wakes cannot run (`router.ts:40`). Background work stays on the same CLI model (`models.ts:95`) or finds no model.
- No images, no `computer` (vision false), no effort picker, no PDF.
- Prompt-cached tool search does not apply; tools are served over MCP (`plugins/cli-chat/client.ts:324`).

## 3. Top 15 fixes, most important first

1. **Pick the default model from what is connected.** `globalModel()` returns Claude when the stored model is the untouched default and the plan is off. Smallest change: if the stored value equals `DEFAULT_MODEL` and no Claude plan is enabled, return the first model from `usableModels()` (ChatGPT, then local, then Cursor or Grok). Files: `packages/server/src/settings.ts`, `packages/server/src/providers/keys.ts` (helper only).
2. **Count every route in `hasModelRoute`.** Replace the two-way check with "any provider in `allProviders()` is connected", and reword the Health fix text. Files: `plugins/onboarding/models.ts`, `plugins/health/check.ts`, `desktop/.../onboarding/Connect.tsx` (add a "Local model" row and an "Other CLIs" hint).
3. **Make the background model follow what works.** In `lowModel`, if the Bot's provider cannot run (plan off, not signed in), use `backgroundChoices().suggested`, then the Bot's own model. Today `lowFallback` skips `claude-cli` (`local/index.ts:191`). Files: `settings.ts`, `plugins/local/index.ts`, `providers/background.ts`.
4. **Read the live model list for the low tier.** Replace the hard-coded `TIERS` low ids with: the cheapest priced model the provider lists (`priceOf`), else the medium one. Keep `TIERS` only as a fallback. Files: `providers/models.ts`, `routing.ts` (drop `MEDIUM`, same lookup).
5. **Gate tool lists on `capsOf(model).tools`.** If a model cannot call tools, send none and say so in a notice. Smallest: `loop.ts:1096` passes the model; `snapshot.ts` returns an empty list when `!capsOf(o.model).tools`. Also let the local model list set `tools` from the server's metadata where it reports it. Files: `snapshot.ts`, `loop.ts` (parameter only), `providers/caps.ts`, `plugins/local/index.ts`. Depends on BC-1's model plumbing.
6. **Decide native tool search from `capsOf(model)`, not the provider id, and drop the `?? 'anthropic'` default.** Files: `snapshot.ts:162,193`.
7. **Fix the web plugin's dead Anthropic branch and give non-OpenAI models a search.** Key `SERVER_TOOLS` by a `serverWebSearch` capability, delete the `=== 'anthropic'` guide check, and add a key-free search provider (for example a plain HTML search through `web_fetch`) as the default when no Brave key exists. Files: `plugins/web/index.ts`, `plugins/web/tools.ts`, `providers/caps.ts` (add `serverWebSearch`).
8. **Route custom OpenAI-compatible endpoints again, or refuse them clearly.** Smallest: make `splitModel` return a configured custom provider id and add one router branch that builds a `createFireworks` client with the provider's base URL. If that is not wanted, drop `customProviders` from the schema and show "use Local > Other server". Files: `providers/models.ts:14-22`, `providers/router.ts`, `settings.ts:24,51`.
9. **Add a `structuredOutput` capability and a text fallback for helpers.** When false (default for `local`), `review()` asks for JSON in text and parses it with `reviewJson` (already used by `plugins/cli-chat/client.ts:158`). Files: `providers/caps.ts`, `providers/fireworks.ts`, move `reviewJson` to `providers/wire.ts`.
10. **Give every user a text-to-speech engine that needs no OpenAI key.** Add a `speech` slot with a local engine (the browser's `speechSynthesis` in the renderer is the cheapest) and report real voices. Files: `plugins/voice/speech.ts`, `plugins/voice/index.ts:109`, `desktop/.../plugins/voice/TalkHost.tsx:98`.
11. **Replace name regexes with data where the provider sends data.** For `local`, read vision from the server's own model metadata first (already preferred at `caps.ts:95`) and make `fireworks.ts:13` call `capsOf` instead of its own `VISION` test. Widen `VISION` and `REASONING` to the current families or move them to a table the owner can extend. Files: `providers/caps.ts`, `providers/fireworks.ts`.
12. **Shrink the prompt for small windows.** If `capsOf(model).contextWindow` is under about 64K, force local tool search (deferred tools) and a shorter guide. UNVERIFIED how the prompt sizes today, so measure first. Files: `snapshot.ts`, `prompt.ts` (only through an existing generic hook).
13. **Show vision and effort from caps in the composer before send.** Warn when an image is attached and `caps.vision` is false; drop the Claude shortcut in `useEffortSupport` so every model follows caps. Files: `desktop/.../components/ComposerModel.tsx`, composer attach code.
14. **Use `parallelTools` and `promptCache`, or delete them.** Serialise tool calls when `parallelTools` is false; use `promptCache` for `warmable` instead of the provider list. Files: `loop.ts` (tool execution only if a generic hook exists), `providers/models.ts:93`, `providers/caps.ts`.
15. **Say plainly which features are policy, not capability.** Plan and CLI models not running unattended (`errors.ts:203`, `router.ts:40`) is a policy; show it in the model picker and in Health as "runs only when you are in the chat", and let the owner pick a Background model in onboarding. Files: `desktop/.../components/ModelSelect.tsx`, `plugins/health/check.ts`.

## 4. UNVERIFIED items

- Whether Cursor and Grok CLIs pass MCP images to their model (carried over from the BC-1 research).
- How llama.cpp, Ollama and LM Studio answer a request with `tools` for a model that cannot call them, and a `json_schema` response format they do not support.
- Whether the UI still lets an owner add a custom provider (1.7).
- Which model ids a ChatGPT login actually serves, so whether `gpt-6.1-terra` is always valid for the low tier.
- Whether `budget.ts:5` missing `cursor`/`grok` names affects any cap.
- How much of a 32K window the system prompt and tool list use for a local model.
