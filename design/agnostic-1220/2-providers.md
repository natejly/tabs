# Provider capability matrix and the gap to "any model"

Read-only research, 2026-12-20. Source: `/Users/natejly/Desktop/personal-agent/wt.noindex/int-base-1220` (origin/build, f1961cda9). Paths are relative to that root. `server/` below means `packages/server/src/`. Builds on `audit-1219/design/computer-tool-providers.md` (all its provider line numbers re-checked and still hold). BC-1 is treated as landing (spec `audit-1219/qa/fix-BC-1.md`); not redone here.

## 0. Short answer

- Five providers route today: Claude plan (`claude-cli`), ChatGPT login (`openai`), Local (any OpenAI-compatible server, `local`), Cursor CLI chat (`cursor`), Grok CLI chat (`grok`). See `server/providers/router.ts:19-28` and `server/providers/models.ts:7,14-22`.
- Every pasted-API-key route was deliberately removed on 2026-11-28 (commit `7a1a93e3b`, "Remove pasted API-key providers and claude-code apiKey auth", 56 files). The ids `anthropic`, `fireworks` and owner-defined custom providers still exist as types and settings, but `splitModel` sends all of them to the Claude plan (`server/providers/models.ts:19-21`).
- The `local` provider takes one saved http(s) URL plus an optional sealed key. So it can reach a hosted OpenAI-compatible endpoint in principle, but model listing sends no auth header, the base always gets `/v1` appended, and there is one endpoint only. In practice it works for localhost servers and for hosts whose `/models` is public.
- There is no direct Anthropic API-key provider.
- "Any model" needs one generic multi-endpoint OpenAI-compatible provider plugin (revive the removed 2026-11-09 design) and a small hook change so the router and `splitModel` consult a registry instead of a hard-coded list. A native Anthropic API wire is optional.

## 1. Where things live

| Piece | Evidence |
|---|---|
| Router picks client by `provider:` prefix | `server/providers/router.ts:19-29` |
| `openai` -> `createOpenAI` with no key, plan token only | `server/providers/router.ts:17`, `server/plugins/chatgpt/session.ts:251` (`apiKey: () => undefined`), `server/providers/keys.ts:57` ("there is no key path") |
| `local` -> `createFireworks` (Chat Completions wire) with `localBase(model)` | `server/providers/router.ts:18`, `server/main.ts:31` |
| `cursor` / `grok` clients are registered by plugins via `setProviderClient` | `server/providers/cliclient.ts:5-8`, `server/providers/router.ts:21-25` |
| Built-in ids | `packages/protocol/src/index.ts:76-78` (`anthropic`, `openai`, `fireworks`, `local`, `claude-cli`) |
| Chat-CLI ids are a hard-coded constant | `server/providers/models.ts:7-9` (`['cursor','grok']`) |
| Picker list (`allProviders`) shows only openai, local, claude-cli, cursor, grok | `server/providers/keys.ts:69-75` |
| Caps endpoint for the Models page | `server/plugins/providers/index.ts:27` (`GET /api/providers/caps`) |
| Coding engines (not chat providers): claude-code, codex-cli, acp-engine (Gemini CLI etc.), cursor-engine | `server/plugins/acp-engine/index.ts:51`, `server/plugins/codex-cli/index.ts:45`, `server/plugins/cursor-engine/index.ts:38`. They run coding sessions; `isCliChat` knows only cursor and grok (`models.ts:7`). Not read in depth. |

## 2. Capability matrix

Legend: Y = supported in code; N = not supported; P = partly. Evidence follows the cell. UNVERIFIED = claimed or coded, with no test against the real service in this repo (a unit test with a fake does not count).

### 2.1 Setup, sign-in, models

