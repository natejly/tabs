# LLM and model calls

An inventory of every model call Boathouse can make. It covers generation, quick checks, embeddings, speech, external coding CLIs, on-device models and dev scripts. It was built by reading the code on `build` at `f245efaf` (2026-10-27). Paths are relative to `packages/server/src/` unless they start with `packages/`, `ios/` or `scripts/`. Line numbers are approximate anchors. Anything not confirmed in code is marked **UNCERTAIN**.

Terms used below:

- **Bot model**: `settings.modelFor(agent)`. That is `agent.model`, else the global model. The default is `anthropic:claude-sonnet-5-5`.
- **lowModel**: `settings.lowModel(agent?)` in `settings.ts:253`. It is the owner's `reviewerModel` if it was changed from `anthropic:claude-haiku-5-5`. Otherwise it is the low tier of the Bot's provider (haiku-5-5, gpt-6-luna, or Fireworks llama-3.1-8b). A local Bot stays on its own model.
- **FAST**: `voiceRoute.ts:5`. Anthropic `claude-haiku-5-5`, OpenAI `gpt-6-luna`, Fireworks `llama-v3p1-8b-instruct`. Local has no entry.
- **payFor**: `plugins/chatgpt/pay.ts`. It decides whether an OpenAI Responses call is billed to the ChatGPT plan or to the API key (see [Billing](#billing-chatgpt-plan-vs-api-key)).
- **ledger**: a row in `usage_calls`, recorded by `withGuards` (`claude.ts:279`) or by a direct `ctx.usage.record`.

## Summary table

| # | Feature | Where | Provider | Default model | API | Billing | Stream |
|---|---|---|---|---|---|---|---|
| 1 | Main chat turn (also routines, task results, wake) | `loop.ts:1084` `converse` | Bot's provider | Bot model (`claude-sonnet-5-5`) | Anthropic Messages / OpenAI Responses / Fireworks or local chat completions | Anthropic key; OpenAI via payFor; Fireworks key; local free | yes |
| 2 | Sub-agents, `task`, `ask_bot`, `run_in_background` workers | `tools/task.ts:95` to `runConversation`; tiers in `routing.ts` | Bot's provider | persona model, or a tier from `routeJob` | same as #1 | same as #1 | yes |
| 3 | Heartbeat turn | `heartbeat.ts:141` | Bot's provider | Bot model (full, effort low) | same as #1 | same as #1 | yes |
| 4 | Prompt-cache prewarm | `loop.ts:701`, `plugins/voice/thread.ts:204` | Anthropic only | Bot model (+ FAST on voice) | Messages, `max_tokens:0` | Anthropic key | no |
| 5 | Steer/parallel triage fallback | `loop.ts:480` `triageDefault` | Bot's provider | FAST | stream, `tools:[]` | per provider | yes (collected) |
| 6 | Voice spoken turn | `plugins/voice/thread.ts:298` `converse` | Bot's provider | `routeVoiceModel`: FAST or Bot model | stream | per provider | yes |
| 7 | Voice lookup answer | `plugins/voice/thread.ts:275` `answerLookup` | Bot's provider | same as #6 | stream | per provider | yes |
| 8 | Meetings live assist (overlay) | `plugins/meetings/assist.ts:63` | Bot's provider | `assistModel` or FAST or lowModel | stream | per provider | yes |
| 9 | Approval auto-review | `approvals.ts:106` `autoReview` | lowModel's | lowModel | review (JSON schema) | per provider | no |
| 10 | Claude Code tool-call judge | `plugins/claude-code/policy.ts:240` `llmJudge` | lowModel's | lowModel | review | per provider | no |
| 11 | Library/context index summaries | `plugins/core/ctxindex.ts:80` | lowModel's | lowModel | review | per provider | no |
| 12 | Memory capture at turn end | `plugins/memory/facts.ts:57` `captureTurn` | lowModel's | lowModel | review | per provider | no |
| 13 | Memory ADD/UPDATE/SUPERSEDE decision | `plugins/memory/decide.ts:124` `decideMemory` | lowModel's | lowModel | review | per provider | no |
| 14 | Live activity line | `plugins/activity/index.ts:27` | Anthropic/OpenAI | `activity.model`, else haiku / gpt-6-luna | review | per provider | no |
| 15 | Bot role refinement | `plugins/agents/botid.ts:70` `refine` | lowModel's | lowModel | review | per provider | no |
| 16 | Bot avatar spec (living avatars) | `plugins/agents/botid.ts:91` | lowModel's | lowModel | review | per provider | no |
| 17 | New-bot suggestion | `plugins/agents/botid.ts:169` | lowModel's | lowModel | review | per provider | no |
| 18 | Crew router fallback | `plugins/crew/router.ts:49` | lowModel's | lowModel | review | per provider | no |
| 19 | Meeting notes, summary, expand, ask | `plugins/meetings/model.ts:11` `askMarkdown` | notesModel's | `notesModel`, else lowModel | review | per provider | no |
| 20 | Quick check: OpenAI Decisions | `decisions.ts:55` `decisionsCall` | OpenAI | `gpt-6-luna` | `POST /v1/decisions` | **API key only** | no |
| 21 | Quick check: Responses luna (fallback, or chosen model) | `decisions.ts:135` `responsesAnswer` | OpenAI | `gpt-6-luna` | `POST /v1/responses` | payFor | yes (collected) |
| 22 | Quick check: local logprobs | `decisions.ts:167` `choiceOn` to `plugins/local/runtime.ts` | local runtime | `local:qwen3-1.7b` / `local:gemma-3-1b` | llama.cpp `/completion` or `/chat/completions` logprobs | free | no |
| 23 | Embeddings: OpenAI | `plugins/retrieval/openai.ts:18` | OpenAI | `text-embedding-3-small` @256 | `POST /v1/embeddings` | API key only | no |
| 24 | Embeddings: Fireworks | `plugins/retrieval/fireworks.ts:19` | Fireworks | `fireworks/qwen3-embedding-8b` @256 | `POST /inference/v1/embeddings` | Fireworks key | no |
| 25 | Embeddings: local (default) | `plugins/retrieval/llama.ts:218`, `plugins/local/runtime.ts:196` | llama-server / local runtime | EmbeddingGemma 2 270M Q8 | `/v1/embeddings` | free | no |
| 26 | Reranker (opt-in) | `plugins/retrieval/llama.ts:234` | llama-server | `$BOATHOUSE_LLAMA_RERANKER` | `/v1/rerank` | free | no |
| 27 | Meeting question classifier | `plugins/meetings/qcheck.ts:36` `classify` | llama-server | EmbeddingGemma 2 | `/v1/embeddings` | free | no |
| 28 | File/dictation transcription: OpenAI | `plugins/voice/transcriber.ts` | OpenAI | `gpt-transcribe`, fallback `gpt-4o-transcribe` | `POST /v1/audio/transcriptions` | API key only | no |
| 29 | Transcription: local whisper.cpp | `plugins/voice/whisper.ts` | local | `base.en` | whisper-server / whisper-cli | free | no |
| 30 | Live call transcription | `plugins/voice/live.ts` | OpenAI | `gpt-live-transcribe` | Realtime WS `?intent=transcription` | API key only | yes |
| 31 | Text to speech | `plugins/voice/speech.ts:34` | OpenAI | `gpt-4o-mini-tts` | `POST /v1/audio/speech` (wav) | API key only | yes (body) |
| 32 | Claude Code sessions | `plugins/claude-code/runner.ts` | Anthropic (CLI/Agent SDK) | `s.model ?? config.model`, else CLI default | Claude Agent SDK / `claude` pty | CLI login (default) or Anthropic key | yes |
| 33 | Codex sessions | `plugins/codex/run.ts:287` | OpenAI (CLI) | tool `model` arg, else CLI default | `codex exec --json` / pty | Codex's own login | yes |
| 34 | Cursor sessions | `plugins/cursor/run.ts:254` | Cursor (CLI) | tool arg, else `cursorModel(...)`, else `grok-4.7-high` | `cursor-agent` | Cursor's own | yes |
| 35 | Desktop Apple STT | `packages/desktop/native/stt/main.swift` | Apple on-device | SFSpeechRecognizer en-US | Speech framework | free | yes |
| 36 | "Hey Boathouse" wake word | `packages/desktop/native/wake/main.swift` | Apple on-device | SFSpeechRecognizer (on-device required) | Speech framework | free | yes |
| 37 | Desktop local read-aloud | `packages/desktop/src/main/voice.ts:142` `createSpeaker` | macOS `say` | Samantha/Ava/Zoe | `/usr/bin/say` | free | chunked |
| 38 | iOS hands-free STT | `ios/Boathouse/App/HandsFree.swift:354` | Apple | SFSpeechRecognizer | Speech framework | free | yes |
| 39 | iOS hold-to-talk fallback | `ios/Boathouse/App/VoiceSession.swift:111` `deviceTranscript` | Apple | SFSpeechURLRecognitionRequest | Speech framework | free | no |
| 40 | iOS read-aloud | `ios/Boathouse/App/VoiceSession.swift:96`, `HandsFree.swift:268` | Apple | AVSpeechSynthesizer | AVFoundation | free | yes |

Quick-check **callers** (they all reach #20–#22 through `triage`, `triageChoice` or `predicate`) are listed in [Quick checks](#quick-checks-decisions-responses-luna-local). Dev-only scripts are listed in [Dev scripts and evals](#dev-scripts-and-evals).

Count: 34 product call sites on the server and clients (#1–#34), 6 on-device model uses (#35–#40), 8 quick-check callers that issue their own questions, and 4 dev scripts or evals that can spend real keys.

## Provider routing

`providers/router.ts` `createRouter` (wired in `main.ts`) picks the client from the `provider:` prefix (`providers/models.ts` `splitModel`). A bare id is treated as Anthropic's.

| Prefix | Client | Endpoint | Key |
|---|---|---|---|
| `anthropic` | `createClaude` (`claude.ts`), Anthropic SDK | `api.anthropic.com/v1/messages` (`beta.messages.stream` / `messages.create`) | `resolveKey(ctx,'anthropic')`: stored key, else `ANTHROPIC_API_KEY` |
| `openai` | `createOpenAI` (`providers/openai.ts`) | `POST https://api.openai.com/v1/responses`, `stream:true`, `store:false` | plan OAuth token or API key, chosen by payFor |
| `fireworks` | `createFireworks` (`providers/fireworks.ts`) | `POST https://api.fireworks.ai/inference/v1/chat/completions` | Fireworks key |
| `local` | `createFireworks({name:'Local'})` | `POST <active local base>/chat/completions` | none (or a local key) |

Every call through `ctx.claude` passes through `withGuards` (`claude.ts:279`). It does the following:

- checks halt and budget;
- retries once after 1 s on a transient failure (connection error, 5xx, 529, overloaded) when nothing has streamed yet;
- records the ledger row. Billing comes from `req.paid`, else `local` for local models, else `api_key`. Plan-billed calls cost $0.

`ClaudeClient` has three methods:

- `stream`: the tool loop.
- `review`: one-shot JSON-schema output.
  - Anthropic: `messages.create`, `max_tokens 4096`, `effort low`, 120 s timeout.
  - OpenAI: Responses with a strict `json_schema`, streamed and collected, through payFor.
  - Fireworks and local: chat completions with `response_format`.
- `prewarm`: Anthropic only. Other providers return an empty message.

Anthropic main-turn specifics (`claude.ts`):

- `max_tokens 64000`, adaptive thinking, `output_config.effort = settings.effort` (default `medium`).
- Prompt caching.
- Betas: `server-side-fallback-2026-07-01` with `fallbacks:'default'`, and context editing (`clear_tool_uses`). The compaction beta `compact-2026-01-12` is added when enabled.
- A 400 naming a beta turns that beta off for the process, then the call is retried.
- SDK `maxRetries: 3`.
- A 90 s stall watchdog (`BOATHOUSE_STREAM_STALL_MS`).

OpenAI-specific: `postJson` (`providers/wire.ts:125`) goes through `fetchWithPolicy` (`util.ts`). That gives a 30 s timeout and 2 retries on 429/500/502/503/504 or a network error.

### Defaults and tiers

Model ids come from `packages/protocol/src/index.ts` and `providers/models.ts`:

- `DEFAULT_MODEL = anthropic:claude-sonnet-5-5`
- `REVIEWER_MODEL = anthropic:claude-haiku-5-5`
- `OPENAI_DEFAULT = openai:gpt-6.1-sol`
- `OPENAI_CHEAP = openai:gpt-6-luna`

`TIERS` in `providers/models.ts`:

| Provider | medium (main chat) | low (background) |
|---|---|---|
| anthropic | claude-sonnet-5-5 | claude-haiku-5-5 |
| openai | gpt-6.1-sol | gpt-6-luna |
| fireworks | llama-v3p3-70b-instruct | llama-v3p1-8b-instruct |
| local | local:default | local:default |

- `settings.globalModel()` swaps the untouched Anthropic default for `gpt-6.1-sol` when only OpenAI has a key.
- The OpenAI picker offers only `OPENAI_MODELS`: gpt-6-astra, gpt-6.1-sol, gpt-6-sol, gpt-6-luna, and the gpt-5.x rows.
- `migrateOpenAi` rewrites unlisted OpenAI ids to gpt-6.1-sol, and old small ids in cheap slots to gpt-6-luna.
- The Anthropic catalog is fetched live from `GET /v1/models`.
- `BOATHOUSE_FAKE_PROVIDER=1` swaps in `providers/fake.ts`, which makes no network calls.

## Billing: ChatGPT plan vs API key

`payFor` is used by exactly two paths: the OpenAI client (`providers/openai.ts` `authed`, which covers #1–#19 on OpenAI models) and `responsesAnswer` (#21). It works through these steps in order:

1. **Newest turn has an image.** The API key pays. If you are signed in with "ChatGPT plan only" on, it throws `PlanStop`. With no key it throws `IMAGE_NEEDS_KEY`.
2. **No plan source.** The API key pays.
3. **Model not on the plan** (`plan.serves`: the plan's `GET /v1/models` list via `@siwc/local`, cached 10 minutes). The API key pays, unless plan-only is on.
4. **Otherwise the plan pays.** The OAuth bearer goes to the same `api.openai.com/v1/responses` URL, with all images stripped. On a 401 it refreshes the token once.
5. **429, a usage-limit message, or a dead token.** The API key is used only if `planFallback` is on, `planOnly` is off, and a key exists. Otherwise it throws `PlanStop` with a readable notice. Both settings default to off.

Everything else is API key (or local, free) only. That covers Decisions (#20), embeddings (#23, #24), transcription (#28, #30), TTS (#31), Anthropic and Fireworks. The ChatGPT sign-in package is `packages/siwc` (OAuth issuer `auth.openai.com`). The server uses only its `accessToken`, `listModels`, `signIn` and `getSession`.

## Generation calls

### 1. Main chat turn

- **Trigger:** an owner message, a routine run, a wake, or a task-result turn. All go through `runConversation`. Source labels are `user`, `routine`, `heartbeat` and `task`.
- **Model:**
  - default: the Bot model;
  - overrides: a per-turn voice model (`setTurnModel`) or a routed `o.model`.
- **Fallbacks:**
  - withGuards retries a transient failure once;
  - the Anthropic SDK retries up to 3 times and drops a rejected beta;
  - an image error strips images from history and retries once (`loop.ts`).
- **Extra rounds:** agent persistence and error nudges add rounds of this same call, bounded by `loop.persistence` and `maxRounds`.
- **Web search:**
  - Anthropic Bots get `web_search_20260209` and `web_fetch_20260209` server tools (`plugins/web/index.ts`). These are billed inside the turn;
  - OpenAI maps `web_search` to its built-in tool;
  - other providers use Brave (`plugins/web/tools.ts:110`, `BRAVE_API_KEY`). That is a search API, not a model call.

### 2. Sub-agents and workers

- **Where:** `tools/task.ts:95` calls `runConversation` with `child:true, effort:'low', quiet:true, source:'task'`.
- **Model:** the persona's model, except `run_in_background`, which uses `routeJob` in `routing.ts`:

  | Job kind | Tier | Model |
  |---|---|---|
  | lookup, summarize | low | FAST |
  | research, data, writing | medium | Anthropic DEFAULT_MODEL / OpenAI OPENAI_DEFAULT |
  | code, general | high | Bot model |

- **Validated jobs:** a job with a `check` tries low, then medium.
- **Audit:** the choice is logged as a `route` audit.

### 3. Heartbeat turn

- **Where:** `heartbeat.ts:141`, a read-only `runConversation` with effort low.
- **Model:** the full Bot model. It is not downgraded to lowModel.
- **Gate:** the optional quick-check gate (`decisionsGate`) is listed under quick checks.

### 4. Prompt-cache prewarm

- **Where:**
  - `loop.ts:701`: when a Bot becomes visible, at most once per 4 minutes;
  - `plugins/voice/thread.ts:204`: at call start, for the Bot model and FAST.
- **API:** `messages.create` with `max_tokens:0`. Anthropic only.
- **Ledger:** yes, source `prewarm`. Failures are audited as `prewarm_failed`.

### 5. Steer/parallel triage fallback

- **When:** a burst of owner messages arrives while a turn is live. The quick check (`loop.ts:469`, 1.5 s, 0.95 bar) runs first. When it does not decide, `loop.ts:480` streams this call.
- **Model:** FAST for the Bot's provider, `tools:[]`, effort low, `AbortSignal.timeout(1500)`.
- **Output:** JSON `{verdict, target, long}`.
- **Fallback:** any failure, or a local Bot (no FAST entry), means "steer the newest".
- **Ledger:** labelled `source:'user'`.

### 6–7. Voice turns

- **Where:** `plugins/voice/thread.ts` `runVoiceTurn`:
  - `converse` (line 298) runs up to 3 rounds, with the handoff, end, lookup and settings tools;
  - `answerLookup` (line 275).
- **Model:** `routeVoiceModel` (`voiceRoute.ts:10`), mode `auto|same|fast` (default `auto`). It picks FAST for short, tool-free asks when the account lists that model. Otherwise it uses the Bot model.
- **Effort:** `VOICE_EFFORT = 'low'`. Streamed.

### 8. Meetings live assist

- **Where:** `plugins/meetings/assist.ts:63`.
- **Trigger:** from the overlay, as a detected or typed question, `say`, or `screen` (which includes a screenshot).
- **Model:** `meetingPrefs.assistModel || FAST[Bot provider] || lowModel()` (`plugins/meetings/prefs.ts:31`).
- **Request:** `tools:[]`, effort low, thinking omitted, streamed.
- **Retrieval:** runs a retrieval search first, which costs an embedding call.
- **Abort:** a newer call for the same meeting aborts the old one.

### 9–19. Background `review` calls

These are non-streaming JSON-schema calls. They go through `ctx.claude.review`, so routing, billing and the ledger apply.

| # | Call | Trigger | Model | Source | Fallback |
|---|---|---|---|---|---|
| 9 | `approvals.ts:106` autoReview | A tool needs approval and the three quick checks did not decide | lowModel(agent) | reviewer | failure means "ask the owner" |
| 10 | `plugins/claude-code/policy.ts:240` llmJudge | A Claude Code gray-area tool call with `permissions.agentDecides`, 8 s race | lowModel() | cc-approval | anything but "allow" goes to the owner |
| 11 | `plugins/core/ctxindex.ts:80` | Background indexing of Library and context items, hourly cap, 4 in flight | lowModel(agent) | reviewer | 10 min backoff; never for untrusted items |
| 12 | `plugins/memory/facts.ts:57` captureTurn | `turnEnd` after a clean owner turn | lowModel(agent) | memory-capture | errors logged and ignored |
| 13 | `plugins/memory/decide.ts:124` decideMemory | A new memory note has near neighbours | lowModel(agent) | memory | failure or no neighbours means ADD |
| 14 | `plugins/activity/index.ts:27` | A Bot is working and someone is viewing; `activity.enabled`; the plugin is default-off | `activity.model`, else haiku (Anthropic) or gpt-6-luna (OpenAI); other providers make no call | activity | deterministic labels |
| 15 | `plugins/agents/botid.ts:70` refine | Auto-role Bot, once per fingerprint | lowModel(a) | botid | 10 min backoff |
| 16 | `plugins/agents/botid.ts:91` | `POST /api/botid/avatar/:id` (Regenerate). Returns `{glyph, hat, eyewear, accessory, colors}`; no image model | lowModel(a) | botid | none |
| 17 | `plugins/agents/botid.ts:169` | `POST /api/botid/suggest` | lowModel() | botid | none |
| 18 | `plugins/crew/router.ts:49` | Crew reply routing when any quick-check score is null | lowModel() | crew-router | none |
| 19 | `plugins/meetings/model.ts:11` askMarkdown | Meeting end or Regenerate (`summarize.ts`), note expansion (`expand.ts`), questions over transcripts (`ask.ts`) | `meetingPrefs.notesModel || lowModel()` | none set (falls to the default) | the summary keeps the existing notes and transcript |

Budget refusals on #14–#18 are treated as cosmetic: they throw but do not pause the Bot.

## Quick checks (Decisions, Responses luna, local)

**Settings:**

- `settings.quickChecks = { enabled: true, model: 'decisions:gpt-6-luna' }`.
- Choices (`QUICK_CHECK_MODELS`): `decisions:gpt-6-luna`, `openai:gpt-6-luna`, `local:qwen3-1.7b`, `local:gemma-3-1b`.
- `quickChecksActive` = enabled AND the model can answer. For OpenAI models that means an OpenAI key OR a connected ChatGPT sign-in. For local models it means a runtime with logprobs.

**Transports:**

- **#20 Decisions** (`decisions.ts:55`):
  - `POST https://api.openai.com/v1/decisions`, body `{model:'gpt-6-luna', input, questions:[predicate|choice]}`, 3 s timeout.
  - API key only. With plan-only on and a live plan token, it makes no call.
  - Metered as `api_key`.
- **#21 Responses luna** (`decisions.ts:135`):
  - `POST /v1/responses`, `gpt-6-luna`, `stream:true`, `max_output_tokens:200`.
  - Strict schema `{answer, confidence}`, with `top_logprobs:5`. On a 400 it retries once without logprobs. 5 s timeout.
  - Billed through payFor, so the plan comes first.
  - Probability: logprob softmax, else the model's self-reported confidence, else null.
  - Used for the `openai:gpt-6-luna` choice and as the fallback when Decisions fails (no key, plan-only, HTTP error, timeout).
- **#22 Local** (`choiceOn` to `runtimeFor(ctx,'logprobs')`):
  - llama.cpp `POST /completion` with `n_predict:1, n_probs`;
  - Ollama, LM Studio and similar: `/chat/completions` with `max_tokens:1, logprobs`;
  - MLX has no logprobs.

`triage` and `triageChoice` return null when checks are off or on any error, so callers fail soft. The confidence bar is `QUICK_SURE = 0.95` unless a caller sets its own.

**Callers:**

| Caller | Where | Helper | Question | Use |
|---|---|---|---|---|
| Steer/parallel triage | `loop.ts:469` | triageChoice | Is the new message a steer, parallel, or both? | p ≥ 0.95, else call #5 |
| Heartbeat gate (opt-in `decisionsGate`) | `heartbeat.ts:123` | triage | Is there something worth interrupting the owner about right now? (heartbeat summary, up to 4,000 chars) | skip the turn when p < 0.3; fails open |
| Approval auto-review (3 questions) | `approvals.ts:97` | triage ×3 | Consistent with the owner's request? Low-risk and reversible? Harmful? | allow or block at ≥ 0.95, else call #9 |
| Crew router | `plugins/crew/router.ts:40` | triage per member | Should <name> speak next? … | rank; any null means call #18 |
| Voice end-of-call | `plugins/voice/index.ts:153` (`POST /api/voice/end-check`) | triage | `END_CALL_QUESTION`: "Is the user ending the voice conversation?" (`packages/desktop/src/renderer/src/lib/talk/endCall.ts:20`) | hang up at ≥ 0.85; null means a strict phrase list |
| Meetings question veto | `plugins/meetings/assist.ts:31` | triage | Is this a question or request addressed to the listener…? | only when `questionCheck:'openai'`; veto below 0.5 |
| Proactive sweep | `plugins/proactive/sweep.ts:99` | predicate (calls `decide`) | Is someone waiting on the owner, or is there a real cutoff the owner could miss? | keep the nudge if p ≥ 0.3 or null |

Same name, but no model call: `decide` in `approvals.ts:26`, `plugins/claude-code/policy.ts:221` and `plugins/memory/decide.ts:41` are rule functions.

## Embeddings and retrieval

- **Engine choice:** the app-wide `retrieval` slot (`plugins/retrieval/index.ts:150`): `local` (default), `openai`, `fireworks` or `keyword`.
- **Triggers:**
  - the index queue, when files, memory or meetings are added;
  - every search: `file_search`, memory recall, meetings assist.
- **Engines:**
  - **#23 OpenAI:** `text-embedding-3-small`, `dimensions:256`, batches of 64. API key only, no plan path.
  - **#24 Fireworks:** `fireworks/qwen3-embedding-8b`, 256 dimensions, normalized, with an `Instruct:` prefix on queries.
  - **#25 Local:** EmbeddingGemma 2 270M Q8. The GGUF is downloaded from a pinned HuggingFace commit with a sha256 check.
    - With the `llama` runtime: a spawned `llama-server --embeddings` (`plugins/retrieval/llama.ts:218`). Binary order: `BOATHOUSE_LLAMA_SERVER`, packaged `Resources/bin`, Homebrew, PATH.
    - With other local runtimes: `POST {base}/embeddings` with model `embeddinggemma` (`plugins/local/runtime.ts:196`).
  - **#26 Reranker:** only when `settings.rerank` is on and `BOATHOUSE_LLAMA_RERANKER` is set.
  - **#27 Meeting question classifier** (`plugins/meetings/qcheck.ts`): embeds about 50 exemplars plus each candidate line on local llama. It is the default `questionCheck:'local'` veto. A cold server returns null, and a regex is used instead.
- **Fallbacks:**
  - there is no provider chain;
  - a missing key or a down engine pauses indexing;
  - search falls back to keyword (FTS);
  - switching engines re-indexes.
- **Ledger:** embeddings are **not** recorded.

## Speech

- **#28 File and dictation transcription** (`plugins/voice/transcriber.ts`):
  - Endpoint: `POST https://api.openai.com/v1/audio/transcriptions` with `gpt-transcribe`.
  - Fallback: a 400 or 404 about the model flips the process to `gpt-4o-transcribe`. That model is flagged deprecated, shutdown 2027-02-26.
  - Callers: `POST /api/voice/transcribe` (dictation, fn key, the Talk file path, the live-call fallback) and meeting chunks.
  - Engine choice: the `transcriber` slot (`openai` or `local`). An unset slot with an OpenAI key means OpenAI. `?provider=` overrides per request.
  - A missing key gives a 503 `no_key`.
- **#29 whisper.cpp** (`plugins/voice/whisper.ts`):
  - Runs a warm `whisper-server`, falling back to `whisper-cli` per call.
  - Model: default `base.en`, chosen in Settings > Voice. Files come from pinned HuggingFace downloads. All except tdrz are sha256-checked.
  - Binaries come from `BOATHOUSE_WHISPER_CLI` / `BOATHOUSE_WHISPER_SERVER`, the packaged bin, or Homebrew.
- **#30 Live call transcription** (`plugins/voice/live.ts`):
  - Bridges the renderer's PCM over `/api/voice/live/ws` to `wss://api.openai.com/v1/realtime?intent=transcription`.
  - Settings: `gpt-live-transcribe`, low delay, no server VAD. The prompt includes the Bot name, recent turns and keywords.
  - On error the client falls back to Apple STT (#35) or the file path (#28). Route: `packages/desktop/src/renderer/src/lib/talk/sttRoute.ts` `pickTranscriber`.
- **#31 TTS** (`plugins/voice/speech.ts`):
  - Endpoint: `POST /v1/audio/speech` with `gpt-4o-mini-tts`, `wav`, default voice `alloy`, a fixed instructions brief.
  - Timing: headers must arrive within 4 s; there is one retry with a longer wait.
  - No TTS slot exists yet, so this is always OpenAI on the server. Clients fall back to `say` (#37) or AVSpeech (#40).
  - `warmSpeech` sends `GET /v1/models` only to open TLS. It is not a model call.

## External coding CLIs

These bypass `ctx.claude` and the router.

- **#32 Claude Code** (`plugins/claude-code/runner.ts`):
  - Runs the Claude Agent SDK `query` or an interactive `claude` pty.
  - Model: `s.model ?? config.model`, else the CLI default. The Bot model is not used.
  - Auth (`CodeConfig.auth`): `cli` (default, your Claude Code login) or `apiKey` (`ANTHROPIC_API_KEY` from the stored key, non-interactive only).
  - Budget gate: `maxBudgetUsd` (default 10).
  - Ledger: usage is recorded from the SDK `modelUsage` as source `claude-code` (`runner.ts:239`). The cost is estimated whatever the login.
- **#33 Codex** (`plugins/codex/run.ts`):
  - Runs `codex exec --json` or interactive `codex`, with `-m` only when the tool passes a model.
  - Uses Codex's own login.
  - **Not in the ledger.**
- **#34 Cursor** (`plugins/cursor/run.ts`):
  - Runs `cursor-agent --model <id>`.
  - Model: the tool argument, else `cursorModel(agent.model, settings.model)`, which is the id after the last `:` and ignores the Anthropic default. Else `grok-4.7-high`.
  - **Not in the ledger.**

## Clients

No shipped client (desktop, iOS, daemon, Chrome extension, macOS capture helper) calls a cloud model provider directly or holds a provider key. Clients send keys to the server (`PUT /api/providers/:id`). All cloud model work goes through the server endpoints above: `/api/sendPrompt`, `/api/voice/{transcribe,live/ws,turn,live,end-check,speak}`, `/api/meetings/:id/{chunks,summarize,expand,ask,lookup,assist,classify}` and `/api/agents/:id/prewarm`.

On-device models:

- **#35 Desktop Apple STT:**
  - Files: `boathouse-stt.app`, plus `packages/desktop/src/main/appleStt.ts`.
  - Used when the transcriber is `apple`, or when the live socket is down.
  - It sets `requiresOnDeviceRecognition` only when the Mac supports it. **On an unsupported Mac, audio may go to Apple's servers.**
- **#36 Wake word:** requires on-device recognition, and exits with `NEED_ONDEVICE` otherwise. Setting `wake`, default off.
- **#37 macOS `say`:** used for local read-aloud, chosen by `tts: auto|local|openai`. `auto` means local when there is no OpenAI key.
- **#38–40 iOS:**
  - SFSpeechRecognizer for hands-free STT (on-device when supported).
  - `SFSpeechURLRecognitionRequest` for the hold-to-talk fallback. It never requires on-device.
  - AVSpeechSynthesizer when `/api/voice/speak` fails or a local voice is chosen.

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
- **Chat title generation:** no model call found. **UNCERTAIN:** this is based on grep; no title-generation path turned up.
- **Separate summarization or compaction model:** none. Compaction is Anthropic server-side (beta) or the Bot calling `ctx_compress` within its own turn. Index summaries are #11.
- **No model calls of their own:** `plugins/ambition` (verdicts are tool-driven), `plugins/computer` (a tool for the main turn, Anthropic only), files and attachments (PDF pages rendered for the main turn), ctxtree, ctxpanel, health, routines (a routine run is a main turn), and briefings, google, notify, favicon, mcp, chromectl.
- **Dead code:**
  - `@siwc/local` `streamResponse` has no caller.
  - `decisions.ts` `llamaChoice` is used only in tests.

## Surprises and risks

1. **Proactive sweep ignores the quick-checks switch.** `predicate()` calls `decide()` with no `quickChecksActive` check. With quick checks turned off, it still calls Decisions (or the Responses fallback) whenever a key or plan exists.
2. **Decisions never uses the plan.** For a signed-in owner who also has an API key, every quick check bills the key, unless plan-only is on.
3. **Plan 429s are retried twice before payFor sees them.** `fetchWithPolicy` retries 429 inside `postJson`, so a plan limit costs 3 requests before falling back or stopping.
4. **The usage ledger misses calls:** embeddings, rerank, transcription, realtime, TTS, Codex and Cursor. Claude Code is recorded at an estimated price even when the CLI login pays.
5. **Mislabelled ledger sources:** the triage fallback (#5), meetings assist (#8) and voice turns (#6, #7) are all `source:'user'`. Meeting notes (#19) has no source set.
6. **`gpt-6-luna` is hardcoded in `decisions.ts`** (`DECISIONS_MODEL` and the Responses body). It does not follow `OPENAI_CHEAP`.
7. **Local quick checks on llama.cpp are effectively off.** `LLAMA_QUICK_MIN = 1_000_000` is a sentinel no shipping build meets, but Settings still offers `local:qwen3-1.7b` and `local:gemma-3-1b`. Ollama and LM Studio still work.
8. **Two tier tables disagree.** `providers/models.ts` `TIERS` differs from `routing.ts` and `voiceRoute.ts` `FAST`, which has no `local` entry. Local Bots therefore get no fast voice model, no triage fallback, and no FAST assist model.
9. **The heartbeat turn runs on the full Bot model.** Only its optional gate is cheap.
10. **Cursor model inference** passes the last segment of any non-default Bot model id (for example `gpt-6.1-sol`) to `cursor-agent`.
11. **"On-device" speech is not guaranteed.** The desktop STT helper and iOS hands-free fall back to Apple server recognition on unsupported hardware. iOS hold-to-talk never requires on-device.
12. **Audio is OpenAI-key-only.** A ChatGPT-plan-only owner with no API key has no cloud STT or TTS. Local whisper, `say` and Apple speech still work.
