# LLM and model calls

An inventory of every model call Boathouse can make. It covers generation, quick checks, embeddings, speech, external coding CLIs, on-device models and dev scripts. It was built by reading the code on `build` at `75a067b7c` (2026-11-24), plus the model-call changes in PRs #1202 to #1205. Paths are relative to `packages/server/src/` unless they start with `packages/`, `ios/` or `scripts/`. Line numbers are approximate anchors. Anything not confirmed in code is marked **UNCERTAIN**.

Terms used below:

- **Bot model**: `settings.modelFor(agent)`. That is `agent.model`, else the global model. The default is `claude-cli:claude-opus-5-6` (`DEFAULT_MODEL`; `LEGACY_DEFAULT_MODEL` is sonnet-5-5 and is treated as the untouched default).
- **lowModel / the Background model**: `settings.lowModel(agent?)` in `settings.ts`. THE one setting for every cheap or secondary call (Settings > Models > Background model, stored as `reviewerModel`). The order is:
  - the owner's `reviewerModel`, when it differs from `anthropic:claude-haiku-5-5` (that value is only the "Automatic" sentinel) and its provider is known, even when that is a different provider from the Bot;
  - a local Bot keeps its own model;
  - `lowFallback`, a local model when the Bot's provider has no key (and, for OpenAI, no ChatGPT plan) and a local runtime is running;
  - the low tier of the Bot's provider (see [Defaults and tiers](#defaults-and-tiers)). Custom-provider Bots have no tiers and keep their own model.