| | Claude plan | ChatGPT login (`openai`) | Local (`local`) | Cursor / Grok CLI chat |
|---|---|---|---|---|
| Sign-in | The owner's own `claude` CLI login; in-app `claude auth login` (`server/plugins/claude-plan/signin.ts`, routes `server/plugins/claude-plan/index.ts:49-70`); on/off switch `index.ts:72-78`. No key. | ChatGPT OAuth through `@siwc/local`; tokens sealed with the app's AES key (`server/plugins/chatgpt/session.ts:22-28`); plugin `connect` steps start/paste/cancel (`server/plugins/chatgpt/index.ts:27-40`). Optional API-key fallback is wired to nothing: `apiKey: () => undefined` (`session.ts:251`). | One saved URL + optional key in kv `local_endpoint`, key sealed (`server/plugins/local/index.ts:17-36`); or env `BOATHOUSE_LOCAL_URL` (`index.ts:24`). Owner-only route `PUT /api/local-endpoint` (`index.ts:201-208`). Auto-probes fixed localhost ports (`server/plugins/local/runtime.ts:17`). | The owner's own `cursor-agent login` / `grok login`; no key (`server/providers/keys.ts:25-31`, `server/plugins/cli-chat/clis.ts:42-84`). |
| Model list | Fixed 3 ids `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` (`server/providers/keys.ts:17,52`). No call to any API. | Plan's own list via `listModels()`, chat models only, cached 10 min (`session.ts:123-137`); labels and prices from the built-in catalog `OPENAI_MODELS` (`server/providers/models.ts:59-78`). Ids not in the catalog still work (`session.ts:225`). | `GET <base>/models` on every running server, Ollama via `/api/tags` + `/api/show`; merged, cached 30 s (`runtime.ts:129-141,173-189`, `local/index.ts:137-146`). | `cursor-agent models` / `grok models` text output, parsed defensively, cached 60 s (`server/providers/keys.ts:34-41`, `server/plugins/cursor-cli/models.ts:1-40`). |
| Gate for the picker | `st.enabled && signed_in` (`keys.ts:53`) | any model listed (`keys.ts:60`) | any model listed (`keys.ts:47`) | `enabled && ready` (`keys.ts:38`) |

### 2.2 What each client does on the wire

| Feature | Claude plan | ChatGPT (`openai`) | Local | Cursor / Grok |
|---|---|---|---|---|
| Tool / function calling | Y, owner tools served to the CLI over a loopback MCP host, the CLI's own tools are off (`--tools ""`, `claude-plan/client.ts:66-68`, `claude-plan/mcphost.ts:35-82`) | Y, Responses `function` tools (`server/providers/openai.ts:45-49`) | Y, Chat Completions `tools` (`server/providers/fireworks.ts:49-50`). Whether a given local model really calls tools is not checked: `caps.tools` is `true` for every model (`server/providers/caps.ts:66`). | Y via the same loopback MCP host (`server/plugins/cli-chat/client.ts:22-24,324-325`). Grok merges the owner's own MCP servers and the turn fails on a foreign call (`clis.ts:67`). |
| Parallel tool calls | Recorded `true` (`caps.ts:61`); not gated: "no code gates on it yet" (`caps.ts:16`) | `true` (`caps.ts:64`); Responses API default; UNVERIFIED | `false` (`caps.ts:66`), not gated | `false` (`caps.ts:63`) |
| Images in user messages | Y: `native()` keeps text, image, document blocks (`claude-plan/client.ts:171`); UNVERIFIED against a live CLI for every case (opt-in live suite `claude-plan/live.test.ts:1-2`) | Y, `input_image` (`openai.ts:33,37`); `images: true` (`openai.ts:16`) | Y only if `capsOf(model).vision`, else the wire swaps in `IMAGE_NOTE` text (`fireworks.ts:81`, `server/providers/wire.ts:82,95`) | N: history becomes "[... sent an image you cannot see]" (`cli-chat/prompt.ts:38`); caps vision false (`caps.ts:63`) |
| Images in tool results | Y via MCP image parts (`mcphost.ts:25-28`) | Y, sent as extra user `input_image` items after the outputs (`openai.ts:24,38,42`) | Y if vision: extra user message after the `tool` messages (`fireworks.ts:21,40,45`); UNVERIFIED on real servers | UNVERIFIED: an MCP image part is sent (`mcphost.ts:26-31`), but nothing shows the CLI hands it to its model (`computer-tool-providers.md` section 2) |
| Streaming | Y (`--include-partial-messages`, `client.ts:68`) | Y (SSE, `openai.ts:104,122-135`) | Y (SSE, `fireworks.ts:79-118`, `stream_options.include_usage`; some servers may reject that option: UNVERIFIED) | P: text only, in batches (`cli-chat/client.ts:272-279`); no streamed tool input (`client.ts:25`) |
| Cancel mid-turn | Y: abort signal plus a CLI `interrupt` of one step (`client.ts:537-548,761-765`) | Y: abort signal into fetch (`openai.ts:104`) | Y: abort signal (`fireworks.ts:83`) | P: abort drops the process (`client.ts:349-356`); `interrupt: () => false` (`client.ts:466`) |
| Token usage | Y, from the CLI stream (`client.ts:364,420`) | Y, from `response.usage` incl. cache read/write (`openai.ts:75-81`) | Y if the server returns `usage` (`fireworks.ts:92,65-69`); a server that omits it counts as 0: UNVERIFIED | P: CLI `usage` when present (`client.ts:72,281`) |
| Cost | Table `ANTHROPIC` (`models.ts:38-48`) but billing is "subscription" (`usage.ts:51`) | Catalog prices `OPENAI_MODELS`; the GPT-6.1 Terra price is flagged unverified at `models.ts:62` | None: `tablePrice` returns undefined for `local` (`models.ts:130-136`); only owner overrides or a custom list can price it; the cost shows as $0 (`caps.ts:21`) | None |
| Context window | Table: 1M for recent Claude ids, else 200K (`caps.ts:42-46`); the Claude Code 2.1.334 catalog is the cited source | Catalog `ctx` per id (`models.ts:59-78`, `caps.ts:48-49`); 1.05M for any `gpt-6*` (`caps.ts:45`) | The server's own list: llama.cpp `meta.n_ctx`, vLLM `max_model_len`, LM Studio `max_context_length`, OpenRouter `context_length`, Ollama `num_ctx` (`runtime.ts:110-126`); else 32,768 (`caps.ts:34,94`) | Default 200,000 (`caps.ts:32,94`): a guess, no source |
| Compaction | Own: respawn from a pruned seed past 60% of the window (`client.ts:221,605-608`) | None native. `req.compaction` is not read by the OpenAI wire. The loop does request-time clearing and `trimOldTurns` because `contextEditing` is false (`server/loop.ts:1613-1623`) | Same as OpenAI | Same as OpenAI |
| Reasoning / effort | Y: `--effort` low..max (`client.ts:66-68`) | Y only when the id matches `^(o\d|gpt-[56])` (`caps.ts:53,64`): `reasoning.effort` + encrypted reasoning replay (`openai.ts:54,26-31`) | `reasoning: false` for every local model (`caps.ts:66`), so no effort is sent; owner can flip it (`caps.ts:96`); `reasoning_content` text is shown if the server sends it (`fireworks.ts:96-101`) | N (`caps.ts:63`) |
| System prompt | Y: `--system-prompt` file plus a volatile `<system-context>` block (`client.ts:635`) | Y: `instructions` (`openai.ts:51`) | Y: first `system` message (`fireworks.ts:18`) | P: folded into the prompt text (`cli-chat/client.ts:330`) |
| `review()` / structured output | Y: `--json-schema`, up to a cap of parallel children (`client.ts:74,682-724`) | Y: `text.format json_schema strict` (`openai.ts:106-111`) | Y: `response_format json_schema`, not strict (`fireworks.ts:119-131`); a server without it fails the call: UNVERIFIED | P: "answer with one JSON object" and a parser (`client.ts:416-447`, `reviewJson` `client.ts:159`) |
| MCP tools from owner-added servers | Y: they are ordinary Boathouse tools (`server/plugins/mcp/index.ts:29-30`), then served over the loopback host | Y: same tools become `function` tools; none are provider-gated | Y: same | Y over the loopback host; Grok foreign servers fail the turn (`clis.ts:67`) |
| Attachments (PDF) | Native `document` block not used: `documents: false` (`caps.ts:61`); the text path applies (`server/plugins/files/attach.ts:221-223`) | `documents: false` (`openai.ts:16`, `models.ts:55`); text path | `documents: false`; text path | `documents: false`; "[sent a file you cannot open]" (`cli-chat/prompt.ts:39`) |
| Prompt cache | `true` flag (`caps.ts:61`) | `prompt_cache_key` sent (`openai.ts:51`) | `false` | `false` |
| Web search | Boathouse's own tool via the search slot (`server/plugins/web/index.ts:55-62`) | Built-in `web_search` server tool (`openai.ts:48`, `openaiCaps.serverWebSearch` `openai.ts:16`) | Boathouse's own tool | Boathouse's own tool |
| Unattended / background use | Only attended chats unless the CLI says otherwise (`router.ts:38-44`) | Y | Y | Attended chats only (`router.ts:40`, `cliclient.ts:10`) |
| Plan-limit handling | Y (`PLAN_LIMIT_RE` `client.ts:38`) | Y, with owner-set key fallback that has no key source (`chatgpt/pay.ts:65-142`) | n/a | Y, text match (`cli-chat/client.ts:130`) |