- **payFor**: `plugins/chatgpt/pay.ts`. It decides whether an OpenAI Responses call is billed to the ChatGPT plan or to the API key (see [Billing](#billing-chatgpt-plan-vs-api-key)).
- **ledger**: a row in `usage_calls`, recorded by `withGuards` (`claude.ts` `withGuards`) or by a direct `ctx.usage.record`. See [Usage ledger](#usage-ledger).

> **Voice archived (2026-11-26).** Rows for voice turns, the voice lookup, live call transcription, text to speech, the desktop read-aloud and the iOS hold-to-talk and read-aloud (#6, #7, #30, #31, #37, #39, #40) describe code that was removed; see `docs/archive/voice.md`. File transcription (#28, #29) now lives in `plugins/transcription/` and serves Meetings only. Old ledger rows with source `voice`, `tts`, `realtime` and `voice-end` still read.

> **One Background model (2026-11-12).** Every cheap or secondary call (activity line, memory, ctxindex, optmem, botid, meetings notes and assist, steer ack, main Bot router, heartbeat and proactive gates, voice end-of-call, Auto-mode classifier, approvals auto-review, Claude Code quick check, fast voice turns, plain `task` workers) resolves its model through `settings.lowModel(agent)`. The per-provider `FAST` table, `activity.model`, meetings `notesModel` / `assistModel` and `quickChecks` are gone.

## Summary table

| # | Feature | Where | Provider | Default model | API | Billing | Stream |
|---|---|---|---|---|---|---|---|
| 1 | Main chat turn (also routines, task results, wake) | `loop.ts:1406` `converse` | Bot's provider | Bot model (`claude-opus-5-6`) | Anthropic Messages / OpenAI Responses / chat completions (Fireworks, local, custom) / Claude plan CLI | Anthropic key; OpenAI via payFor; Fireworks key; local free; Claude plan and OpenCode through the owner's login | yes |
| 2 | Sub-agents, `task`, `ask_bot`, `run_in_background` workers | `tools/task.ts:145` to `runConversation`; tiers in `routing.ts` | Bot's provider, except a plain `task` worker (`lowModel`'s) | plain `task`: `lowModel(persona)`; `ask_bot`: persona model; routed jobs: a tier from `routeJob` | same as #1 | same as #1 | yes |
| 3 | Heartbeat turn | `heartbeat.ts:146` | Bot's provider | Bot model (full, effort low); a Claude plan Bot runs it on the Background model | same as #1 | same as #1 | yes |
| 4 | Prompt-cache prewarm | `loop.ts:969` `prewarm`, `plugins/voice/thread.ts:198` `prewarmVoice` | Anthropic; Claude plan (process pre-spawn only) | Bot model (+ `lowModel` on voice, same provider only) | Messages, `max_tokens:0` (Anthropic) | Anthropic key; none for the Claude plan | no |
| 5 | (removed) Steer/parallel triage | none | none | none | none | none | none |
| 6 | Voice spoken turn | `plugins/voice/thread.ts:290` `converse` | Bot's provider | `routeVoiceModel`: `lowModel` or Bot model | stream | per provider | yes |
| 7 | Voice lookup answer | `plugins/voice/thread.ts:264` `answerLookup` | Bot's provider | same as #6 | stream | per provider | yes |
| 8 | Meetings live assist (overlay) | `plugins/meetings/assist.ts:62` | Bot's provider | `lowModel(agent)` | stream | per provider | yes |
| 9 | Approval auto-review | `approvals.ts:124` `autoReview` | lowModel's | lowModel | review (JSON schema) | per provider | no |
| 10 | Claude Code tool-call judge | `plugins/claude-code/policy.ts:740` `review` (`judgeTool`, `judgePlan`, `judgeAnswers`) | Bot's provider | Bot model (`modelFor`) | review | per provider | no |
| 11 | Library/context index summaries | `plugins/core/ctxindex.ts:81` | lowModel's | lowModel | review | per provider | no |
| 12 | Memory capture at turn end | `plugins/memory/facts.ts:107` `captureTurn` | lowModel's | lowModel | review | per provider | no |
| 13 | Memory ADD/UPDATE/SUPERSEDE decision | `plugins/memory/decide.ts:86` `decideMemory` | lowModel's | lowModel | review | per provider | no |
| 14 | Live activity line | `plugins/activity/index.ts:32` | lowModel's | `lowModel(agent)` | review | per provider | no |
| 15 | Bot role refinement | `plugins/agents/botid.ts:72` `refine` | lowModel's | lowModel | review | per provider | no |
| 16 | Bot avatar spec (living avatars) | `plugins/agents/botid.ts:93` | lowModel's | lowModel | review | per provider | no |
| 17 | New-bot suggestion | `plugins/agents/botid.ts:179` | lowModel's | lowModel | review | per provider | no |
| 18, 18b | (removed) Crew floor manager and novelty check; no code emits `crew-floor` or `crew-novelty` | - | - | - | - | - | - |
| 19 | Meeting notes, summary, expand, ask | `plugins/meetings/model.ts:7` `askMarkdown` | lowModel's | `lowModel(agent)` | review | per provider | no |
| 20 | Quick check (yes/no or pick-one) | `decisions.ts` `triage` / `triageChoice` | any (the Background model's) | `lowModel(agent)` | review, JSON `{answer, confidence}` | per provider | no |
| 21-22 | (removed) OpenAI Decisions / Responses / local-logprobs engines | - | - | - | - | - | - |
| 23 | (removed) Embeddings: OpenAI, no API keys any more; a saved choice reads as local | - | - | - | - | - | - |
| 24 | (removed) Embeddings: Fireworks, same | - | - | - | - | - | - |
| 25 | Embeddings: local (default, and what a saved OpenAI or Fireworks choice reads as) | `plugins/retrieval/llama.ts:218`, `plugins/local/runtime.ts:188` | llama-server / local runtime | EmbeddingGemma 2 270M Q8 | `/v1/embeddings` | free | no |
| 26 | Reranker (opt-in) | `plugins/retrieval/llama.ts:234` | llama-server | `$BOATHOUSE_LLAMA_RERANKER` | `/v1/rerank` | free | no |
| 27 | Meeting question classifier | `plugins/meetings/qcheck.ts:36` `classify` | llama-server | EmbeddingGemma 2 | `/v1/embeddings` | free | no |
| 28 | File/dictation transcription: OpenAI | `plugins/voice/transcriber.ts`, wrapped by `transcriberFor` in `plugins/voice/index.ts:25` | OpenAI | `gpt-transcribe`, fallback `gpt-4o-transcribe` | `POST /v1/audio/transcriptions` | API key only (local whisper stands in, see [Speech](#speech)) | no |
| 29 | Transcription: local whisper.cpp (chosen, or the stand-in for #28) | `plugins/voice/whisper.ts` | local | `base.en` | whisper-server / whisper-cli | free | no |
| 30 | Live call transcription | `plugins/voice/live.ts:70` | OpenAI | `gpt-live-transcribe` | Realtime WS `?intent=transcription` | API key only (HTTP 503 at upgrade without one) | yes |
| 31 | Text to speech | `plugins/voice/speech.ts:22` | OpenAI | `gpt-4o-mini-tts` | `POST /v1/audio/speech` (wav) | API key only (HTTP 503 `no_key` without one) | yes (body) |
| 32 | Claude Code sessions | `plugins/claude-code/runner.ts` | Anthropic (CLI/Agent SDK) | `s.model ?? config.model`, else CLI default | Claude Agent SDK / `claude` pty | CLI login (`subscription`, $0) or Anthropic key (`api_key`) | yes |
| 33 | Codex engine | `plugins/codex-cli` | the engine's own login | the engine's model | engine CLI | the engine's login (Codex writes a ledger row; see [External coding engines](#external-coding-engines)) | yes |
| 35 | Desktop Apple STT | `packages/desktop/native/stt/main.swift` | Apple on-device | SFSpeechRecognizer en-US | Speech framework | free | yes |
| 36 | "Hey Boathouse" wake word | `packages/desktop/native/wake/main.swift` | Apple on-device | SFSpeechRecognizer (on-device required) | Speech framework | free | yes |
| 37 | Desktop local read-aloud (also the stand-in when cloud TTS fails) | `packages/desktop/src/main/voice.ts:174` `createSpeaker` | macOS `say` | Samantha/Ava/Zoe | `/usr/bin/say` | free | chunked |
| 38 | iOS hands-free STT | `ios/Boathouse/App/HandsFree.swift:354` | Apple | SFSpeechRecognizer | Speech framework | free | yes |
| 39 | iOS hold-to-talk fallback | `ios/Boathouse/App/VoiceSession.swift:111` `deviceTranscript` | Apple | SFSpeechURLRecognitionRequest | Speech framework | free | no |
| 40 | iOS read-aloud | `ios/Boathouse/App/VoiceSession.swift:96`, `HandsFree.swift:268` | Apple | AVSpeechSynthesizer | AVFoundation | free | yes |
| 41 | Main Bot router (pre-turn pick) | `plugins/crew/route.ts:55` `pickBot` | lowModel's | lowModel | review (JSON schema) | per provider | no |
| 42 | Screen agent: planning calls and the done check (off by default; 25 a run, 40 at most) | `plugins/screenagent/runs.ts` `planWith`, `verifyWith` | Bot's provider | Bot model (the Background model for an unattended run on an attended-only model); effort low; one screenshot per call | stream | per provider | yes |

Quick-check **callers** (they all reach #20 through `triage`, `triageChoice` or `predicate`, an alias of `triage`) are listed in [Quick checks](#quick-checks-the-background-model). Dev-only scripts are listed in [Dev scripts and evals](#dev-scripts-and-evals).

Count: 31 product call sites on the server and clients (#1–#17, #19, #20, #23–#33 and #41), 6 on-device model uses (#35–#40), 6 quick-check callers that issue their own questions, and 4 dev scripts or evals that can spend real keys.

## Provider routing

`providers/router.ts` `createRouter` (wired in `main.ts`) picks the client from the `provider:` prefix (`providers/models.ts` `splitModel`). A bare id is treated as Anthropic's.

| Prefix | Client | Endpoint | Key |
|---|---|---|---|
| `anthropic` | `createClaude` (`claude.ts`), Anthropic SDK | `api.anthropic.com/v1/messages` (`beta.messages.stream` / `messages.create`) | `resolveKey(ctx,'anthropic')`: stored key, else `ANTHROPIC_API_KEY` |
| `openai` | `createOpenAI` (`providers/openai.ts`) | `POST https://api.openai.com/v1/responses`, `stream:true`, `store:false` | plan OAuth token or API key, chosen by payFor |
| `fireworks` | `createFireworks` (`providers/fireworks.ts`) | `POST https://api.fireworks.ai/inference/v1/chat/completions` | Fireworks key |
| `local` | `createFireworks({name:'Local'})` | `POST <active local base>/chat/completions` | none (or a local key) |
| `claude-cli` | the Claude plan client (`plugins/claude-plan/client.ts`) | the `claude` CLI under the owner's login | none; billed as `subscription` |
| a custom id | `createFireworks` per custom provider | `POST <base>/chat/completions` | key under `custom:<id>` (see [Custom providers](#custom-providers-model-capabilities-fallback)) |

Every call through `ctx.claude` passes through `withGuards` (`claude.ts` `withGuards`). It does the following:

- checks halt (Stop all);
- owns all retries (`retryDelay`): up to 4 retries (5 requests) on a transient failure (connection error, 408/409, 5xx, 529, overloaded) before anything streams, with backoff of 500 ms times 2^(n-1), capped at 8 s. A provider `Retry-After` wins when it is at most 30 s. A 429 gets 2 retries. A stalled stream gets 1. Quota, usage-limit, auth and invalid-request errors are never retried;
- records the ledger row. Billing comes from `req.paid`, else `local` for local models, else `api_key`. Plan-billed calls cost $0. `ClaudeClient` requests carry a `source` (`Initiator | 'prewarm' | 'triage' | 'voice' | 'meetings'`, `claude.ts:30`; `review` callers pass free-form labels).

`ClaudeClient` has three methods:

- `stream`: the tool loop.
- `review`: one-shot JSON-schema output.
  - Anthropic: `messages.create`, `max_tokens 4096`, `effort low`, 120 s timeout.
  - OpenAI: Responses with a strict `json_schema`, streamed and collected, through payFor.
  - Fireworks and local: chat completions with `response_format`.
- `prewarm`: Anthropic warms the prompt cache. `claude-cli` only pre-spawns a CLI process (`plugins/claude-plan/client.ts` `prewarm`) and makes no model call. Other providers return an empty message.

Anthropic main-turn specifics (`claude.ts`):

- `max_tokens 64000`, adaptive thinking, `output_config.effort = settings.effort` (default `medium`).
- Prompt caching.
- Betas: `server-side-fallback-2026-07-01` with `fallbacks:'default'`, and context editing (`clear_tool_uses`). The compaction beta `compact-2026-01-12` is added when enabled.
- A 400 naming a beta turns that beta off for the process, then the call is retried.
- SDK `maxRetries: 0`; `withGuards` owns retries.
- A 90 s stall watchdog (`BOATHOUSE_STREAM_STALL_MS`).
- A 400 "bound to a different conversation" means history was edited under a replayed thinking block (image pruning does this). The call is retried once without thinking blocks and the session keeps them out from then on. This lives in `claude.ts`.

OpenAI-specific: `postJson` (`providers/wire.ts`) goes through `fetchWithPolicy` (`util.ts`). Model-turn `stream` calls on OpenAI, Fireworks and local pass `GUARDED` (`retries: 0`), so only `withGuards` retries them. The OpenAI `review` call and the embedding engines use the default policy: a 30 s header timeout and 2 retries on 429/500/502/503/504 or a network error. **On the ChatGPT plan path** (`viaPlan`) the OpenAI `review` passes `PLAN_POLICY` (`util.ts:53`), which drops 429 from the retry set, so a plan limit reaches payFor at once.

OpenAI requests send the conversation's session id (last 64 characters) as `prompt_cache_key`, falling back to `'boathouse'`. The OpenAI `review` call sends `reasoning: {effort: 'low'}` when the model takes an effort.

OpenAI cache accounting: on GPT-5.6 and later `usage.input_tokens_details.cache_write_tokens` is recorded as `cache_creation_input_tokens` (`input_tokens` includes cached and written tokens, so ordinary input is the remainder). Writes are priced at 1.25x the input rate and reads at 0.1x, or 0.05x on GPT-6.1 Sol and Terra (`providers/models.ts`). We never ask for the 12 h lifetime.

Known cache breaks. OpenAI reuses only an exact prefix. Two things rewrite it by design: a tool load (`tool_search`/`load_tools`) changes `tools`, and image pruning (keep 2) rewrites an older image stub. `loop.prefix.test.ts` checks that without those, instructions, tools, `prompt_cache_key` and the input prefix stay identical from request to request. Owner ledger, Nov 13-20 (before the per-conversation key): within one turn, with byte-identical instructions and tools and append-only input, most rounds still read only the leading ~3.8k tokens from cache, and hits usually matched a request several rounds back. That points at server-side routing, not request drift. Per the OpenAI guide, on GPT-6.2 and later top-level `instructions` are appended after `input` and never cached; its remedy is a leading `developer` message in `input`. Not done here, because it cannot be tested without live credentials.

### Defaults and tiers

Model ids come from `packages/protocol/src/index.ts` and `providers/models.ts`:

- `DEFAULT_MODEL = claude-cli:claude-opus-5-6` (`LEGACY_DEFAULT_MODEL = anthropic:claude-sonnet-5-5`)
- `REVIEWER_MODEL = anthropic:claude-haiku-5-5`, only the "Automatic" sentinel for the Background model
- `OPENAI_DEFAULT = openai:gpt-6.1-terra`
- `OPENAI_CHEAP = openai:gpt-6.1-terra`

`TIERS` in `providers/models.ts`:

| Provider | medium (main chat) | low (background) |
|---|---|---|
| anthropic | claude-opus-5-6 | claude-sonnet-5-5 |
| openai | gpt-6.1-terra | gpt-6.1-terra |
| fireworks | glm-5p3 | models/glm-5p3-flash |
| local | local:default | local:default |
| claude-cli | claude-opus-5-6 | claude-sonnet-5-5 |

The Claude models a picker offers are not listed in code: `plugins/claude-plan/models.ts` asks the `claude` CLI (its `initialize` answer, no model call), keeps the last good list, and adds the models of `CLAUDE_FALLBACK` in `providers/models.ts` that the list lacks, because a CLI also passes on a model id its menu does not name yet. It runs such a model with fallback limits (2.1.307 gives Opus 5.6 200k context and 32k output), so those rows are only for picking: while the CLI's own menu stops at an older Opus than the default, a Bot on the untouched default runs that one (`onboarding/models.ts`), and a chat on a picked model is compacted by the window the CLI reports, not by the 1M table (`client.ts`). A menu row that comes without a resolved id counts as the model its name spells ("Opus 5.6"). When the CLI answers on another model than the one asked for (it moves some retired ids itself), `client.ts` logs a warning with both names, at most once an hour per pair. The newest version of each family comes first and the rest are marked `older`. Coding sessions run the newer of the installed `claude` and the one bundled with the SDK (`claude-code/cli.ts`), because a new model needs a CLI that knows it.

Custom providers have no tiers: a Bot on one keeps its own model (`tierModel`).

- `settings.globalModel()` swaps the untouched default (current or legacy) for `gpt-6.1-terra` when only OpenAI has a key.
- The OpenAI picker offers only `OPENAI_MODELS`: gpt-6-astra, gpt-6.1-sol, gpt-6.1-terra, gpt-6-sol, gpt-6-luna, and the gpt-5.x rows.
- Boot migration (`migrateOpenAi`) rewrites only unlisted gpt-3/4/5, o-series and chatgpt ids to the OpenAI default, and old small ids in cheap slots to `OPENAI_CHEAP`. Newer unlisted ids (plan-only models) pass through.
- Anthropic prices come from an ordered table in `providers/models.ts` (not a regex per family), including a long-prompt rate card for Haiku 5.5 over 100K tokens. An unknown Anthropic id is unpriced.
- Current Claude API models have a 1M context window in `providers/caps.ts`; a listed `max_input_tokens` wins.
- The Anthropic catalog is fetched live from `GET /v1/models`.
- `BOATHOUSE_FAKE_PROVIDER=1` swaps in `providers/fake.ts`, which makes no network calls.

## Billing: ChatGPT plan vs API key

`payFor` is used by one path: the OpenAI client (`providers/openai.ts` `authed`, which covers every OpenAI call here that goes through `ctx.claude`). It works through these steps in order:

1. **No plan source.** The API key pays.
2. **Model not on the plan** (`plan.serves`: the plan's `GET /v1/models` list via `@siwc/local`, cached 10 minutes). The API key pays; with plan-only on it throws `PlanStop`. With no key it throws the no-key error.
3. **Otherwise the plan pays.** The OAuth bearer goes to the same `api.openai.com/v1/responses` URL. Images take the same path as text. On a 401 it refreshes the token once.
4. **429, a usage-limit message, or a dead token.** The 429 arrives at once (`PLAN_POLICY`: no HTTP retry on the plan path), and the plan is marked out until its reset time. The API key is used only if `planFallback` is on, `planOnly` is off, and a key exists. Otherwise it throws `PlanStop` with a readable notice. `planFallback` defaults to on, `planOnly` to off.
5. **The plan refuses a request with images (a 4xx that is not auth or a limit).** The key is used under the same conditions, else `PlanImageRejected`.

Everything else is API key (or local, free) only. That covers transcription (#28, #30), TTS (#31), Anthropic and Fireworks. A ChatGPT plan alone never pays for audio or embeddings. The Claude plan and OpenCode do not use payFor: their clients run under the owner's login. The ChatGPT sign-in package is `packages/siwc` (OAuth issuer `auth.openai.com`). The server uses its `accessToken`, `listModels`, `signIn` and `getSession`; `streamResponse` has no caller.

## Generation calls

### 1. Main chat turn

- **Trigger:** an owner message, a routine run, a wake, or a task-result turn. All go through `runConversation`. Source labels are `user`, `routine`, `heartbeat` and `task`.
- **Model:**
  - default: the Bot model;
  - overrides: a per-turn voice model (`setTurnModel`) or a routed `o.model`.
- **Fallbacks:**
  - withGuards retries a transient failure up to 4 times (see [Provider routing](#provider-routing)) and drops a rejected Anthropic beta;
  - an image error strips images from history and retries once (`loop.ts`).
- **Extra rounds:** agent persistence and error nudges add rounds of this same call, bounded by `loop.persistence` and `maxRounds`.
- **Web search:**
  - Anthropic Bots get `web_search_20260209` and `web_fetch_20260209` server tools (`plugins/web/index.ts`). These are billed inside the turn;
  - OpenAI maps `web_search` to its built-in tool;
  - other providers use Brave (`plugins/web/tools.ts:110`, `BRAVE_API_KEY`). That is a search API, not a model call.

### 2. Sub-agents and workers

- **Where:** `tools/task.ts:145` calls `runConversation` with `child:true, effort:'low', quiet:true, source:'task'`.
- **Model:**
  - a plain `task` worker defaults to `lowModel(persona)`, which can be on a different provider from the Bot;
  - `ask_bot` runs on the asked Bot's own model;
  - a routed job (`i.route`) uses `routeJob` in `routing.ts`:

  | Job kind | Tier | Model |
  |---|---|---|
  | lookup, summarize | low | the Background model (`lowModel`) |
  | research, data, writing | medium | stays on the Bot's provider: Anthropic `DEFAULT_MODEL`, OpenAI `OPENAI_DEFAULT`, Fireworks medium; any other provider keeps the Bot's model |
  | code, general | high | Bot model |

- **Validated jobs:** a job with a `check` tries low, then medium.
- **Audit:** the choice is logged as a `route` audit.

### 3. Heartbeat turn

- **Where:** `heartbeat.ts:146`, a read-only `runConversation` with effort low.
- **Model:** the full Bot model. It is not downgraded to lowModel, except for an OpenCode Bot: OpenCode only runs attended chats (`user`, `task`, `triage`), so `unattendedAgent` (`providers/background.ts`) swaps the run to the Background model when the owner has picked one; with no pick (Automatic) the client throws `NeedsUnattendedModel` and the UI asks for a Background model. The same swap applies to routines and wakes. The Claude plan runs every source, background included (it counts against the plan's usage). Background sources get their own CLI process, separate from the owner's chat process (`keyOf` in `claude-plan/client.ts`). If the plan hits its usage limit during a background run (before any output), `claude.ts` retries once on the Background model, else the owner's fallback model; with neither set, the run fails and the routine reports it.
- **Gate:** the optional quick-check gate (`decisionsGate`) is listed under quick checks.

### 4. Prompt-cache prewarm

- **Where:**
  - `loop.ts:969`: when a Bot becomes visible, at most once per 4 minutes;
  - `plugins/voice/thread.ts:198` `prewarmVoice`: at call start, for the Bot model and `lowModel` when it is on the same provider.
- **API:** `messages.create` with `max_tokens:0` on Anthropic. On `claude-cli` (`warmable` in `providers/models.ts`) it only pre-spawns a CLI process and makes no model call. Other providers are skipped.
- **Ledger:** yes for Anthropic, source `prewarm`. Failures are audited as `prewarm_failed`.

### 5. Steer/parallel triage (removed)

- A message typed while a turn runs no longer makes a model call: it goes into the running turn as a steer (Claude Code's behavior). A side turn starts only when the owner asks for one ("New request"). Row kept so the numbering of the rest stays stable.

### 6–7. Voice turns

- **Where:** `plugins/voice/thread.ts` `runVoiceTurn`:
  - `converse` (line 290) runs up to 3 rounds, with the handoff, end, lookup and settings tools;
  - `answerLookup` (line 264).
- **Model:** `routeVoiceModel` (`plugins/voice/route.ts`), mode `auto|same|fast` (default `auto`). It picks `lowModel` for short, tool-free asks when it is on the Bot's provider and the account lists it. Otherwise it uses the Bot model.
- **Effort:** `VOICE_EFFORT = 'low'`. Streamed.
- **Ledger:** `source:'voice'` (was `user`).

### 8. Meetings live assist

- **Where:** `plugins/meetings/assist.ts:62`.
- **Trigger:** from the overlay, as a detected or typed question, `say`, or `screen` (which includes a screenshot).
- **Model:** `lowModel(agent)`.
- **Request:** `tools:[]`, effort low, thinking omitted, streamed.
- **Retrieval:** runs a retrieval search first, which costs an embedding call.
- **Abort:** a newer call for the same meeting aborts the old one.
- **Ledger:** `source:'meetings'` (was `user`).

**Live meeting screen** (`plugins/meetings/live.ts`, `POST /api/meetings/:id/live`): one `review` call on `lowModel(agent)` returns typed suggestion cards (`answer` / `ask` / `remind`, each with a source line drawn from the retrieval hits, the owner's notes or the calendar) and the running notes bullets. At most one call per meeting every 20 s (`liveEnv.minGapMs`), none while no transcript line or rough note changed, and cards already shown are sent back so they are not repeated. The end-of-meeting notes now carry `## Summary` and `## Open questions` sections, which the notes screen reads (`notesView.ts`). Audio is never sent; only transcript text, as for assist.

### 9–19. Background `review` calls

These are non-streaming JSON-schema calls. They go through `ctx.claude.review`, so routing, billing and the ledger apply.

| # | Call | Trigger | Model | Source | Fallback |
|---|---|---|---|---|---|
| 9 | `approvals.ts:124` autoReview | A tool needs approval on an auto-review surface (not an `alwaysHuman` call); sends the redacted tool input | lowModel(agent) | reviewer | failure means "ask the owner" |
| 10 | `plugins/claude-code/policy.ts:740` review | A Claude Code gray-area tool call with `permissions.agentDecides`; the Bot's main model (`modelFor`), not lowModel; aborts at the 8 s deadline (`judgeMs`) | `modelFor(agent)` | cc-approval | anything but "allow" goes to the owner |
| 11 | `plugins/core/ctxindex.ts:81` | Background indexing of Library and context items, hourly cap, 4 in flight | lowModel(agent) | reviewer | 10 min backoff; never for untrusted items |
| 12 | `plugins/memory/facts.ts:107` captureTurn | `turnEnd` after a clean owner turn | lowModel(agent) | memory-capture | errors logged and ignored |
| 13 | `plugins/memory/decide.ts:86` decideMemory | A new memory note has near neighbours | lowModel(agent) | memory | failure or no neighbours means ADD |
| 14 | `plugins/activity/index.ts:32` | A Bot is working and someone is viewing; `activity.enabled`; the plugin is default-off; at most one call per 4 s (`THROTTLE_MS`) | `lowModel(agent)` | activity | deterministic labels |
| 15 | `plugins/agents/botid.ts:72` refine | Auto-role Bot, once per fingerprint | lowModel(a) | botid | 10 min backoff |
| 16 | `plugins/agents/botid.ts:93` | `POST /api/botid/avatar/:id` (Regenerate). Returns `{glyph, hat, eyewear, accessory, colors}`; no image model | lowModel(a) | botid | none |
| 17 | `plugins/agents/botid.ts:179` | `POST /api/botid/suggest` | lowModel() | botid | none |
| 18, 18b | (removed) Crew floor manager and novelty check. `plugins/crew/manager.ts` does not exist; the `crew-floor` and `crew-novelty` source labels remain only so old ledger rows still display | - | - | - | - |
| 19 | `plugins/meetings/model.ts:7` askMarkdown | Meeting end or Regenerate (`summarize.ts`), note expansion (`expand.ts`), questions over transcripts (`ask.ts`) | `lowModel(agent)` | meetings | the summary keeps the existing notes and transcript |
| 41 | `plugins/crew/route.ts:55` pickBot | An owner message to the main Bot, concierge Suggest or Auto, at least one other Bot, no @Bot in the text | lowModel() | main-router | the main Bot answers itself |

With no key for the background provider, lowModel returns `local:default` when a local server is running (see [Terms](#llm-and-model-calls)); otherwise each call fails as in the table.

### 41. Main Bot router

- **Where:** `plugins/crew/route.ts` `routeNote`, wired as the crew plugin's `notes` hook, so it runs before the main Bot's model sees an owner-typed message in its own chat. Agent, routine, task and heartbeat turns, side turns, voice and messages with attachments never route; children never run it.
- **Switch:** `crew.concierge`. Off: no automatic route. Suggest: the route goes through `confirmRoute` (an approval card). Auto: routes without asking. An `@Bot` in the text (non-main, not archived; `mentions.ts` matching) routes with no model call, even when Off, and skips the Suggest card.
- **Call:** one `review` on lowModel, `{id, confidence}` over the candidates (name, role, capabilities, 200 chars of instructions) with `id: "none"` as the normal answer. The owner's text is quoted as untrusted data; only listed ids count. Confidence under 0.75, an error or an unknown id means the main Bot answers.
- **Forward:** `runOwnerTool` runs `message_bot` with `trusted.delegate = { messageId }` (the owner's message id, passed to `notes` as `m.messageId`; the model cannot set `trusted`). The request lands in the specialist's own current chat as a persisted `user_message` with `from.delegated`, shown as "Delegated by Boathouse" with a "View original" link, and the Bot runs a normal visible turn there (not a child or side session). The Bot gets the unread dot and moves up the sidebar. The "Asked X" card, the Exchange (`toEntryId` = that message), the `bot_message` audit row, `refusal()` and the specialist's own approvals are the message_bot ones. The answer reaches the main Bot as a `<routed>` note to relay as "Asked X: ..."; the card has "Open in X".
- **Waiting:** `message_bot` polls the Exchange every 250 ms until `completeExchange` marks it replied/passed (turnDone runs only after a successful turn, so a failed turn is covered by the timeout). 120 s timeout (`ROUTE_TIMEOUT_MS`): the main Bot gets a note that X is still working in its chat and answers itself; X's turn is not aborted. An owner stop ends the wait the same way, with no fallback.
- **Audit:** `main_route` (`self`, `route`, `override`, `skipped`; no message text) and `main_route_result` (`replied`, `failed`, `timeout`, `declined`).
- **Ledger:** `source:'main-router'`.

## Quick checks (the Background model)

Yes/no and pick-one questions go through `triage` / `triageChoice` in `decisions.ts` (and `predicate`, an alias). One `ctx.claude.review` call on `settings.lowModel(agent)` with the schema `{answer: <one of the options>, confidence: 0..1}`; the probability is the model's own stated confidence ("no" with confidence c is a yes-probability of 1 - c). It works on any provider. `QUICK_SURE` is 0.95. There is no on/off switch: a missing key, any error, a timeout (default 4 s, or the caller's `timeoutMs` / `signal`, also enforced when a provider client ignores the signal) or a malformed answer returns `null`, and each caller keeps its own fail mode.

| Caller | Where | Question | Timeout and bar | On null |
|---|---|---|---|---|
| Heartbeat gate (opt-in `decisionsGate`) | `heartbeat.ts` | Is there something worth interrupting the owner about right now? | 4 s, skip the turn only when p < GATE_MIN | fail open: run the turn |
| Voice end-of-call | `plugins/voice/index.ts` | Is the user ending the conversation? | 4 s | keep talking |
| Meetings question veto | `plugins/meetings/assist.ts` | Is this a question addressed to the listener? (only `questionCheck: 'openai'`, shown as "Background model") | 4 s | no veto |
| Proactive sweep | `plugins/proactive/sweep.ts` | Is someone waiting on the owner? | 3 s | keep the candidate |
| Claude Code quick check | `plugins/claude-code/prompts.ts` via `policyEnv.quick` | Is this tool call read-only or in-task? | 4 s, p >= 0.95 allows | the card |

**Auto mode and approvals.** Hard floors (sends, payments, force-push, secrets, Touch ID, Mac deletes, `host_*`, outbound) run first in code and never reach a model. For a gated call on an owner turn, `automode.ts` `classify` is the single model check: one review call on the Background model (`source:'auto-mode'`, 3 s timeout, `AUTO_TIMEOUT_MS`) returning `{verdict, reason, confidence}`. Only `allow` with confidence >= `ALLOW_BAR` (0.9, higher than the old 0.7 because stated confidence is less calibrated than token odds) acts; deny needs 0.9; everything else, an error, a timeout or a malformed answer asks the owner. A command longer than 3000 characters asks the owner without a model call; any other input over 3000 characters is truncated and the payload carries `inputTruncated`. `autoReview` (the older auto-review surfaces) is one review call on the Background model, and `alwaysHuman` calls go to the owner without any model call. The approval card's one-line intent is `deterministicIntent` (or the acting model's own `intent` input): no model rewrites it.

Ledger source for quick checks is the caller's `source` option, default `triage` (`heartbeat`, `voice-end`, `proactive`, `cc-approval`, `auto-mode`).

Same name, but no model call: `decide` in `approvals.ts`, `plugins/claude-code/policy.ts` and `plugins/memory/decide.ts` are rule functions.

## Embeddings and retrieval

- **Engine choice:** the app-wide `retrieval` slot (`plugins/retrieval/index.ts:150`): `local` (default), `openai`, `fireworks` or `keyword`. With no choice made, the slot default is `openai` when an OpenAI key exists, else `local` (`SLOT_DYNAMIC`).
- **Effective engine (new):** `choice(ctx)` is what the owner chose. `resolve` maps `openai` or `fireworks` with a missing key to `local`. `chosen(ctx)` is that effective engine, and every store, queue and search uses it. So a missing key no longer pauses indexing: EmbeddingGemma stands in. Adding the key later flips back, and that is one re-index, because the vectors differ. A re-index runs only when the effective engine changes (`s.last !== id` in `store()`).
- **Triggers:**
  - the index queue, when files, memory or meetings are added;
  - every search: `file_search`, memory recall, meetings assist.
- **Engines:**
  - **#25 Local:** EmbeddingGemma 2 270M Q8. The GGUF is downloaded from a pinned HuggingFace commit with a sha256 check.
    - With the `llama` runtime: a spawned `llama-server --embeddings` (`plugins/retrieval/llama.ts:218`). Binary order: `BOATHOUSE_LLAMA_SERVER`, packaged `Resources/bin`, Homebrew, PATH.
    - With other local runtimes: `POST {base}/embeddings` with model `embeddinggemma` (`plugins/local/runtime.ts:188`).
  - **#26 Reranker:** only when `settings.rerank` is on and `BOATHOUSE_LLAMA_RERANKER` is set.
  - **#27 Meeting question classifier** (`plugins/meetings/qcheck.ts`): embeds about 50 exemplars plus each candidate line on local llama. It is the default `questionCheck:'local'` veto. A cold server returns null, and a regex is used instead.
- **Status:** `GET /api/retrieval/status` now returns `provider` (the choice), `effective` and `fallback` (`effective !== provider`). 
- **Fallbacks:**
  - a saved OpenAI or Fireworks engine choice (API keys are gone, so neither is offered) reads as local EmbeddingGemma (above);
  - there is no provider chain for a key that is present: if its provider is down or rate-limited, the embed call is retried by `fetchWithPolicy` (2 retries on 429/5xx), then the batch is retried chunk by chunk, then the docs back off 1, 5 and 30 minutes and park as `failed` after 3 fails;
  - search falls back to keyword (FTS) when the embedder is down or not ready;
  - switching engines re-indexes.
- **Ledger (new):** `counted()` wraps every embedder and records one row per embed call, source `embeddings`, with tokens estimated as characters / 4. Model: `local:embeddinggemma` (billing `local`, $0). The reranker records source `rerank`, model `local:reranker`, billing `local`. The ledger never fails indexing.

## Speech

- **#28 File and dictation transcription** (`plugins/voice/transcriber.ts`):
  - Endpoint: `POST https://api.openai.com/v1/audio/transcriptions` with `gpt-transcribe`.
  - Fallback: a 400 or 404 about the model flips the process to `gpt-4o-transcribe`. That model is flagged deprecated, shutdown 2027-02-26.
  - Callers: `POST /api/voice/transcribe` (dictation, fn key, the Talk file path, the live-call fallback) and meeting chunks (through `getTranscriber`, `plugins/meetings/slots.ts`, whose id is now `local` when there is no OpenAI key).
  - Engine choice: the `transcriber` slot (`openai` or `local`). With no choice made, it is `openai` when a key exists, else `local` (`SLOT_DYNAMIC`).
  - **Local stand-in (new, `transcriberFor`, `plugins/voice/index.ts:25`).** When the slot is `openai`, the voice plugin is on, and local whisper is ready (`localStatus(ctx).ready`), the engine is a wrapper:
    - no OpenAI key: whisper answers;
    - key present and OpenAI throws a `VoiceError` with code `provider` (429, quota, 5xx, other HTTP error, unreachable), but not 401/403 (a rejected key is rethrown so the owner sees it): it logs `[stt] OpenAI failed` and whisper answers that call;
    - any other error is rethrown. If whisper is not ready, the old behaviour stays: a missing key gives a 503 `no_key`.
    - `?provider=` still overrides per request.
  - `GET /api/voice` now returns `transcriber.effective: 'local'` and `transcriber.fallback: true` in the no-key case, and `tts: { engine: 'openai' | 'local' }` (`openai` when a key exists).
  - Ledger: source `stt`, model `openai:<model>` or `local:whisper-<id>`. Tokens are the API's `usage` when sent, else about `bytes / 100` (about 40 audio tokens a second at 4 kB/s). Priced as an estimate (`gpt-transcribe` at $2.50 in and $10 out per 1M, about $0.006 a minute).
- **#29 whisper.cpp** (`plugins/voice/whisper.ts`):
  - Runs a warm `whisper-server`, falling back to `whisper-cli` per call.
  - Model: default `base.en`, chosen in Settings > Voice. Files come from pinned HuggingFace downloads. All except tdrz are sha256-checked.
  - Binaries come from `BOATHOUSE_WHISPER_CLI` / `BOATHOUSE_WHISPER_SERVER`, the packaged bin, or Homebrew.
- **#30 Live call transcription** (`plugins/voice/live.ts`):
  - Bridges the renderer's PCM over `/api/voice/live/ws` to `wss://api.openai.com/v1/realtime?intent=transcription`.
  - Settings: `gpt-live-transcribe`, low delay, no server VAD. The prompt includes the Bot name, recent turns and keywords.
  - With no key, the server answers HTTP 503 at the upgrade (before any websocket), so the client's `pickTranscriber` (`packages/desktop/src/renderer/src/lib/talk/sttRoute.ts`) goes to Apple STT (#35) or the file path (#28, which then uses local whisper). On a mid-call error it falls back the same way.
  - Ledger (new): source `realtime`, model `openai:gpt-live-transcribe`, one row per completed utterance from the event's `usage` (zero tokens if none is sent). Price is the same estimate as `gpt-transcribe`.
- **#31 TTS** (`plugins/voice/speech.ts`):
  - Endpoint: `POST /v1/audio/speech` with `gpt-4o-mini-tts`, `wav`, default voice `alloy`, a fixed instructions brief.
  - Timing: headers must arrive within 4 s; there is one retry with a longer wait.
  - No TTS slot exists yet, so this is always OpenAI on the server. With no key, `POST /api/voice/speak` answers 503 `no_key`.
  - Client fallback (desktop): in a call, `cloudWithLocalFallback` (`packages/desktop/src/renderer/src/lib/talk/cloudSpeech.ts`, used in `TalkProvider.tsx`) tries the cloud voice, and on any failure (provider error, 429, offline, 503) it speaks that line and the rest of the call locally. In `lib/speaker.ts` `speak`, a failed cloud stream falls back to `playLocalSpeech`, then to `say`. iOS falls back to AVSpeech.
  - Ledger (new): source `tts`, model `openai:gpt-4o-mini-tts`. The API sends no usage, so input is characters / 4 and the price row (`$66` per 1M estimated tokens) blends in the audio output (about $0.015 a minute). An approximation.
  - `warmSpeech` sends `GET /v1/models` only to open TLS. It is not a model call.

## External coding engines

These bypass `ctx.claude` and the router.

- **#32 Claude Code** (`plugins/claude-code/runner.ts`):
  - Runs the Claude Agent SDK `query` or an interactive `claude` pty.
  - Model: `s.model ?? config.model`, else the CLI default. The Bot model is not used.
  - Auth (`CodeConfig.auth`): `cli` (default, your Claude Code login) or `apiKey` (`ANTHROPIC_API_KEY` from the stored key, non-interactive only).
  - Ledger: SDK sessions record per-model usage deltas from the SDK `modelUsage` as source `claude-code` (`runner.ts` `accrue`). Under the CLI login the row is `billing: subscription` ($0); under an API key it is `api_key` and priced. Live (pty) sessions keep token totals on the session only and write no ledger row.
- **Codex** (`plugins/codex-cli`): records one ledger row per turn (`query.ts` `ledger`, source `codex`) with real billing: `subscription` ($0) under a ChatGPT sign-in, `api_key` otherwise.

## Usage ledger

Every row lands in `usage` (daily totals) and `usage_calls` (one per call) through `ctx.usage.record` (`usage.ts:87`). Billing defaults to `local` for a `local:` model, else `api_key`; `subscription` and `local` rows cost $0. The ledger only reports: nothing is refused, paused or warned about because of an amount spent. An unpriced `api_key` model shows $0.

Sources and the feature they show under (`featureOf`, `packages/protocol/src/index.ts:416`):

| Source | Written by | Feature |
|---|---|---|
| `user`, `routine`, `task`, `heartbeat`, `agent`, `claude-code` | main loop and plugins | chat, routines, tasks, heartbeat, agents, claude-code |
| `crew-floor`, `crew-novelty` | no longer written; old rows only | agents |
| any other label (`main-router`, `auto-mode`, `activity`, `memory`, `steer_ack`, ...) | background `review` callers | background (default) |
| `triage` | approvals quick checks, meetings veto, the default for any `decisions.ts` call | chat |
| `voice` | voice turns (#6, #7) | chat |
| `meetings` | meetings assist (#8) and notes (#19) | background (default) |
| `embeddings`, `rerank` | `plugins/retrieval/index.ts` | background (default) |
| `stt` | OpenAI and whisper transcription | chat |
| `realtime` | live call transcription | chat |
| `tts` | `plugins/voice/speech.ts` | chat |
| `codex` | `plugins/codex-cli` (`cursor` rows are old only) | claude-code |

`voice` and `triage` used to be `user`; they keep the `chat` feature. `payerOf` (`usage.ts:47`) shows `codex` and `cursor` as their own payers ("Who paid" in `pages/Usage.tsx`).

Anthropic chat prices come from an ordered table in `providers/models.ts`, with a long-prompt rate card for Haiku 5.5 over 100K tokens; an unknown Anthropic id is unpriced. Prices for non-chat OpenAI models live in the `AUX` table (`providers/models.ts:83`): `text-embedding-3-small` $0.02 per 1M in, `text-embedding-3-large` $0.13, `gpt-transcribe`, `gpt-live-transcribe` and `gpt-4o-transcribe` $2.50 in and $10 out, `gpt-4o-mini-tts` $66 in per estimated text token (blended with audio out). The audio rows are estimates (the ledger has no seconds or characters column). Fireworks has no price table, so its embeddings show tokens only. Claude Code is `subscription` under the CLI login and priced under an API key. Codex is `subscription` under a ChatGPT sign-in; old Cursor rows are `subscription`.

Still not in the ledger: web search and fetch tools (Brave is not a model call), the Anthropic server tools beyond their counted `serverTools`, and the dev scripts.

## Clients

No shipped client (desktop, iOS, daemon, Chrome extension, macOS capture helper) calls a cloud model provider directly or holds a provider key. Clients send keys to the server (`PUT /api/providers/:id`). All cloud model work goes through the server endpoints above: `/api/sendPrompt`, `/api/voice/{transcribe,live/ws,turn,live,end-check,speak}`, `/api/meetings/:id/{chunks,summarize,expand,ask,lookup,assist,classify}` and `/api/agents/:id/prewarm`.

On-device models:

- **#35 Desktop Apple STT:**
  - Files: `boathouse-stt.app`, plus `packages/desktop/src/main/appleStt.ts`.
  - Used when the transcriber is `apple`, or when the live socket is down.
  - It sets `requiresOnDeviceRecognition` only when the Mac supports it. **On an unsupported Mac, audio may go to Apple's servers.**
- **#36 Wake word:** requires on-device recognition, and exits with `NEED_ONDEVICE` otherwise. Setting `wake`, default off.
- **#37 macOS `say`:** used for local read-aloud, chosen by `tts: auto|local|openai`. `auto` means local when there is no OpenAI key. It is also the stand-in when cloud speech fails mid-call (see #31).
- **#38–40 iOS:**
  - SFSpeechRecognizer for hands-free STT (on-device when supported).
  - `SFSpeechURLRecognitionRequest` for the hold-to-talk fallback. It never requires on-device.
  - AVSpeechSynthesizer when `/api/voice/speak` fails or a local voice is chosen.

**Local fallback hints.** `localFallbacks()` (`packages/protocol/src/voice/localFallbacks.ts`, mirrored in `ios/BoathouseKit/Sources/BoathouseKit/LocalFallbacks.swift`, texts kept identical) turns the key state into a list of notes. Features: `voice`, `dictation`, `search`, `quick-checks`, `background`, `speech`. `quick-checks` is dead: its input `quickModel` is no longer set by any client, so the note never shows.

| Feature | Shown when | Note says |
|---|---|---|
| `voice`, `dictation` | no OpenAI key | no live Realtime voice; dictation on a small whisper model |
| `search` | the chosen engine's key is missing (`local`: no OpenAI and no Fireworks key; `openai`: no OpenAI key; `fireworks`: no Fireworks key) | EmbeddingGemma stands in |
| `background` | the background model's provider has no key (OpenAI counts the plan) | runs on a local model if a server runs (`localRuntime`), else "will not run" |
| `speech` | no OpenAI key (desktop only) | macOS voice instead of an OpenAI voice |

Desktop (`components/LocalFallbacks.tsx`): `useLocalFallbacks` reads `/api/voice`, `/api/retrieval/status`, `/api/providers`, `/api/chatgpt` and `/api/local-runtimes` (running runtimes) plus the `reviewerModel` setting, and refreshes on window focus. `LocalFallbackHint` appears under the matching setting: `voice`, `dictation`, `speech` in Settings > Voice (`SettingsVoice.tsx`), `background` under the Background model (`SettingsAdvanced.tsx` Models page), `search` in Settings > Memory (`SettingsMemory.tsx`). `LocalFallbackBanner` (mounted in `VoiceHost.tsx`) shows once, listing every active feature, and is dismissible. Both have an **Add API key** button that goes to the Settings models page (`emit('navigate','models')`). The mic hint (`lib/micHint.ts`) now says "Add an OpenAI key or set up local dictation in Settings > Voice".

iOS: `AppSettingsSheet.swift` builds the list from `/api/voice` alone (`LocalFallback.list(for:)` passes only `openaiReady`), so only `voice`, `dictation` and `search` can come out, and the sheet filters `search` away. The phone shows the voice and dictation notes, with no button; the key is added on the Mac.

Not used anywhere: Web Speech API, Apple Foundation Models or Apple Intelligence, `SpeechAnalyzer`. The fn dictation helper (`native/ptt`) only watches the key.

## Dev scripts and evals

These are not shipped. They spend real keys only when asked.

| Script | Calls | Models | Keys |
|---|---|---|---|
| `scripts/genui-bench/live.ts` (`GENUI_BENCH_LIVE=1`) | Anthropic `/v1/messages`, OpenAI `/v1/chat/completions`, Fireworks chat completions | `claude-sonnet-5-5`, `gpt-5-mini`, `llama4-maverick-instruct-basic` (env `GENUI_BENCH_MODEL_*`) | env keys |
| `packages/server/scripts/voice-bench.ts` | Real router voice turns, `/v1/audio/speech`, transcription (about 40 calls) | tier models, `gpt-4o-mini-tts`, `gpt-transcribe`, `gpt-live-transcribe` | env, else the repo-parent `.env` |
| `src/eval/replay-cli.ts` (`eval:replay replay --real`) | Real replay of recorded chats, plus an optional grader | `--model`, `--grader` (provider:id) | Anthropic/OpenAI keys |
| `src/eval/ctxindex.ts` (`eval:ctxindex` with `BOATHOUSE_EVAL_ANTHROPIC_KEY`) | Real ctxindex review calls | `BOATHOUSE_EVAL_MODEL`, else the app default | eval key |

`src/eval/rag.ts` uses a fake or local embedder only. `qa-voice.ts`, `measure-*.ts`, `approvals-demo.ts` and `crew-demo.ts` are stubbed and make no network calls.

## Not present

- **Image generation:** none. `gpt-image`, `dall-e` and `images/generations` appear only in the `SKIP` filter in `providers/models.ts`. Avatars are a JSON spec rendered by the app (#16).
- **Chat title generation:** none. No code emits `thread-title`; the label remains only in usage mappings for old rows.
- **Separate summarization or compaction model:** none. Compaction is Anthropic server-side (beta) or the Bot calling `ctx_compress` within its own turn. Index summaries are #11.
- **No model calls of their own:** `plugins/ambition` (verdicts are tool-driven), `plugins/boathouse-browser` (the Bot's main model drives its tool), `plugins/computer` (tools for the main turn: only the pixel `computer` tool is Anthropic-only; the box shell tools and `agent_desktop` go to every provider), files and attachments (PDF pages rendered for the main turn), ctxtree, ctxpanel, health, routines (a routine run is a main turn), and briefings, google, notify, favicon, mcp. The `chromectl` plugin, the Ultrafast / Decisions browser agent and the `browserAgent` setting are removed.
- **Dead code:** `@siwc/local` `streamResponse` has no caller.

## Surprises and risks

Fixed on this branch (kept so the history is clear):

1. **Fixed: plan 429s were retried twice before payFor saw them.** The plan path passes `PLAN_POLICY` (no 429 in the retry set) from the OpenAI `review` call, and model-turn streams pass `GUARDED` (no fetch retries), so a plan limit costs one request before the key fallback or the stop notice.
2. **Fixed, mostly: the usage ledger missed calls.** Embeddings, rerank, stt, realtime, tts and codex write rows (see [Usage ledger](#usage-ledger)). Still unrecorded: web search and fetch tools (not model calls), live Claude Code sessions, and OpenCode, Cursor and ACP sessions (tokens on the session only).
3. **Fixed: mislabelled ledger sources.** Triage (#5), voice (#6, #7) and meetings (#8, #19) have their own sources. `voice`, `triage`, `stt`, `tts` and `realtime` keep the `chat` feature, and `meetings`, `embeddings` and `rerank` count as `background`.
4. **Fixed in part: audio was OpenAI-key-only.** Dictation, file and meeting transcription fall back to local whisper (no key, or a provider error), TTS falls back to `say`, and embeddings fall back to EmbeddingGemma. Realtime live transcription is still key-only (503 at upgrade), and the client then uses Apple STT or the file path.

Still open:

1. **The heartbeat turn runs on the full Bot model.** Only its optional gate is cheap. A Claude plan Bot is the exception: its heartbeats, routines and wakes run on the Background model, or fail with `NeedsUnattendedModel` when none is picked.
2. **The Claude Code judge (#10) runs on the Bot's main model**, not the Background model, so every gray-area tool call costs a full-model review.
3. **Fixed by removal: spending caps.** There are none any more; usage is only recorded and shown.
4. **A plain `task` worker can run on another provider.** It defaults to `lowModel(persona)`, so a worker for an Anthropic Bot may bill a different provider's key.
5. **"On-device" speech is not guaranteed.** The desktop STT helper and iOS hands-free fall back to Apple server recognition on unsupported hardware. iOS hold-to-talk never requires on-device.
6. **iOS shows only the voice and dictation notes.** `/api/voice` does not expose the other inputs (background model, retrieval engine, local runtimes), so the phone cannot build the background or speech notes, and it hides the search note.
7. **TTS and audio prices are approximations.** The API sends no seconds or characters, so TTS input is characters / 4 with a blended price, and transcription falls back to `bytes / 100` tokens when no usage arrives.
8. **Embedding tokens are estimated** at characters / 4, not read from the provider's usage. Fireworks has no price, so only tokens show.
9. **A key-present embeddings outage does not switch to local.** Only a missing key does. A down or rate-limited provider backs docs off (1, 5, 30 minutes, then `failed`) and search uses keyword results meanwhile. A present-but-rejected key never falls back either.
10. **The background-model local stand-in sends the model id `default`.** `lowFallback` returns `local:default`. llama-server accepts any name, but Ollama and LM Studio may reject it. **UNCERTAIN:** not tested on those runtimes. It also keys on "no key", not on an outage, and a cloud `reviewerModel` the owner chose is never replaced.
11. **`lowFallback` is installed after a lazy import.** The `local` plugin's `start` hook (`plugins/local/index.ts`) imports `chatgpt/session.js` lazily, because that module registers itself with `providers/keys.ts`, which imports the local plugin. So the stand-in is active a tick after boot, not synchronously.
12. **Audio is OpenAI-key-only for Realtime.** A ChatGPT-plan-only owner has no live Realtime transcription or OpenAI voice. Local whisper, `say` and Apple speech still work.
13. **Plan 429 surfaces at once, by design.** The owner asked for no retries before the fallback, so a 1 s `Retry-After` burst triggers `planFallback` (key billing, on by default) or `PlanStop`.
14. **STT 401/403 does not fall back.** A rejected OpenAI key surfaces its error instead of switching to local whisper. 429, quota, 5xx and unreachable still fall back.
15. **Fixed by removal: STT, TTS and embeddings were not budget-gated.** Nothing is.
16. **A mid-stream cloud TTS failure re-speaks the whole line locally.**
17. **Quick-check and Auto-mode confidence is the model's own stated number**, not token odds, so the bars (0.95 for quick checks, 0.9 for Auto mode) rest on a less calibrated number.

## Fallback map

What happens to each call in the [Summary table](#summary-table) under five conditions. "Plan only" means signed in to ChatGPT with no API key. Cells describe the code path; calls with several providers (#1) list them. A "stand-in" is an automatic switch to another engine. Where a call fails, its own section above says what the caller does.

Shorthand for retry layers:

- **T-A (Anthropic):** the SDK does not retry (`maxRetries: 0`). `withGuards` retries up to 4 times (500 ms backoff doubling to 8 s, a `Retry-After` up to 30 s honored) on 408/409/5xx/529 or a network error, and twice on a 429, only when nothing has streamed. A 400 naming a beta drops that beta and retries. The server-side fallback beta (`fallbacks:'default'`) is also sent.
- **T-O (OpenAI key, Fireworks, local chat):** model-turn streams have no fetch-level retries (`GUARDED`); `withGuards` retries them as in T-A. The OpenAI `review` call also gets `fetchWithPolicy`'s 2 retries on 429/5xx (30 s header timeout).
- **T-P (OpenAI on the plan):** like T-O but a 429 is not retried (`PLAN_POLICY`). `payFor` then uses the API key only if `planFallback` is on (the default), plan-only is off and a key exists; otherwise it throws `PlanStop` (never retried, shown as a notice).
- **stall:** a 90 s stream stall aborts the call, and one retry runs.

| Call | No key | Plan only | Rate-limited | Provider down | Offline |
|---|---|---|---|---|---|
| #1 Main chat turn | Anthropic Bot: error `NO_KEY_MESSAGE`. OpenAI Bot: error `NO_OPENAI_KEY` (or the plan, see next column). Fireworks Bot: error. Local Bot needs none. The Bot's model is never swapped for a local one | OpenAI Bot: the plan pays when it serves the model; an image in the newest turn or a model not on the plan needs the key (error, or `PlanStop` if plan-only). Anthropic and Fireworks Bots: no key error (the untouched default only swaps to OpenAI when an OpenAI *key* exists) | Anthropic: T-A. OpenAI key, Fireworks: T-O, then error. OpenAI plan: T-P | T-A or T-O or T-P, then error with a described message (`errorDetails`/`describeApiError`); stall applies | Same as provider down; only a local Bot keeps working |
| #2 Sub-agents and workers | as #1 on the worker's model (a plain `task` worker is on `lowModel`, so the provider can differ from the Bot's) | as #1 | as #1 | as #1 | as #1 |
| #3 Heartbeat turn | as #1. A Claude plan Bot runs on the Background model if one is picked, else `NeedsUnattendedModel` | as #1 | as #1 | as #1 | as #1 |
| #4 Prompt-cache prewarm | Anthropic: rejected (`prewarm_failed` audit). `claude-cli`: pre-spawns a process, no call. Other providers: skipped | none (Anthropic and Claude plan only) | T-A, then `prewarm_failed` | same | same |
| #6, #7 Voice turn and lookup | as #1 on the routed model (`lowModel` or Bot model) | as #1 | as #1 | as #1 | as #1; the failure reaches the call. **UNCERTAIN:** exact message |
| #8 Meetings live assist | Error written to the overlay (never throws). Model is `lowModel(agent)`, so the local stand-in applies as in #9 | OpenAI Bot: `gpt-6.1-terra` on the plan | as #1 | as #1 | as #1 |
| #9 Approval auto-review | lowModel. With no key for the provider and a local server running: `local:default`. Else error, so "ask the owner". A chosen cloud `reviewerModel` is used as is | OpenAI: `gpt-6.1-terra` on the plan. Anthropic or Fireworks Bot: as no key | T-x (by provider), then error, so "ask the owner" | same | same, or the local stand-in if the owner chose a local `reviewerModel` |
| #10 Claude Code judge | Bot's main model (`modelFor`), no local stand-in; anything but "allow" goes to the owner | as #1 | T-x, then the owner (aborts at 8 s) | same | same |
| #11 Context index summaries | as #9; failure means 10 min backoff | as #9 | as #9 | as #9 | as #9 |
| #12 Memory capture | as #9; error logged and ignored | as #9 | as #9 | as #9 | as #9 |
| #13 Memory decision | as #9; failure means ADD | as #9 | as #9 | as #9 | as #9 |
| #14 Live activity line | as #9. Error leaves deterministic labels | OpenAI: `gpt-6.1-terra` on the plan | error, deterministic labels | same | same |
| #15 Bot role refinement | as #9; 10 min backoff | as #9 | as #9 | as #9 | as #9 |
| #16, #17 Avatar spec, new-bot suggestion | as #9; the route returns the error | as #9 | as #9 | as #9 | as #9 |
| #19 Meeting notes and ask | lowModel (local stand-in as #9); error keeps the existing notes | as #9 | as #9 | as #9 | as #9 |
| #41 Main Bot router | as #9; failure, an unknown id or confidence under 0.75 means the main Bot answers itself | as #9 | as #9 | as #9 | as #9 |
| #20 Quick check | as #9; returns null, so each caller's own fallback (see Quick checks callers) | as #9 | 4 s timeout (1.5 s for steer triage), then null | same | same |
| #23 Embeddings: OpenAI | Local EmbeddingGemma stands in (`effective`/`fallback` in `/api/retrieval/status`); one re-index when the engine flips | same (the plan never pays embeddings) | T-O (2 retries), then a chunk-by-chunk retry, then docs back off 1/5/30 min and park as `failed`; keyword search meanwhile. No switch to local | same | same; local stays unused while the key exists |
| #24 Embeddings: Fireworks | as #23 | as #23 | as #23 | as #23 | as #23 |
| #25 Embeddings: local | This is the stand-in and the default | same | n/a | `llama-server` fails: engine `failed`, keyword search | works once the GGUF is downloaded; the first download needs a network |
| #26 Reranker | n/a (local, opt-in) | n/a | n/a | process failure keeps the fusion order | works |
| #27 Meeting question classifier | n/a (local) | n/a | n/a | cold or failed: null, so a regex | works |
| #28 Transcription: OpenAI | Local whisper if it is ready (`transcriberFor`); else 503 `no_key` | same as no key | A `provider` error (429, quota): whisper for that call if ready, else 502. No HTTP retry. A 401/403 (key rejected) is rethrown, not hidden by whisper | same (5xx falls back; 401/403 does not) | `unreachable` (a `provider` error): whisper if ready, else 502 |
| #29 Transcription: local whisper | n/a | n/a | n/a | model or binary missing: `status` says to install or download; a failed run is a 502 | works |
| #30 Live call transcription | HTTP 503 at the upgrade; the client uses Apple STT or the file path (#28, then whisper) | same | an upstream error ends the session; the client falls back the same way | same | the client cannot connect; same fallback |
| #31 Text to speech | 503 `no_key`; desktop speaks locally (`say`, or the page's local speech); iOS uses AVSpeech. `tts: auto` already picks local with no key | same | 429 or quota: the cloud line fails and `cloudWithLocalFallback` speaks it, and the rest of the call, locally | headers wait 4 s with one longer retry, then local | local voice |
| #32 Claude Code | Uses the CLI login unless `auth:'apiKey'`; with `apiKey` and no key the session cannot start | unaffected (it needs a Claude login, not ChatGPT) | the run stops with "Claude usage limit reached" | "Claude Code turn failed", the run stops | the run stops. **UNCERTAIN:** what a live pty shows |
| #35 Desktop Apple STT | no key needed | n/a | n/a | n/a | works on-device (server recognition on an unsupported Mac needs a network) |
| #36 Wake word | on-device | n/a | n/a | n/a | works |
| #37 macOS `say` | local | n/a | n/a | n/a | works |
| #38 iOS hands-free STT | no key needed | n/a | n/a | n/a | works on-device when supported |
| #39 iOS hold-to-talk fallback | no key needed | n/a | n/a | n/a | needs Apple's servers (never requires on-device). **UNCERTAIN** on a device without network |
| #40 iOS read-aloud | AVSpeech | n/a | n/a | n/a | works |

## System design

This section describes how the parts fit together. It was read from code on `build` at `75a067b7c`. Paths follow the same rule as the top of this document. Anything not confirmed is marked **UNCERTAIN**.

### High-level design

Boathouse is a local-first app. One Node server holds all state and runs all Bot turns. Every client talks to that server.

```mermaid
flowchart LR
  subgraph Mac["Owner's Mac"]
    D["Desktop app: Electron main + renderer"]
    S["Server: Hono HTTP + SSE + WS"]
    DM["Daemon: local-exec"]
    N["Native helpers: stt, wake, ptt, sck"]
    P["Plugins, in-process"]
    DB[("Data root: server.db, files, logs")]
    CX["Chrome extension"]
  end
  IOS["iOS app"]
  LLM["Model APIs and CLIs"]
  D -->|"spawns, supervises"| S
  D -->|"HTTP + SSE /events"| S
  D -->|"spawns, IPC credential"| DM
  D -->|"stdio / IPC"| N
  DM -->|"HTTP /uc/*, SSE /uc/watch"| S
  CX -->|"WS /ext/chrome"| S
  IOS -->|"HTTPS or HTTP over tailnet, paired token"| S
  S --- P
  S --- DB
  S -->|"HTTPS"| LLM
```

| Part | What it is | Verified in |
|---|---|---|
| Server | `packages/server`. Hono app served by `@hono/node-server`. Binds `127.0.0.1` on `PORT` (default 4000). `bind.ts` can add one extra listener on a tailnet address (`PUT /api/bind`), shared with the HTTP upgrade handler. | `main.ts:30`, `config.ts:21`, `bind.ts` |
| Server process | In the packaged app the desktop main process forks it (`forkPackaged('server')`) and respawns it with backoff. In dev it spawns it with `spawn`. Remote mode never spawns. | `packages/desktop/src/main/server.ts:67-92` |
| Desktop app | `packages/desktop`. Main process reads the owner token from `server.json`, calls the server with a bearer token, and follows `GET /events` (SSE). The renderer is the UI. | `packages/desktop/src/main/events.ts`, `server.ts:103` |
| Daemon | `packages/daemon`. A separate process on the owner's computer. It implements the `local-exec` slot: shell, file read/write, iMessage, Chrome profile access, each behind per-action permissions and a deny list. It connects out to the server: `POST /uc/hello`, `GET /uc/watch` (SSE), `POST /uc/poll`, `POST /uc/submit`. The desktop app starts it and hands over a credential. | `packages/daemon/src/main.ts`, `transport.ts`, `executor.ts`, `packages/desktop/src/main/daemon.ts` |
| iOS app | `ios/`, with `BoathouseKit` (API client) and the app target. It starts unpaired, pairs with a code (`plugins/devices/pairing.ts`) and then calls the same HTTP API with a device token. The server reaches it through a tailnet address; `ConnectionState.swift` separates "tailnet down" from "server down behind `tailscale serve`". | `ios/Boathouse/App/AppState.swift`, `plugins/devices/`, `bind.ts` |
| Chrome extension | `clients/browser-extension`. The `chromectl` plugin, its `/ext/chrome` socket and its MCP endpoint are gone; the extension is a side panel that pairs as a device. **UNCERTAIN:** the extension's README still names `/api/chromectl/pair`, which the server answers with 404. | `clients/browser-extension/` |
| Native helpers | Swift binaries under `packages/desktop/native/`: `stt` (Apple speech to text), `wake` (wake word), `ptt` (push to talk), `sck` (ScreenCaptureKit capture). Each is wrapped by a file in `packages/desktop/src/main/` (`appleStt.ts`, `wake.ts`, `ptt.ts`, `sck.ts`). | `packages/desktop/native/`, `packages/desktop/src/main/` |
| Plugins | `plugins/<id>/`, all built in and loaded in-process. A manifest (`PluginManifest`, `plugins/types.ts`) adds tools and optional hooks. | see below |

Plugin hooks, grouped (names from `plugins/types.ts`):

- Surface: `tools`, `serverTools`, `routes`, `publicRoutes`, `upgrades` (websocket), `widgets`, `library`, `search`, `index`.
- Prompt: `guide`, `context`, `notes`, `wakeNotes`, `viewMessages`, `turnAgent`, `attachments`, `claimAttachments`.
- Lifecycle: `migrate`, `start`, `booted`, `purge`, `connect`, `disconnect`, `onAgentCreate`, `onAgentCopy`, `onAgentDelete`.
- Turn events: `turnDone`, `turnEnd`, `onSteer`, `onRequest`, `threads` (a plugin owns a conversation), `inbox`.
- Storage: `collections` (JSON doc tables) and `schema` (raw `CREATE TABLE`). Boot-time only.
- Slots: `provides` and `consumes`. `SLOTS` in `slots.ts` lists `sandbox`, `browser`, `memory`, `search`, `transcriber`, `notify`, `credential-store`, `retrieval`, `local-exec`, `browser-logins`, `secure-approval`, `audio-capture`, `local-runtime`. A slot has a side: `server`, `agent` (the daemon) or `client`.

### Data

The data root is `BOATHOUSE_DATA_ROOT`, else `GROKBOT_DATA_ROOT`, else `~/.boathouse`. If `~/.grokbot-clone` has data (`server.db`, `server.json` or `settings.json`) and `~/.boathouse` has none, the old directory is used (`packages/protocol/src/dataroot.ts`). Everything below is under the data root unless stated.

| Store | Where | Written by | Read by |
|---|---|---|---|
| Main SQLite DB (WAL) | `server.db` | `db.ts`, plugin `collections` and `schema` | all server code |
| Chat transcript | tables `messages`, `entries`; `entries_fts` (FTS5, migration 2) kept in sync by triggers | `loop.ts` and the entry store | chat view, hybrid search |
| JSON doc tables | `agents`, `routines`, `tasks`, `machines`, `approvals`, `skills`, `suggestions`, `inbox`, plus plugin collections (`files`, `file_versions`, `attachments`, ...) | `Coll` / `ctx.store(name)` | the owning code |
| Settings | row `settings` in the DB key-value table, as JSON | `settings.ts` via `PUT /api/settings` | server, desktop main, clients |
| Credentials | table `credentials` (hashed device and machine tokens); owner token in `server.json` | `auth.ts`, `config.ts:46`, devices plugin | `auth.ts`, desktop main |
| Migrations | `MIGRATIONS` in `db.ts`, append only; version bump in the same transaction | `migrate()` at `openDb` | startup |
| DB backups | `backups/server-<tag>-<ts>.db` (`VACUUM INTO`): `pre-vN` before a migration, `pre-build-<old>-to-<new>` at the first start of a new build (checked), `auto` on a timer (checked first; one that fails is `.bad`) | `backupDb` in `db.ts` | owner restore |
| Audit log | `audit.jsonl` (0600, append only) and table `audit` | `audit.ts` (`Audit.log`, secrets redacted) | Activity views, `/api` audit queries |
| Memory | memory slot provider; memory lines are also indexed as `kind: 'memory'` in retrieval | `plugins/memory/` | `memory_recall`, prompt "Your memory" block |
| Files / Library | `bots/<id>/files/`, crew folders `crews/<id>/files/`, `files.index.json` beside them (outside the Bot's box on purpose); attachments in `.attachments` | `plugins/files/` | Bot tools, Library, box mount at `/home/box/files` |
| Retrieval store | tables `rag_docs`, `rag_chunks`, `rag_vecs` (per-embedder vectors) and `rag_fts` (FTS5) in `server.db` | `plugins/retrieval/store.ts` | document search, memory recall, palette search |
| Local models | `models/` (embedding GGUF, `plugins/retrieval/index.ts:177`), `whisper/ggml-<id>.bin` (`plugins/voice/whisper.ts:88`) | checksummed downloads | llama-server, whisper |
| Secrets | vault records sealed in the DB; data key in the login Keychain via the `security` CLI (`k1:`), else a legacy file key (`v1:`). Provider API keys are rows in the `provider_keys` collection, each sealed with the same data key (`providers/keys.ts`: `seal`/`open`). `resolveKey` returns the stored key, else the environment variable (for example `ANTHROPIC_API_KEY`). | `plugins/vault/`, `plugins/secrets/` | tools through `vault_fill` |
| Backup repo | encrypted object store with `objects/` and `snapshots/` | `plugins/backup/engine.ts` | Settings backup and restore |
| Logs | `logs/server.log` | `log.ts` | Dev mode, crash reports |
| Daemon state | `machine-id`, `local-exec-daemon.json` and `local-exec-supervisor.json`, under the daemon's data root (`dataRoot()` in `packages/daemon/src/settings.ts`) | `packages/daemon/src/state.ts`, `main.ts` | daemon, desktop supervisor |

**UNCERTAIN:** where the Mac Keychain holds the data key beyond the `security` CLI entry (`k1:`); the Keychain item name was not read.

### LLMs

The call inventory is above: [Summary table](#summary-table), [Provider routing](#provider-routing), [Billing](#billing-chatgpt-plan-vs-api-key) and [Quick checks](#quick-checks-the-background-model), [Usage ledger](#usage-ledger) and the [Fallback map](#fallback-map). The path of one call (the `claude-cli` and `opencode` clients run under the owner's login and skip the key and payFor boxes):

```mermaid
flowchart LR
  C["Caller: loop, plugin, tool"] --> G["ctx.claude = withGuards"]
  G -->|"halt, retry, ledger"| R["router: provider prefix"]
  R --> A["anthropic client"]
  R --> O["openai client"]
  R --> F["fireworks / local / custom client"]
  R --> CL["claude-cli client"]
  O --> PF{"payFor"}
  PF -->|"plan"| PL["ChatGPT plan OAuth"]
  PF -->|"key"| OK["OpenAI API key"]
  A --> AK["Anthropic key"]
  F --> LR["Fireworks key or local runtime"]
  Q["triage / predicate"] --> DEC["decisions.ts"]
  DEC -->|"review on lowModel"| G
```

- `ctx.claude` is wrapped in `withGuards` (`claude.ts` `withGuards`). The router (`providers/router.ts`) picks the client by model prefix.
- Quick checks go through `decisions.ts`, which makes one `ctx.claude.review` call on `lowModel`, so routing, billing and the ledger apply as for any other call. Any failure means no quick check (`null`).
- When a Bot's provider has no key and a local server runs, background calls (`lowModel`) use `local:default`. The Bot's own model is never swapped.
- Local runtimes are llama-server, Ollama or MLX, found by `plugins/local/runtime.ts` (default probe `127.0.0.1:8080`). Retrieval and whisper start their own processes.

### Agents

**Bots.** A Bot is a row in the `agents` collection: name, instructions (persona), `model`, `plugins`, `skills`, `approvalModes`, `planMode`, `skipPermissions`, `allowTools`, `proactivity` (`packages/protocol/src/index.ts`). The model is `settings.modelFor(agent)`.

**The loop.** `loop.ts` `runConversation` runs one conversation: build the prompt from the persona and plugin `context` blocks, stream from the model, run tool calls, repeat until the model stops. Each tool call passes `toolpipeline.ts` (`gateDecision`, taint tracking, audit, undo record). In plan mode (`planMode`) only tools marked `readOnly` run; others return `PLAN_REFUSAL` (`loop.ts:1839`). Composer modes (Normal, Plan, Skip) set `planMode` and `skipPermissions`. Skip permissions stays on until the owner turns it off (a PATCH, audited as agent_mode_change).

**Approvals.** A gated call creates a card in `approvals` and waits. The card reaches clients over SSE. The owner approves or declines. `autoReview` (`approvals.ts`) can decide with `lowModel`; Auto mode (`automode.ts` `classify`) is one review on `lowModel`. A reply from the owner mid-turn steers the turn (`approvals.steer`).

**Workers and sub-agents.** `tools/task.ts` calls `runConversation` with `child: true`, `quiet: true`, effort low. The tool offers `background` runs and `ask_bot` (another Bot). `routing.ts` maps a job type to a tier (`low`, `medium`, `high`): low is the Background model (which can be on another provider), medium stays on the Bot's provider, high is the Bot's model. A plain `task` worker defaults to `lowModel(persona)`. A validated job tries low, then medium. Plugins can mark themselves `childExcluded`.

**Crews.** `plugins/crew/` groups Bots with a shared brief and files and one thread. It drives the thread as a `threads` plugin. A room (`room.ts`) calls Bots by `@` mention (`mentions.ts`); a Bot can `pass`. No model call picks who answers (the floor manager was removed). Brakes: 3 messages per Bot, 8 Bot messages and 300 s per owner post. A Bot-to-Bot thread continues only on an explicit @tag. The main Bot router (#41) is a separate pre-turn call.

**Routines and triggers.** `plugins/routines/` stores routines (cron, once, webhook, app event). `scheduler.ts` ticks every 60 s for due routines, heartbeats and digests. Heartbeat (`heartbeat.ts`) is a low-effort, read-only turn in session `hb:<agentId>`; the reply `NO_REPLY` shows nothing. Routines, heartbeats and wakes of a Claude plan Bot run on the Background model (`unattendedAgent`) or fail with `NeedsUnattendedModel`. Webhooks arrive at `POST /hooks/:id?k=<secret>` (`hooks.ts`, off unless the owner allows them). Gmail and calendar events come from `plugins/google/gmail-trigger.ts` and `calendar-trigger.ts`, GitHub events from `plugins/watches/github-trigger.ts`.

**External coding agents.** `plugins/claude-code` starts the vendor CLI as a session the Bot controls. Codex (`plugins/codex-cli`) is a further engine behind the same session UI. OpenCode, Cursor and ACP engines were removed; old session records keep their engine id and are read-only.

- Claude Code runs through the Agent SDK or, in Live mode, a `claude` pty. Hook events are written to a `claude-<id>.hooks.jsonl` file through `--settings`, and `onHook` (`runner.ts:901`) turns them into session state. Tool calls are judged by `plugins/claude-code/policy.ts` (rules, then `judgeTool`, a review on the Bot's main model), with an allow, deny or ask verdict. The verdict returns over HTTP: the `PreToolUse` hook command pipes the payload to `curl -X POST http://127.0.0.1:<port>/claude-code-hook/<id>` with an `x-hook-secret` header (`runner.ts:1004`). The route (`policy.ts:818`) answers with Claude Code's hook JSON (`hookSpecificOutput.permissionDecision`), or 204, which leaves the TUI's normal prompt. A live terminal is served on `GET /api/coding/terminals/:id/ws`.
- The Bot's own Linux computer is a separate path: plugin `computer` (Docker or Apple containers) and `code` (`execute`).

One owner message in a Bot's chat:

```mermaid
sequenceDiagram
  participant U as Desktop UI
  participant S as Server HTTP
  participant L as loop.ts
  participant M as Model
  participant T as Tools
  participant A as Approvals
  U->>S: POST /api/sendPrompt with bearer token
  S->>L: loop.sendPrompt
  L->>M: stream prompt and tools
  M-->>L: text and tool_use
  L-->>S: SSE events
  S-->>U: GET /events
  L->>T: tool call via toolpipeline
  T->>A: gate for writes, outbound, tainted
  A-->>U: approval card
  U->>A: approve or decline
  A-->>T: decision
  T-->>L: tool result
  L->>M: next request
  M-->>L: final text
  L-->>U: SSE turn end
  L->>S: plugin turnEnd, turnDone, memory capture
```

The chat message route is `POST /api/sendPrompt` (`http.ts:272`), which calls `ctx.loop.sendPrompt` (`loop.ts:486`).

## Custom providers, model capabilities, fallback

- **Custom providers** (`Settings.customProviders`, owner-only routes in `plugins/providers`): any OpenAI-compatible Chat Completions endpoint, reached through the same client as Fireworks and Local. Model ids are `<providerId>:<model>`. A bare id is Anthropic; a slug prefix that is neither built in nor configured is refused by the router with a `ConfigError` naming it. The key is sealed in `provider_keys` under `custom:<id>` (never in settings, never returned; only its last 4 characters are).
- **Local models in the picker** (`plugins/local`): every running local server is probed on each picker read (30 s cache) and by a 30 s background poll: llama.cpp `:8080`, Ollama `:11434`, LM Studio `:1234`, MLX `:8080`, and the "Other server" address (Settings, or `BOATHOUSE_LOCAL_URL`). Models from all of them are listed together as `local:<id>` under the "On this Mac (free)" group, and the group is hidden when no server answers. `localBaseFor(ctx, model)` sends each `local:<id>` request to the server that listed it (a tier id such as `local:default`, or an id not listed yet, goes to the owner's picked runtime). Tools are sent as OpenAI function tools, so the server needs tool-call support: llama-server has `--jinja` on by default.
- **`capsOf(model)`** (`providers/caps.ts`) is the one place that answers "what can this model do": owner override (`Settings.modelOverrides`), then the provider's own model list (context window, vision, price), then built-in tables, then defaults. Behaviour that used to test the provider string (images, PDFs, reasoning parameter, context clearing, cache marks, tool search, context window, price) reads it. Wire shape (which client, which request format) is still chosen by provider.
- **Fallback** (`Settings.fallbackModel`): in `withGuards`, after retries are used up on a transient failure with nothing streamed and no Stop, the request is sent once to the fallback through its own client. It is skipped when the fallback cannot take the request (tools, images, PDFs, size), for background calls (activity, botid, triage), and it never falls back again. Usage is recorded against the fallback, and the chat gets one notice per turn.