### 2.3 Dormant provider ids (types and settings only, no route)

| Id | State | Evidence |
|---|---|---|
| `anthropic` | In `PROVIDER_IDS`; `anthropic:` ids are rewritten to `claude-cli` by `splitModel`. Its `base()` row (all Anthropic wire flags true) is only reachable through `providerCaps('anthropic')`, which `snapshot.ts:193` uses as the default when no provider is passed. | `protocol/src/index.ts:78`, `server/providers/models.ts:19-21`, `server/providers/caps.ts:60`, `server/snapshot.ts:193` |
| `fireworks` | Remote Fireworks code (`createFireworks`, `listFireworks`) remains; `fireworks:` ids go to the Claude plan. Only used now as the Local wire. | `server/providers/fireworks.ts:12,73,136`, `models.ts:17-21` |
| custom `<slug>:<model>` | `Settings.customProviders` (max 30) and `keyRef` rule still validate (`server/settings.ts:50-56,83`); `registry.ts:14` `customProvider()` is never called; unknown prefixes become the Claude plan. The default branch of `base()` (`caps.ts:67`, `CUSTOM_VISION` `caps.ts:52`) is unreachable for the same reason. | `server/providers/registry.ts:14`, `models.ts:2,19-21` |

Caps fields that exist (`server/providers/caps.ts:9-30`): `contextWindow`, `vision`, `documents`, `tools`, `parallelTools`, `reasoning`, `promptCache`, `priceIn`, `priceOut`, `contextEditing`, `cacheBreakpoints`, `toolSearch`.

## 3. Where each caps value comes from (`capsOf`, `caps.ts:74-100`)

Order of precedence: owner override, then the provider's own model list (noted by `noteModels`, `registry.ts:17`), then the built-in table, then a default.

| Field | Source | Truth level |
|---|---|---|
| `contextWindow` | override `caps.ts:94` > listed > table (`WINDOWS` regexes, OpenAI catalog) > 32,768 local / 200,000 other | Claude and OpenAI: cited docs (`caps.ts:36-39`, `models.ts:51-54`). Local: reported by server, otherwise a guess. |
| `vision` | override > listed > `base()` | Claude, OpenAI: hard `true` for every id (`caps.ts:61,64`), a guess for newer ids. Local: name regex `vl|vision|llava|maverick|scout|gemma-3` (`caps.ts:50`): a guess, so `gpt-4o` via a local-style endpoint reads as no vision. The `listed.vision` path is never filled for local: `listAt` returns only id, label, window (`runtime.ts:129-141`), so `from.vision === 'provider'` never happens. |
| `tools` | constant `true` | Never learned. Only the fallback-model check reads it (`server/claude.ts:352`). |
| `parallelTools` | constant per provider | Never read (`caps.ts:16`). |
| `documents` | constant `false` except `anthropic` (dead) | Read at `loop.ts:1417` and `claude.ts:354`. |
| `reasoning` | override > `base()` (OpenAI regex, `true` for claude/fireworks) | Guess; override exists. `from.reasoning` has only override or built-in (`protocol/src/index.ts:138-150`). |
| `priceIn/Out` | usage price override > model override > table (Anthropic, OpenAI, 3 Fireworks ids) > a custom list's prices | `local` has no table, so $0 unless overridden (`models.ts:119-136`). |
| `promptCache`, `contextEditing`, `cacheBreakpoints`, `toolSearch` | constants per provider | `WIRE_OFF` for all but the dead `anthropic` row (`caps.ts:56`). |

Owner overrides: `Settings.modelOverrides` with only five fields `contextWindow, vision, reasoning, priceIn, priceOut` (`packages/protocol/src/index.ts:94`, validated `server/settings.ts:57-58,84`, edited in `packages/desktop/src/renderer/src/components/ModelDetails.tsx`). There is no override for `tools`, `parallelTools` or `documents`.

Tests: `server/providers/caps.test.ts` pins windows and vision regexes against the table; `server/plugins/local/discover.test.ts` and `runtime.test.ts` use fake servers. None hits a real OpenAI-compatible host. Treat every non-Claude, non-OpenAI cell above as UNVERIFIED against real services.

## 4. Answers

### (1) Can `local` point at any OpenAI-compatible URL, or only localhost?

Any `http(s)` URL is accepted: the route only checks `^https?://\S+$` (`server/plugins/local/index.ts:204`), and `baseFor('openai-compat')` uses it as given (`runtime.ts:96-100`). The sealed key goes out as `Authorization: Bearer` on chat calls (`wire.ts` `postJson`, `server/providers/wire.ts:228-233`; key from `router.ts:18`). So a remote chat call can work. The weak points, each with evidence:

1. Model listing sends no auth header: `get` and `getJson` call `fetch(url, { signal })` only (`runtime.ts:52-64`). `listAt` needs HTTP 200 (`runtime.ts:138`). A host whose `/models` needs a key answers 401, so `up()` says "running" (`runtime.ts:65`) but the list is empty and the picker shows no model. There is no field to type a model id (the removed custom provider had `models?` for this, `protocol/src/index.ts:91-92`).
2. `/v1` is always appended unless the URL already ends in `/v1` (`runtime.ts:98`). This breaks Gemini's OpenAI-compatible base (`.../v1beta/openai`) and any base with a different version path. UNVERIFIED against the real Gemini host (the rule is in code; the host shape is outside the repo).
3. One endpoint only (one `local_endpoint` row, `local/index.ts:17-36`). Two hosted providers at once is not possible.
4. Caps for these models are guesses (section 3): vision by a short name regex, `reasoning` false, no price (the list's prices are never read for `local`; `priceOf` ignores the list for built-in ids, `models.ts:125`), window from the list only if the host reports it under one of the keys at `runtime.ts:110-111`.
5. Chat Completions only, so a model reachable only by Responses API is not covered. `stream_options.include_usage` is always sent (`fireworks.ts:81`); a host that rejects it fails the call. UNVERIFIED.

Practical verdict per target (all UNVERIFIED live; reasoning from code only):
- LM Studio, Ollama, vLLM on localhost: designed for, listing works without auth (`runtime.ts:87-93,166`). vLLM started with an API key would hit point 1.
- OpenRouter (`https://openrouter.ai/api/v1`): URL shape fits; `/models` is publicly readable per OpenRouter's docs, not in this repo; it publishes `context_length` which `reported` reads (`runtime.ts:111`).
- Groq, Together, DeepSeek, Gemini: `/models` needs a key, so no list; Gemini's path also breaks (point 2).

### (2) Is there a direct Anthropic API-key provider?

No. `anthropic:` ids and bare ids resolve to `claude-cli` (`server/providers/models.ts:19-21`). The router has no Anthropic client (`router.ts:16-29`); `openai` is built with `key: () => undefined` (`router.ts:17`). The code that did it was removed in `7a1a93e3b` (2026-11-28). The Anthropic Messages client file is gone from `server/providers/`. A comment still names the Claude plan as "the only Claude path" (`caps.ts:36`). The commit message states no reason; the reason is UNVERIFIED (not stated in the history I read, and I did not read the owner's notes). Only Claude via the owner's CLI login is available.

### (3) What is missing for "any model"

**Providers needed.**
1. One generic OpenAI-compatible provider that supports several named endpoints (base URL, sealed key, optional manual model ids). This covers OpenRouter, Gemini's compat endpoint, DeepSeek, Groq, Together, Fireworks, vLLM, LM Studio, Ollama and most others. This is the main gap.
2. Optional later: a direct Anthropic Messages wire (x-api-key). Only worth it if the owner wants Claude without the CLI; the Claude plan already serves Claude. The old wire flags (`contextEditing`, `cacheBreakpoints`, `toolSearch`) would return with it (`caps.ts:60`).
3. No separate Gemini-native, Mistral-native or xAI-native provider is needed if the compat route works, since each of them offers an OpenAI-compatible endpoint (outside the repo; UNVERIFIED).

**Reuse of what exists.** The 2026-11-09 design (commit `23a98e246`: "router client per provider, model listing with hand-added ids, sealed keys under custom:<id>, Add provider / Edit / Remove UI") is the shape. It can be read with `git show` (read-only). Live scaffolding already present: `CustomProvider` type (`packages/protocol/src/index.ts:82-93`), the settings schema and `custom:<id>` keyRef rule (`server/settings.ts:50-56`), `customProvider()` in the registry (`server/providers/registry.ts:14`), `CUSTOM_ID_RE` (`protocol/src/index.ts:95`), and the e2e spec `packages/desktop/e2e/pr/feat-any-provider.spec.ts` (not read). The Chat Completions client (`createFireworks`) already takes `name`, `base` and `key`, so a per-endpoint client is a parameter change, not new wire code (`fireworks.ts:73-77`).

**How it plugs in under the repo rules** (feature code in a plugin, core only plumbing):
1. New plugin `server/plugins/openai-compat/` (name is a suggestion): manifest, owner-only routes (`denyNonOwner`, as `local/index.ts:202`), the endpoint list, model listing, caps probe. Register in `plugins/builtin.ts:87`.
2. At start it registers one client per endpoint with `setProviderClient(id, client)` (`providers/cliclient.ts:5`). That is the existing mechanism Cursor and Grok use.
3. Generic core hook needed (plumbing, allowed): today `router.pick` has a fixed branch list (`router.ts:20-28`) and `splitModel` knows chat-CLI prefixes from a constant (`models.ts:7-18`). Replace the constant with a small registry of "plugin-provided provider ids" that `splitModel`, `router.pick`, `allProviders` (`keys.ts:69-75`) and `runsUnattended` (`router.ts:38-44`) consult. Without this, any new prefix falls through to the Claude plan.
4. Fix in the local runtime or the new plugin: send the key on `/models`; keep the base URL as the owner typed it (no forced `/v1`); allow typing model ids by hand.
5. UI: Settings > Models, with Dev mode wording where it applies; known option sets (preset: OpenRouter, Gemini, DeepSeek, Groq, Together, Custom) as selects, not free text. Shortcuts, if any, go in `appChords.ts`.

**Credentials, following existing patterns.** Never read or write a plain key.
- Seal with `seal(dataRoot, key)` / `open` (AES-256-GCM, `server/secrets.ts:19-36`), keep only `last4` for display, return nothing but `last4` and "has key". This is exactly the Local endpoint pattern (`local/index.ts:17-36`).
- For per-endpoint rows use the plugin store (`ctx.store<Row>(...)`, as `plugins/secrets/providers.ts:8`) with `keyRef: custom:<id>` semantics kept (`settings.ts:56`). Alternative: a plugin settings field of kind `secret` (`server/plugins/web/index.ts:44`), fine for one key, not for a list.
- Call `rememberSecret` on read so logs and traces redact it (`server/plugins/chatgpt/session.ts:10`, `server/secrets.ts:5`).
- Owner-only routes; no endpoint ever echoes a key (`protocol/src/index.ts:81` states this for the old design).
- A remote URL typed by the owner is allowed by design. An agent must not be able to set or change it, so the routes stay owner-only (`denyNonOwner`, as `local/index.ts:202`).

**How capabilities are learned per model.** Layered, most specific wins, gated on what the model can do and never on provider name or id (this matches the owner direction):
1. Owner overrides (exists: `modelOverrides`, `caps.ts:81,94-96`). Extend `ModelOverride` with `tools`, `parallelTools`, `documents`, and add `vision` as tri-state (unknown, yes, no) so "unknown" is visible in the Models page (`from` already shows the source, `protocol/src/index.ts:138-150`).
2. The endpoint's own model list. Read what the host publishes: context window keys already parsed (`runtime.ts:110-111`); extend to input modalities, supported parameters (tool calling) and prices where a host gives them. Fireworks already shows the pattern: `supports_tools`, `context_length` (`fireworks.ts:136-143`). Which hosts publish which fields is outside this repo: UNVERIFIED, check each live before relying on it.
3. A built-in table for well-known ids (exists for Claude and OpenAI, `caps.ts:42-46`, `models.ts:59-78`); extend it as a hint, never as a gate on provider.
4. Default: unknown vision means no vision, with the existing `IMAGE_NOTE` swap and owner notice (`wire.ts:82`, `loop.ts:1316`); unknown tools means try and let the existing invalid-arguments path handle failure (`wire.ts:128-136`). A one-shot probe (a tiny tool call and a tiny image) after the owner adds a model is a possible fourth source; it is a proposal, not in the repo, and costs tokens.

**Other changes the feature set needs for model agnosticism** (found while building the matrix):
- `capsOf(model).tools` and `.parallelTools` are never read for gating (`caps.ts:16`, `claude.ts:352`). Features that need tools should gate on `caps.tools`.
- `plugins/web/index.ts:64` still branches on `provider === 'anthropic'` (dead branch now). `plugins/computer/index.ts:77` is the provider-name gate BC-1 replaces. Both are provider-name checks that the "never on provider or name" rule forbids; grep for the rest during the rebuild.
- Compaction on non-Claude providers is only request-time clearing and trimming (`loop.ts:1613-1623`), with context-tree on by default when `contextEditing` is false (`server/plugins/ctxtree/tree.ts:16`). A model with a small learned window relies on that path; no test checks it against a real small-window host. UNVERIFIED.
- Cursor and Grok caps are literals (vision false, no effort); Cursor and Grok model rows carry no per-model caps, so a Cursor model that does read images is not usable as one (`caps.ts:63`). The owner override can change `vision` for them (`caps.ts:95`), but BC-1 keeps them out of the screen tool.
- `listedModel` and `noteModels` run for `local` and `openai` only (`keys.ts:46,59`); a new provider must call `noteModels` too or its listed caps are never used.

## 5. Size and risk (rough)

- Generic provider plugin with multi-endpoint settings, sealed keys, listing with auth, manual ids, caps probe: about 8 points, plus 3 for the hook and registry change in core, plus 2 for override fields and UI.
- Main risks: unverified host differences (listing shapes, `stream_options`, `response_format`, image-in-tool-result ordering); weak models misusing tools (existing approval and 60-action cap are provider-independent, see `computer-tool-providers.md` section 3); cost showing $0 for unpriced models (`caps.ts:21`) while a hosted endpoint bills.
