# LLM and model calls

An inventory of every model call Boathouse can make. It covers generation, quick checks, embeddings, speech, external coding CLIs, on-device models and dev scripts. It was built by reading the code on `build` at `18f183e7` plus the `fix/nokey-local-fallbacks-doc` branch (2026-10-27). Paths are relative to `packages/server/src/` unless they start with `packages/`, `ios/` or `scripts/`. Line numbers are approximate anchors. Anything not confirmed in code is marked **UNCERTAIN**.

Terms used below:

- **Bot model**: `settings.modelFor(agent)`. That is `agent.model`, else the global model. The default is `anthropic:claude-sonnet-5-5`.
- **lowModel**: `settings.lowModel(agent?)` in `settings.ts:255`. It is the owner's `reviewerModel` if it was changed from `anthropic:claude-haiku-5-5`. Otherwise it is the low tier of the Bot's provider (haiku-5-5, gpt-6-luna, or Fireworks glm-5p3-flash; medium is glm-5p3). A local Bot stays on its own model. **Local fallback:** when that provider has no key (for OpenAI: no key and no ChatGPT sign-in) and a local runtime is running (`localChatReady`: any local runtime running, not necessarily with a chat model loaded), it returns `local:default` instead (`SettingsStore.lowFallback`, set by the `local` plugin's `start` hook in `plugins/local/index.ts`). The Bot's own model is never changed.
- **FAST**: `voiceRoute.ts:5`. Anthropic `claude-haiku-5-5`, OpenAI `gpt-6-luna`, Fireworks `models/glm-5p3-flash`. Local has no entry.
- **payFor**: `plugins/chatgpt/pay.ts`. It decides whether an OpenAI Responses call is billed to the ChatGPT plan or to the API key (see [Billing](#billing-chatgpt-plan-vs-api-key)).
- **ledger**: a row in `usage_calls`, recorded by `withGuards` (`claude.ts:279`) or by a direct `ctx.usage.record`. See [Usage ledger](#usage-ledger).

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
| 9 | Approval auto-review | `approvals.ts:79` `autoReview` | lowModel's | lowModel | review (JSON schema) | per provider | no |
| 10 | Claude Code tool-call judge | `plugins/claude-code/policy.ts:234` `llmJudge` | lowModel's | lowModel | review | per provider | no |
| 11 | Library/context index summaries | `plugins/core/ctxindex.ts:80` | lowModel's | lowModel | review | per provider | no |
| 12 | Memory capture at turn end | `plugins/memory/facts.ts:57` `captureTurn` | lowModel's | lowModel | review | per provider | no |
| 13 | Memory ADD/UPDATE/SUPERSEDE decision | `plugins/memory/decide.ts:124` `decideMemory` | lowModel's | lowModel | review | per provider | no |
| 14 | Live activity line | `plugins/activity/index.ts:27` | Anthropic/OpenAI | `activity.model`, else haiku / gpt-6-luna | review | per provider | no |
| 15 | Bot role refinement | `plugins/agents/botid.ts:70` `refine` | lowModel's | lowModel | review | per provider | no |
| 16 | Bot avatar spec (living avatars) | `plugins/agents/botid.ts:91` | lowModel's | lowModel | review | per provider | no |
| 17 | New-bot suggestion | `plugins/agents/botid.ts:169` | lowModel's | lowModel | review | per provider | no |
| 18 | Crew router fallback | `plugins/crew/router.ts:49` | lowModel's | lowModel | review | per provider | no |
| 19 | Meeting notes, summary, expand, ask | `plugins/meetings/model.ts:11` `askMarkdown` | notesModel's | `notesModel`, else lowModel | review | per provider | no |
| 20 | Quick check: OpenAI Decisions | `decisions.ts:59` `decisionsCall` | OpenAI | `quickOpenAiModel` (reviewerModel if OpenAI, else `gpt-6-luna`) | `POST /v1/decisions` | **API key only** | no |
| 21 | Quick check: Responses (fallback, or chosen model) | `decisions.ts:141` `responsesAnswer` | OpenAI | `quickOpenAiModel` | `POST /v1/responses` | payFor (plan path never retries 429) | yes (collected) |
| 22 | Quick check: local logprobs (chosen, or the no-key stand-in) | `decisions.ts:197` `choiceOn` to `plugins/local/index.ts` `quickRuntime` | local runtime | `local:qwen3-1.7b` / `local:gemma-3-1b` | llama.cpp `/completion` or `/chat/completions` logprobs | free | no |
| 23 | Embeddings: OpenAI | `plugins/retrieval/openai.ts:18` | OpenAI | `text-embedding-3-small` @256 | `POST /v1/embeddings` | API key only | no |
| 24 | Embeddings: Fireworks | `plugins/retrieval/fireworks.ts:19` | Fireworks | `fireworks/qwen3-embedding-8b` @256 | `POST /inference/v1/embeddings` | Fireworks key | no |
| 25 | Embeddings: local (default, and the stand-in when the OpenAI or Fireworks key is missing) | `plugins/retrieval/llama.ts:218`, `plugins/local/runtime.ts:188` | llama-server / local runtime | EmbeddingGemma 2 270M Q8 | `/v1/embeddings` | free | no |
| 26 | Reranker (opt-in) | `plugins/retrieval/llama.ts:234` | llama-server | `$BOATHOUSE_LLAMA_RERANKER` | `/v1/rerank` | free | no |
| 27 | Meeting question classifier | `plugins/meetings/qcheck.ts:36` `classify` | llama-server | EmbeddingGemma 2 | `/v1/embeddings` | free | no |
| 28 | File/dictation transcription: OpenAI | `plugins/voice/transcriber.ts`, wrapped by `transcriberFor` in `plugins/voice/index.ts:23` | OpenAI | `gpt-transcribe`, fallback `gpt-4o-transcribe` | `POST /v1/audio/transcriptions` | API key only (local whisper stands in, see [Speech](#speech)) | no |
| 29 | Transcription: local whisper.cpp (chosen, or the stand-in for #28) | `plugins/voice/whisper.ts` | local | `base.en` | whisper-server / whisper-cli | free | no |
| 30 | Live call transcription | `plugins/voice/live.ts:70` | OpenAI | `gpt-live-transcribe` | Realtime WS `?intent=transcription` | API key only (HTTP 503 at upgrade without one) | yes |
| 31 | Text to speech | `plugins/voice/speech.ts:22` | OpenAI | `gpt-4o-mini-tts` | `POST /v1/audio/speech` (wav) | API key only (HTTP 503 `no_key` without one) | yes (body) |
| 32 | Claude Code sessions | `plugins/claude-code/runner.ts` | Anthropic (CLI/Agent SDK) | `s.model ?? config.model`, else CLI default | Claude Agent SDK / `claude` pty | CLI login (default) or Anthropic key | yes |
| 33 | Codex sessions | `plugins/codex/run.ts:290` | OpenAI (CLI) | tool `model` arg, else CLI default | `codex exec --json` / pty | Codex's own login (ledger row `subscription`, $0) | yes |
| 34 | Cursor sessions | `plugins/cursor/run.ts:260` | Cursor (CLI) | tool arg, else `cursorModel(...)`, else `grok-4.7-high` | `cursor-agent` | Cursor's own (ledger row `subscription`, $0) | yes |
| 35 | Desktop Apple STT | `packages/desktop/native/stt/main.swift` | Apple on-device | SFSpeechRecognizer en-US | Speech framework | free | yes |
| 36 | "Hey Boathouse" wake word | `packages/desktop/native/wake/main.swift` | Apple on-device | SFSpeechRecognizer (on-device required) | Speech framework | free | yes |
| 37 | Desktop local read-aloud (also the stand-in when cloud TTS fails) | `packages/desktop/src/main/voice.ts:174` `createSpeaker` | macOS `say` | Samantha/Ava/Zoe | `/usr/bin/say` | free | chunked |
| 38 | iOS hands-free STT | `ios/Boathouse/App/HandsFree.swift:354` | Apple | SFSpeechRecognizer | Speech framework | free | yes |
| 39 | iOS hold-to-talk fallback | `ios/Boathouse/App/VoiceSession.swift:111` `deviceTranscript` | Apple | SFSpeechURLRecognitionRequest | Speech framework | free | no |
| 40 | iOS read-aloud | `ios/Boathouse/App/VoiceSession.swift:96`, `HandsFree.swift:268` | Apple | AVSpeechSynthesizer | AVFoundation | free | yes |
| 41 | Main Bot router (pre-turn pick) | `plugins/crew/route.ts:38` `pickBot` | lowModel's | lowModel | review (JSON schema) | per provider | no |

Quick-check **callers** (they all reach #20–#22 through `triage`, `triageChoice` or `predicate`, which is now `triage`) are listed in [Quick checks](#quick-checks-decisions-responses-local). Dev-only scripts are listed in [Dev scripts and evals](#dev-scripts-and-evals).

Count: 35 product call sites on the server and clients (#1–#34 and #41), 6 on-device model uses (#35–#40), 8 quick-check callers that issue their own questions, and 4 dev scripts or evals that can spend real keys.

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
- records the ledger row. Billing comes from `req.paid`, else `local` for local models, else `api_key`. Plan-billed calls cost $0. `ClaudeClient` requests carry a `source` (`Initiator | 'prewarm' | 'triage' | 'voice' | 'meetings'`, `claude.ts:25`).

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

OpenAI-specific: `postJson` (`providers/wire.ts:125`) goes through `fetchWithPolicy` (`util.ts`). That gives a 30 s timeout and 2 retries on 429/500/502/503/504 or a network error. **On the ChatGPT plan path** (`viaPlan`) the caller passes `PLAN_POLICY` (`util.ts:52`), which drops 429 from the retry set, so a plan limit reaches payFor at once. This applies to the OpenAI client's `stream` and `review` and to `responsesAnswer`. Fireworks, local and the embedding engines use the default policy.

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
| fireworks | glm-5p3 | models/glm-5p3-flash |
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
5. **429, a usage-limit message, or a dead token.** The 429 arrives at once (`PLAN_POLICY`: no HTTP retry on the plan path). The API key is used only if `planFallback` is on, `planOnly` is off, and a key exists. Otherwise it throws `PlanStop` with a readable notice. Both settings default to off.

Everything else is API key (or local, free) only. That covers Decisions (#20), embeddings (#23, #24), transcription (#28, #30), TTS (#31), Anthropic and Fireworks. A ChatGPT plan alone never pays for audio or embeddings. The ChatGPT sign-in package is `packages/siwc` (OAuth issuer `auth.openai.com`). The server uses only its `accessToken`, `listModels`, `signIn` and `getSession`.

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
- **Ledger:** `source:'triage'` (was `user`).

### 6–7. Voice turns

- **Where:** `plugins/voice/thread.ts` `runVoiceTurn`:
  - `converse` (line 298) runs up to 3 rounds, with the handoff, end, lookup and settings tools;
  - `answerLookup` (line 275).
- **Model:** `routeVoiceModel` (`voiceRoute.ts:10`), mode `auto|same|fast` (default `auto`). It picks FAST for short, tool-free asks when the account lists that model. Otherwise it uses the Bot model.
- **Effort:** `VOICE_EFFORT = 'low'`. Streamed.
- **Ledger:** `source:'voice'` (was `user`).

### 8. Meetings live assist

- **Where:** `plugins/meetings/assist.ts:63`.
- **Trigger:** from the overlay, as a detected or typed question, `say`, or `screen` (which includes a screenshot).
- **Model:** `meetingPrefs.assistModel || FAST[Bot provider] || lowModel()` (`plugins/meetings/prefs.ts:31`).
- **Request:** `tools:[]`, effort low, thinking omitted, streamed.
- **Retrieval:** runs a retrieval search first, which costs an embedding call.
- **Abort:** a newer call for the same meeting aborts the old one.
- **Ledger:** `source:'meetings'` (was `user`).

### 9–19. Background `review` calls

These are non-streaming JSON-schema calls. They go through `ctx.claude.review`, so routing, billing and the ledger apply.

| # | Call | Trigger | Model | Source | Fallback |
|---|---|---|---|---|---|
| 9 | `approvals.ts:79` autoReview | A tool needs approval and the three quick checks did not decide | lowModel(agent) | reviewer | failure means "ask the owner" |
| 10 | `plugins/claude-code/policy.ts:234` llmJudge | A Claude Code gray-area tool call with `permissions.agentDecides`, 8 s race | lowModel() | cc-approval | anything but "allow" goes to the owner |
| 11 | `plugins/core/ctxindex.ts:80` | Background indexing of Library and context items, hourly cap, 4 in flight | lowModel(agent) | reviewer | 10 min backoff; never for untrusted items |
| 12 | `plugins/memory/facts.ts:57` captureTurn | `turnEnd` after a clean owner turn | lowModel(agent) | memory-capture | errors logged and ignored |
| 13 | `plugins/memory/decide.ts:124` decideMemory | A new memory note has near neighbours | lowModel(agent) | memory | failure or no neighbours means ADD |
| 14 | `plugins/activity/index.ts:27` | A Bot is working and someone is viewing; `activity.enabled`; the plugin is default-off | `activity.model`, else haiku (Anthropic) or gpt-6-luna (OpenAI); other providers make no call | activity | deterministic labels |
| 15 | `plugins/agents/botid.ts:70` refine | Auto-role Bot, once per fingerprint | lowModel(a) | botid | 10 min backoff |
| 16 | `plugins/agents/botid.ts:91` | `POST /api/botid/avatar/:id` (Regenerate). Returns `{glyph, hat, eyewear, accessory, colors}`; no image model | lowModel(a) | botid | none |
| 17 | `plugins/agents/botid.ts:169` | `POST /api/botid/suggest` | lowModel() | botid | none |
| 18 | `plugins/crew/router.ts:49` | Crew reply routing when any quick-check score is null | lowModel() | crew-router | none |
| 19 | `plugins/meetings/model.ts:11` askMarkdown | Meeting end or Regenerate (`summarize.ts`), note expansion (`expand.ts`), questions over transcripts (`ask.ts`) | `meetingPrefs.notesModel || lowModel()` | meetings | the summary keeps the existing notes and transcript |
| 41 | `plugins/crew/route.ts:38` pickBot | An owner message to the main Bot, concierge Suggest or Auto, at least one other Bot, no @Bot in the text | lowModel() | main-router | the main Bot answers itself |

With no key for the background provider, lowModel returns `local:default` when a local server is running (see [Terms](#llm-and-model-calls)); otherwise each call fails as in the table. #14 is the exception: it picks its own model and never uses lowModel. Budget refusals on #14–#18 are treated as cosmetic: they throw but do not pause the Bot.

### 41. Main Bot router

- **Where:** `plugins/crew/route.ts` `routeNote`, wired as the crew plugin's `notes` hook, so it runs before the main Bot's model sees an owner-typed message in its own chat. Agent, routine, task and heartbeat turns, side turns, voice and messages with attachments never route; children never run it.
- **Switch:** `crew.concierge`. Off: no automatic route. Suggest: the route goes through `confirmRoute` (an approval card). Auto: routes without asking. An `@Bot` in the text (non-main, not archived; `mentions.ts` matching) routes with no model call, even when Off, and skips the Suggest card.
- **Call:** one `review` on lowModel, `{id, confidence}` over the candidates (name, role, capabilities, 200 chars of instructions) with `id: "none"` as the normal answer. The owner's text is quoted as untrusted data; only listed ids count. Confidence under 0.75, an error or an unknown id means the main Bot answers.
- **Forward:** `runOwnerTool` runs `message_bot` with `trusted.delegate = { messageId }` (the owner's message id, passed to `notes` as `m.messageId`; the model cannot set `trusted`). The request lands in the specialist's own current chat as a persisted `user_message` with `from.delegated`, shown as "Delegated by Boathouse" with a "View original" link, and the Bot runs a normal visible turn there (not a child or side session). The Bot gets the unread dot and moves up the sidebar. The "Asked X" card, the Exchange (`toEntryId` = that message), the `bot_message` audit row, `refusal()` and the specialist's own approvals are the message_bot ones. The answer reaches the main Bot as a `<routed>` note to relay as "Asked X: ..."; the card has "Open in X".
- **Waiting:** `message_bot` polls the Exchange every 250 ms until `completeExchange` marks it replied/passed (turnDone runs only after a successful turn, so a failed turn is covered by the timeout). 120 s timeout (`ROUTE_TIMEOUT_MS`): the main Bot gets a note that X is still working in its chat and answers itself; X's turn is not aborted. An owner stop ends the wait the same way, with no fallback.
- **Audit:** `main_route` (`self`, `route`, `override`, `skipped`; no message text) and `main_route_result` (`replied`, `failed`, `timeout`, `declined`).
- **Ledger:** `source:'main-router'`.

## Quick checks (Decisions, Responses, local)

**Settings:**

- `settings.quickChecks = { enabled: true, model: 'decisions:gpt-6-luna' }`.
- Choices (`QUICK_CHECK_MODELS`): `decisions:gpt-6-luna`, `openai:gpt-6-luna`, `local:qwen3-1.7b`, `local:gemma-3-1b`.
- The OpenAI model id sent is `quickOpenAiModel(ctx)` (`decisions.ts:24`): the owner's `reviewerModel` if it is an OpenAI one, else `OPENAI_CHEAP` (`gpt-6-luna`). `DECISIONS_MODEL` is now derived from `OPENAI_CHEAP` (the default id).
- `quickChecksActive` = enabled AND `quickCheckEngine(ctx)` is not null.

**Engine selection** (`quickCheckEngine`, `decisions.ts:35`). It returns who answers for the chosen model:

| Chosen model | Condition | Engine |
|---|---|---|
| `decisions:gpt-6-luna` | OpenAI key | `decisions` |
| `decisions:gpt-6-luna` | ChatGPT plan connected, no key | `decisions` (falls to `responses` on the plan: Decisions needs a key, so it errors) |
| `openai:gpt-6-luna` (or the legacy `openai:gpt-5-nano`) | OpenAI key, or ChatGPT plan connected | `responses` |
| a `local:*` quick model | a runtime with logprobs (`quickRuntime`) | `local` |
| an OpenAI choice with no key and no plan | llama.cpp build at or above `LLAMA_QUICK_MIN` (now 4000, `plugins/local/runtime.ts:6`) AND the `local:qwen3-1.7b` GGUF already in the llama.cpp cache (`quickModelCached`) | `local`, model `QUICK_LOCAL_FALLBACK` = `local:qwen3-1.7b` |
| anything else | | `null`: no quick check runs |

- The no-key stand-in is cache-only (`quickRuntime(..., cachedOnly)`): it never downloads the GGUF behind the owner's back, and it ignores non-llama runtimes. A chosen `local:*` model uses llama.cpp when it qualifies, else the first other runtime with logprobs.
- `quickModelAvailable` is `quickCheckEngine !== null`. `GET /api/local-runtimes` now includes `quickEngine` (this value).
- **Cold server:** llama.cpp starts the quick GGUF with `-hf <repo>:<quant>` (`LlamaServer.start` in `plugins/retrieval/llama.ts` still passes `-c 2048 -ub 2048 -b 2048` by default, so the quick server gets `-c 2048` too). While the server is not `ready`, `logprobs` starts it in the background and throws "warming up". So the check returns null instead of stalling the latency path. `completionRows` reads both `probs` (old builds) and `top_logprobs` (current).
- A local check honours the caller's `timeoutMs` (new in `choiceOn`).

**Transports:**

- **#20 Decisions** (`decisions.ts:59`):
  - `POST https://api.openai.com/v1/decisions`, body `{model, input, questions:[predicate|choice]}`, 3 s timeout.
  - API key only. With plan-only on and a live plan token, it makes no call.
  - Metered as `api_key`.
- **#21 Responses** (`decisions.ts:141`):
  - `POST /v1/responses`, `stream:true`, `max_output_tokens:200`, model `quickOpenAiModel`.
  - Strict schema `{answer, confidence}`, with `top_logprobs:5`. On a 400 it retries once without logprobs. 5 s timeout.
  - Billed through payFor, so the plan comes first. On the plan path it uses `PLAN_POLICY` (no 429 retry), so a plan limit reaches payFor at once.
  - Probability: logprob softmax, else the model's self-reported confidence, else null.
  - Used for the `openai:gpt-6-luna` choice and as the fallback when Decisions fails (no key, plan-only, HTTP error, timeout).
- **#22 Local** (`choiceOn` to `quickRuntime`):
  - llama.cpp `POST /completion` with `n_predict:1, n_probs`;
  - Ollama, LM Studio and similar: `/chat/completions` with `max_tokens:1, logprobs`;
  - MLX has no logprobs.

**Gating (changed).** `triage` and `triageChoice` return null when checks are off, nobody can answer, or on any error, so callers fail soft. `decide` is now gated too: with checks off it makes no call and returns all null. With an engine other than `decisions` it asks each question through `choiceOn` (so a Responses or local choice skips the Decisions endpoint). `predicate` is now just `triage`, so the proactive sweep obeys the switch and never throws. The confidence bar is `QUICK_SURE = 0.95` unless a caller sets its own.

**Callers:**

| Caller | Where | Helper | Question | Use |
|---|---|---|---|---|
| Steer/parallel triage | `loop.ts:469` | triageChoice | Is the new message a steer, parallel, or both? | p ≥ 0.95, else call #5 |
| Heartbeat gate (opt-in `decisionsGate`) | `heartbeat.ts:121` | triage | Is there something worth interrupting the owner about right now? (heartbeat summary, up to 4,000 chars) | skip the turn when p < 0.3; fails open |
| Approval auto-review (3 questions) | `approvals.ts:97` | triage ×3 | Consistent with the owner's request? Low-risk and reversible? Harmful? | allow or block at ≥ 0.95, else call #9 |
| Crew router | `plugins/crew/router.ts:40` | triage per member | Should <name> speak next? … | rank; any null means call #18 |
| Voice end-of-call | `plugins/voice/index.ts:169` (`POST /api/voice/end-check`) | triage | `END_CALL_QUESTION`: "Is the user ending the voice conversation?" (`packages/desktop/src/renderer/src/lib/talk/endCall.ts:20`) | hang up at ≥ 0.85; null means a strict phrase list |
| Meetings question veto | `plugins/meetings/assist.ts:31` | triage | Is this a question or request addressed to the listener…? | only when `questionCheck:'openai'`; veto below 0.5 |
| Proactive sweep | `plugins/proactive/sweep.ts:99` | predicate (= triage) | Is someone waiting on the owner, or is there a real cutoff the owner could miss? | keep the nudge if p ≥ 0.3 or null |

Ledger source for quick checks is the caller's `source` option, default `triage` (approvals, meetings veto), else `heartbeat`, `crew-router`, `voice-end`.

Same name, but no model call: `decide` in `approvals.ts:26`, `plugins/claude-code/policy.ts:221` and `plugins/memory/decide.ts:41` are rule functions (not the `decide` in `decisions.ts`).

## Embeddings and retrieval

- **Engine choice:** the app-wide `retrieval` slot (`plugins/retrieval/index.ts:150`): `local` (default), `openai`, `fireworks` or `keyword`. With no choice made, the slot default is `openai` when an OpenAI key exists, else `local` (`SLOT_DYNAMIC`).
- **Effective engine (new):** `choice(ctx)` is what the owner chose. `resolve` maps `openai` or `fireworks` with a missing key to `local`. `chosen(ctx)` is that effective engine, and every store, queue and search uses it. So a missing key no longer pauses indexing: EmbeddingGemma stands in. Adding the key later flips back, and that is one re-index, because the vectors differ. A re-index runs only when the effective engine changes (`s.last !== id` in `store()`).
- **Triggers:**
  - the index queue, when files, memory or meetings are added;
  - every search: `file_search`, memory recall, meetings assist.
- **Engines:**
  - **#23 OpenAI:** `text-embedding-3-small`, `dimensions:256`, batches of 64. API key only, no plan path.
  - **#24 Fireworks:** `fireworks/qwen3-embedding-8b`, 256 dimensions, normalized, with an `Instruct:` prefix on queries.
  - **#25 Local:** EmbeddingGemma 2 270M Q8. The GGUF is downloaded from a pinned HuggingFace commit with a sha256 check.
    - With the `llama` runtime: a spawned `llama-server --embeddings` (`plugins/retrieval/llama.ts:218`). Binary order: `BOATHOUSE_LLAMA_SERVER`, packaged `Resources/bin`, Homebrew, PATH.
    - With other local runtimes: `POST {base}/embeddings` with model `embeddinggemma` (`plugins/local/runtime.ts:188`).
  - **#26 Reranker:** only when `settings.rerank` is on and `BOATHOUSE_LLAMA_RERANKER` is set.
  - **#27 Meeting question classifier** (`plugins/meetings/qcheck.ts`): embeds about 50 exemplars plus each candidate line on local llama. It is the default `questionCheck:'local'` veto. A cold server returns null, and a regex is used instead.
- **Status:** `GET /api/retrieval/status` now returns `provider` (the choice), `effective` and `fallback` (`effective !== provider`). The `retrieval` slot provision status shows the stand-in's state when the key is missing.
- **Fallbacks:**
  - a missing OpenAI or Fireworks key switches to local EmbeddingGemma (above);
  - there is no provider chain for a key that is present: if its provider is down or rate-limited, the embed call is retried by `fetchWithPolicy` (2 retries on 429/5xx), then the batch is retried chunk by chunk, then the docs back off 1, 5 and 30 minutes and park as `failed` after 3 fails;
  - search falls back to keyword (FTS) when the embedder is down or not ready;
  - switching engines re-indexes.
- **Ledger (new):** `counted()` wraps every embedder and records one row per embed call, source `embeddings`, with tokens estimated as characters / 4. Models: `openai:text-embedding-3-small` ($0.02 per 1M in `AUX`, `providers/models.ts:61`), `fireworks:qwen3-embedding` (no price, shows tokens only), `local:embeddinggemma` (billing `local`, $0). The reranker records source `rerank`, model `local:reranker`, billing `local`. The ledger never fails indexing.

## Speech

- **#28 File and dictation transcription** (`plugins/voice/transcriber.ts`):
  - Endpoint: `POST https://api.openai.com/v1/audio/transcriptions` with `gpt-transcribe`.
  - Fallback: a 400 or 404 about the model flips the process to `gpt-4o-transcribe`. That model is flagged deprecated, shutdown 2027-02-26.
  - Callers: `POST /api/voice/transcribe` (dictation, fn key, the Talk file path, the live-call fallback) and meeting chunks (through `getTranscriber`, `plugins/meetings/slots.ts`, whose id is now `local` when there is no OpenAI key).
  - Engine choice: the `transcriber` slot (`openai` or `local`). With no choice made, it is `openai` when a key exists, else `local` (`SLOT_DYNAMIC`).
  - **Local stand-in (new, `transcriberFor`, `plugins/voice/index.ts:23`).** When the slot is `openai`, the voice plugin is on, and local whisper is ready (`localStatus(ctx).ready`), the engine is a wrapper:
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
  - **Ledger (new):** one row per run when the process ends (`spawnOne`, `run.ts:328`): source `codex`, model `openai:<model or codex>`, billing `subscription` ($0). Tokens are summed from `turn.completed` events (`input` excludes the cached part). Interactive runs print no JSON, so they are a zero-token row.
- **#34 Cursor** (`plugins/cursor/run.ts`):
  - Runs `cursor-agent --model <id>`.
  - Model: the tool argument, else `cursorModel(agent.model, settings.model)`, which is the id after the last `:` and ignores the Anthropic default. Else `grok-4.7-high`.
  - **Ledger (new):** one row per run (`run.ts:292`): source `cursor`, model `cursor:<model>`, billing `subscription` ($0). Tokens come from a `result` event's `usage` if cursor-agent sends one (Anthropic-style or camelCase keys). That shape is unverified, so the row may be zero tokens.
- Approvals: headless Codex runs with approval policy `never` in a `workspace-write` sandbox (`bypass` only for the owner's `skipPermissions` switch); interactive Codex uses `on-request`, answered in the terminal tab. Cursor always passes `--force` and has no approval gate. Claude Code is gated by its own hooks (see System design).

## Usage ledger

Every row lands in `usage` (daily totals) and `usage_calls` (one per call) through `ctx.usage.record` (`usage.ts:85`). Billing defaults to `local` for a `local:` model, else `api_key`; `subscription` costs $0.

Sources and how they count toward budgets (`featureOf`, `packages/protocol/src/index.ts:297`):

| Source | Written by | Budget feature |
|---|---|---|
| `user`, `routine`, `task`, `heartbeat`, `agent`, `crew-router`, `main-router`, `claude-code` | main loop and plugins (unchanged) | chat, routines, tasks, heartbeat, agents, claude-code |
| `triage` | steer fallback (#5), approvals quick checks, meetings veto, the default for any `decisions.ts` call | chat |
| `voice` | voice turns (#6, #7) | chat |
| `meetings` | meetings assist (#8) and notes (#19) | background (default) |
| `embeddings`, `rerank` | `plugins/retrieval/index.ts` | background (default) |
| `stt` | OpenAI and whisper transcription | chat |
| `realtime` | live call transcription | chat |
| `tts` | `plugins/voice/speech.ts` | chat |
| `codex`, `cursor` | `plugins/codex/run.ts`, `plugins/cursor/run.ts` | claude-code |

`voice` and `triage` used to be `user`; they keep the `chat` budget feature. `payerOf` (`usage.ts:45`) shows `codex` and `cursor` as their own payers ("Who paid" in `pages/Usage.tsx`).

Prices for non-chat OpenAI models live in the `AUX` table (`providers/models.ts:61`): `text-embedding-3-small` $0.02 per 1M in, `text-embedding-3-large` $0.13, `gpt-transcribe`, `gpt-live-transcribe` and `gpt-4o-transcribe` $2.50 in and $10 out, `gpt-4o-mini-tts` $66 in per estimated text token (blended with audio out). The audio rows are estimates (the ledger has no seconds or characters column). Fireworks has no price table, so its embeddings show tokens only. Claude Code is recorded at an estimated price. Codex and Cursor are `subscription` rows.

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

**Local fallback hints.** `localFallbacks()` (`packages/protocol/src/voice/localFallbacks.ts`, mirrored in `ios/BoathouseKit/Sources/BoathouseKit/LocalFallbacks.swift`, texts kept identical) turns the key state into a list of notes. Features: `voice`, `dictation`, `search`, `quick-checks`, `background`, `speech`.

| Feature | Shown when | Note says |
|---|---|---|
| `voice`, `dictation` | no OpenAI key | no live Realtime voice; dictation on a small whisper model |
| `search` | the chosen engine's key is missing (`local`: no OpenAI and no Fireworks key; `openai`: no OpenAI key; `fireworks`: no Fireworks key) | EmbeddingGemma stands in |
| `quick-checks` | the chosen quick model is OpenAI, no OpenAI key, no ChatGPT plan | runs on local Qwen3 1.7B (`quickLocal`), else "quick checks are off" |
| `background` | the background model's provider has no key (OpenAI counts the plan) | runs on a local model if a server runs (`localRuntime`), else "will not run" |
| `speech` | no OpenAI key (desktop only) | macOS voice instead of an OpenAI voice |

Desktop (`components/LocalFallbacks.tsx`): `useLocalFallbacks` reads `/api/voice`, `/api/retrieval/status`, `/api/providers`, `/api/chatgpt` and `/api/local-runtimes` (`quickEngine`, running runtimes) plus the quick-check and reviewer settings, and refreshes on window focus. `LocalFallbackHint` appears under the matching setting: `quick-checks` under the Quick checks switch and `voice`, `dictation`, `speech` in Settings > Voice (`SettingsVoice.tsx`), `background` under the Reviewer model (`SettingsAdvanced.tsx` Models page), `search` in Settings > Memory (`SettingsMemory.tsx`). `LocalFallbackBanner` (mounted in `VoiceHost.tsx`) shows once, listing every active feature, and is dismissible. Both have an **Add API key** button that goes to the Settings models page (`emit('navigate','models')`). The mic hint (`lib/micHint.ts`) now says "Add an OpenAI key or set up local dictation in Settings > Voice".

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
- **Chat title generation:** no model call found. **UNCERTAIN:** this is based on grep; no title-generation path turned up.
- **Separate summarization or compaction model:** none. Compaction is Anthropic server-side (beta) or the Bot calling `ctx_compress` within its own turn. Index summaries are #11.
- **No model calls of their own:** `plugins/ambition` (verdicts are tool-driven), `plugins/computer` (a tool for the main turn, Anthropic only), files and attachments (PDF pages rendered for the main turn), ctxtree, ctxpanel, health, routines (a routine run is a main turn), and briefings, google, notify, favicon, mcp, chromectl.
- **Dead code:**
  - `@siwc/local` `streamResponse` has no caller.
  - `decisions.ts` `llamaChoice` is used only in tests.

## Surprises and risks

Fixed on this branch (kept so the history is clear):

1. **Fixed: the proactive sweep ignored the quick-checks switch.** `decide()` now returns all null when quick checks are off or nobody can answer, and `predicate` is just `triage` (`decisions.ts:98`).
2. **Fixed: plan 429s were retried twice before payFor saw them.** The plan path passes `PLAN_POLICY` (no 429 in the retry set) from the OpenAI client and `responsesAnswer`, so a plan limit costs one request before the key fallback or the stop notice.
3. **Fixed, mostly: the usage ledger missed calls.** Embeddings, rerank, stt, realtime, tts, codex and cursor now write rows (see [Usage ledger](#usage-ledger)). Still unrecorded: web search and fetch tools (not model calls).
4. **Fixed: mislabelled ledger sources.** Triage (#5), voice (#6, #7) and meetings (#8, #19) have their own sources. `voice`, `triage`, `stt`, `tts` and `realtime` keep the `chat` budget feature, and `meetings`, `embeddings` and `rerank` count as `background`.
5. **Fixed: `gpt-6-luna` was hardcoded in `decisions.ts`.** The OpenAI quick model is now `quickOpenAiModel` (reviewerModel if OpenAI, else `OPENAI_CHEAP`). The stored ids `decisions:gpt-6-luna` and `openai:gpt-6-luna` are still names of the two transports.
6. **Fixed: local quick checks on llama.cpp were effectively off.** `LLAMA_QUICK_MIN` is now 4000 (`b11146` and `b11799` verified). A cold server returns null while it warms, and without a key the check falls back to `local:qwen3-1.7b` when the GGUF is already cached.
7. **Fixed in part: audio was OpenAI-key-only.** Dictation, file and meeting transcription fall back to local whisper (no key, or a provider error), TTS falls back to `say`, and embeddings fall back to EmbeddingGemma. Realtime live transcription is still key-only (503 at upgrade), and the client then uses Apple STT or the file path.

Still open:

1. **Decisions never uses the plan.** For a signed-in owner who also has an API key, every quick check on the `decisions` engine bills the key, unless plan-only is on (then it goes to Responses on the plan).
2. **Two tier tables disagree.** `providers/models.ts` `TIERS` differs from `routing.ts` and `voiceRoute.ts` `FAST`, which has no `local` entry. Local Bots therefore get no fast voice model, no triage fallback, and no FAST assist model.
3. **The heartbeat turn runs on the full Bot model.** Only its optional gate is cheap.
4. **Cursor model inference** passes the last segment of any non-default Bot model id (for example `gpt-6.1-sol`) to `cursor-agent`.
5. **"On-device" speech is not guaranteed.** The desktop STT helper and iOS hands-free fall back to Apple server recognition on unsupported hardware. iOS hold-to-talk never requires on-device.
6. **Claude Code is recorded at an estimated price** whatever the login pays. Codex and Cursor rows are `subscription` ($0), so their real cost is not shown.
7. **Cursor usage JSON is unverified.** The parser reads a `result` event's `usage` with Anthropic-style or camelCase keys. If cursor-agent sends something else, rows have zero tokens.
8. **iOS shows only the voice and dictation notes.** `/api/voice` does not expose the other inputs (quick-check model, background model, retrieval engine, local runtimes), so the phone cannot build the quick-checks, background or speech notes, and it hides the search note.
9. **TTS and audio prices are approximations.** The API sends no seconds or characters, so TTS input is characters / 4 with a blended price, and transcription falls back to `bytes / 100` tokens when no usage arrives.
10. **Embedding tokens are estimated** at characters / 4, not read from the provider's usage. Fireworks has no price, so only tokens show.
11. **A key-present embeddings outage does not switch to local.** Only a missing key does. A down or rate-limited provider backs docs off (1, 5, 30 minutes, then `failed`) and search uses keyword results meanwhile.
12. **The background-model local stand-in sends the model id `default`.** `lowFallback` returns `local:default`. llama-server accepts any name, but Ollama and LM Studio may reject it. **UNCERTAIN:** not tested on those runtimes. It also keys on "no key", not on an outage, and a cloud `reviewerModel` the owner chose is never replaced.
13. **`lowFallback` is installed after a lazy import.** The `local` plugin's `start` hook (`plugins/local/index.ts`) imports `chatgpt/session.js` lazily, because that module registers itself with `providers/keys.ts`, which imports the local plugin. So the stand-in is active a tick after boot, not synchronously.
14. **Audio is OpenAI-key-only for Realtime.** A ChatGPT-plan-only owner has no live Realtime transcription or OpenAI voice. Local whisper, `say` and Apple speech still work.
15. **Plan 429 surfaces at once, by design.** The owner asked for no retries before the fallback, so a 1 s `Retry-After` burst now triggers `planFallback` (key billing) or `PlanStop`.
16. **`quickOpenAiModel` follows an OpenAI `reviewerModel`.** An owner who picks a large OpenAI reviewer makes quick checks slower and costlier (the latency-path callers fail soft on timeout), and `/v1/decisions` may reject non-luna models (then Responses answers).
17. **STT 401/403 no longer falls back.** A rejected OpenAI key surfaces its error instead of switching to local whisper. 429, quota, 5xx and unreachable still fall back.
18. **A present-but-rejected embeddings key never falls back to local.** Only a missing key does.
19. **STT, TTS and embeddings rows count toward totals but are not budget-gated.**
20. **A mid-stream cloud TTS failure re-speaks the whole line locally.**

## Fallback map

What happens to each call in the [Summary table](#summary-table) under five conditions. "Plan only" means signed in to ChatGPT with no API key. Cells describe the code path; calls with several providers (#1) list them. A "stand-in" is an automatic switch to another engine. Where a call fails, its own section above says what the caller does.

Shorthand for retry layers:

- **T-A (Anthropic):** the SDK retries 3 times (`maxRetries: 3`, includes 429, 5xx, connection errors), then `withGuards` retries once after 1 s on 500/502/503/504/529 or a network error, only when nothing has streamed. A 400 naming a beta drops that beta and retries. The server-side fallback beta (`fallbacks:'default'`) is also sent.
- **T-O (OpenAI key, Fireworks, local chat):** `fetchWithPolicy` makes 2 retries on 429/500/502/503/504 or a network error (30 s header timeout). Then `withGuards` retries once on 5xx or a network error (not 429) when nothing has streamed.
- **T-P (OpenAI on the plan):** like T-O but a 429 is not retried (`PLAN_POLICY`). `payFor` then uses the API key only if `planFallback` is on, plan-only is off and a key exists; otherwise it throws `PlanStop` (never retried, shown as a notice).
- **stall:** a 90 s stream stall aborts the call, and the transient retry runs.

| Call | No key | Plan only | Rate-limited | Provider down | Offline |
|---|---|---|---|---|---|
| #1 Main chat turn | Anthropic Bot: error `NO_KEY_MESSAGE`. OpenAI Bot: error `NO_OPENAI_KEY` (or the plan, see next column). Fireworks Bot: error. Local Bot needs none. The Bot's model is never swapped for a local one | OpenAI Bot: the plan pays when it serves the model; an image in the newest turn or a model not on the plan needs the key (error, or `PlanStop` if plan-only). Anthropic and Fireworks Bots: no key error (the untouched default only swaps to OpenAI when an OpenAI *key* exists) | Anthropic: T-A. OpenAI key, Fireworks: T-O, then error. OpenAI plan: T-P | T-A or T-O or T-P, then error with a described message (`errorDetails`/`describeApiError`); stall applies | Same as provider down; only a local Bot keeps working |
| #2 Sub-agents and workers | as #1 (same provider as the Bot) | as #1 | as #1 | as #1 | as #1 |
| #3 Heartbeat turn | as #1 | as #1 | as #1 | as #1 | as #1 |
| #4 Prompt-cache prewarm | Anthropic: rejected (`prewarm_failed` audit). Other providers: empty reply, no call | none (Anthropic only) | T-A, then `prewarm_failed` | same | same |
| #5 Steer/parallel triage fallback | Error, so "steer the newest". A local Bot has no FAST model: same | same as no key | the 1.5 s abort cuts retries; failure means "steer the newest" | same | same |
| #6, #7 Voice turn and lookup | as #1 on the routed model (FAST or Bot model) | as #1 | as #1 | as #1 | as #1; the failure reaches the call. **UNCERTAIN:** exact message |
| #8 Meetings live assist | Error written to the overlay (never throws). Model order is `assistModel`, FAST, then lowModel, so the local stand-in is only reached for a local Bot | OpenAI Bot: FAST `gpt-6-luna` on the plan | as #1 | as #1 | as #1 |
| #9 Approval auto-review | lowModel. With no key for the provider and a local server running: `local:default`. Else error, so "ask the owner". A chosen cloud `reviewerModel` is used as is | OpenAI: `gpt-6-luna` on the plan. Anthropic or Fireworks Bot: as no key | T-x (by provider), then error, so "ask the owner" | same | same, or the local stand-in if the owner chose a local `reviewerModel` |
| #10 Claude Code judge | as #9; anything but "allow" goes to the owner | as #9 | as #9 (8 s race) | as #9 | as #9 |
| #11 Context index summaries | as #9; failure means 10 min backoff | as #9 | as #9 | as #9 | as #9 |
| #12 Memory capture | as #9; error logged and ignored | as #9 | as #9 | as #9 | as #9 |
| #13 Memory decision | as #9; failure means ADD | as #9 | as #9 | as #9 | as #9 |
| #14 Live activity line | No call for providers other than Anthropic and OpenAI; no local stand-in (its own model). Error leaves deterministic labels | OpenAI: `gpt-6-luna` on the plan | error, deterministic labels | same | same |
| #15 Bot role refinement | as #9; 10 min backoff | as #9 | as #9 | as #9 | as #9 |
| #16, #17 Avatar spec, new-bot suggestion | as #9; the route returns the error | as #9 | as #9 | as #9 | as #9 |
| #18 Crew router fallback | as #9; failure means nobody speaks (or the first candidate when the owner just spoke) | as #9 | as #9 | as #9 | as #9 |
| #19 Meeting notes and ask | `notesModel` else lowModel (local stand-in as #9); error keeps the existing notes | as #9 | as #9 | as #9 | as #9 |
| #41 Main Bot router | as #9; failure, an unknown id or confidence under 0.75 means the main Bot answers itself | as #9 | as #9 | as #9 | as #9 |
| #20 Quick check: Decisions | No key: skipped, `decisionsCall` throws, so Responses (#21), else the local stand-in (Qwen, if the GGUF is cached and llama.cpp is at least b4000), else null | Plan-only on: no Decisions call (Decisions has no plan path), Responses on the plan. Plan, plan-only off, no key: as no key | 3 s timeout with up to 2 retries on 429, then Responses (#21), else null | Responses (#21), else null | null, so each caller's own fallback (see Quick checks callers) |
| #21 Quick check: Responses | Plan connected: the plan. Else the local stand-in (cached Qwen), else null | The plan pays (T-P). On a 429 the key is used only with `planFallback`, otherwise null | Key: T-O inside the 5 s timeout, then null. Plan: no HTTP retry, key fallback as in the left column | null (a 400 retries once without logprobs first) | null |
| #22 Quick check: local | n/a: this is the stand-in; it only runs when the GGUF is cached (nothing is downloaded) | same | n/a | server not running or build too old: null. Cold: starts, returns null while warming | works (no network) |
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
| #33 Codex | Codex needs its own login | The Boathouse ChatGPT sign-in does not carry over to Codex | the CLI's own handling; Boathouse reports a failed run. **UNCERTAIN:** CLI retry behaviour | same | same |
| #34 Cursor | Cursor's own login | n/a | as #33 | as #33 | as #33 |
| #35 Desktop Apple STT | no key needed | n/a | n/a | n/a | works on-device (server recognition on an unsupported Mac needs a network) |
| #36 Wake word | on-device | n/a | n/a | n/a | works |
| #37 macOS `say` | local | n/a | n/a | n/a | works |
| #38 iOS hands-free STT | no key needed | n/a | n/a | n/a | works on-device when supported |
| #39 iOS hold-to-talk fallback | no key needed | n/a | n/a | n/a | needs Apple's servers (never requires on-device). **UNCERTAIN** on a device without network |
| #40 iOS read-aloud | AVSpeech | n/a | n/a | n/a | works |

## System design

This section describes how the parts fit together. It was read from code on the `nokey-fallbacks` worktree. Paths follow the same rule as the top of this document. Anything not confirmed is marked **UNCERTAIN**.

### High-level design

Boathouse is a local-first app. One Node server holds all state and runs all Bot turns. Every client talks to that server.

```mermaid
flowchart LR
  subgraph Mac["Owner's Mac"]
    D["Desktop app: Electron main + renderer"]
    S["Server: Hono HTTP + SSE + WS"]
    DM["Daemon: local-exec"]
    N["Native helpers: stt, wake, ptt, sck, notch"]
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
| Chrome extension | `clients/browser-extension`. It connects a websocket to `/ext/chrome` (plugin `chromectl`, `upgrades` hook). The plugin also serves an MCP endpoint (`chromectl/mcp.ts`) so Claude Code can drive Chrome through the same broker. Policy ask goes to a popup in the extension. | `plugins/chromectl/broker.ts:106`, `mcp.ts` |
| Native helpers | Swift binaries under `packages/desktop/native/`: `stt` (Apple speech to text), `wake` (wake word), `ptt` (push to talk), `sck` (ScreenCaptureKit capture), `notch` (notch UI). Each is wrapped by a file in `packages/desktop/src/main/` (`appleStt.ts`, `wake.ts`, `ptt.ts`, `sck.ts`, `notchProc.ts`). | `packages/desktop/native/`, `packages/desktop/src/main/` |
| Plugins | `plugins/<id>/`, all built in and loaded in-process. A manifest (`PluginManifest`, `plugins/types.ts`) adds tools and optional hooks. | see below |

Plugin hooks, grouped (names from `plugins/types.ts`):

- Surface: `tools`, `serverTools`, `routes`, `publicRoutes`, `upgrades` (websocket), `widgets`, `library`, `search`, `index`.
- Prompt: `guide`, `context`, `notes`, `viewMessages`, `turnAgent`, `attachments`, `claimAttachments`.
- Lifecycle: `migrate`, `start`, `booted`, `purge`, `connect`, `disconnect`, `onAgentCreate`, `onAgentDelete`.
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
| DB backups | `backups/server-<tag>-<ts>.db` (`VACUUM INTO`): `pre-vN` before a migration, `auto` on a timer | `backupDb` in `db.ts` | owner restore |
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

The call inventory is above: [Summary table](#summary-table), [Provider routing](#provider-routing), [Billing](#billing-chatgpt-plan-vs-api-key) and [Quick checks](#quick-checks-decisions-responses-local), [Usage ledger](#usage-ledger) and the [Fallback map](#fallback-map). The path of one call:

```mermaid
flowchart LR
  C["Caller: loop, plugin, tool"] --> G["ctx.claude = withGuards"]
  G -->|"halt, budget, retry, ledger"| R["router: provider prefix"]
  R --> A["anthropic client"]
  R --> O["openai client"]
  R --> F["fireworks / local client"]
  O --> PF{"payFor"}
  PF -->|"plan"| PL["ChatGPT plan OAuth"]
  PF -->|"key"| OK["OpenAI API key"]
  A --> AK["Anthropic key"]
  F --> LR["Fireworks key or local runtime"]
  Q["triage / predicate"] --> DEC["decisions.ts"]
  DEC -->|"logprobs"| LR
  DEC -->|"fallback"| O
  DEC -->|"no key, GGUF cached"| LR
```

- `ctx.claude` is wrapped in `withGuards` (`claude.ts:279`). The router (`providers/router.ts`) picks the client by model prefix.
- Quick checks do not use `ctx.claude`. They go through `decisions.ts`, where `quickCheckEngine` picks the OpenAI Decisions endpoint (API key), Responses through payFor (key or plan), or a local model with logprobs. With no key and no plan, a cached `local:qwen3-1.7b` stands in. Anything else means no quick check.
- When a Bot's provider has no key and a local server runs, background calls (`lowModel`) use `local:default`. The Bot's own model is never swapped.
- Local runtimes are llama-server, Ollama or MLX, found by `plugins/local/runtime.ts` (default probe `127.0.0.1:8080`). Retrieval and whisper start their own processes.

### Agents

**Bots.** A Bot is a row in the `agents` collection: name, instructions (persona), `model`, `plugins`, `skills`, `approvalModes`, `planMode`, `skipPermissions`, `allowTools`, `proactivity` (`packages/protocol/src/index.ts`). The model is `settings.modelFor(agent)`.

**The loop.** `loop.ts` `runConversation` runs one conversation: build the prompt from the persona and plugin `context` blocks, stream from the model, run tool calls, repeat until the model stops. Each tool call passes `toolpipeline.ts` (`gateDecision`, taint tracking, audit, undo record). In plan mode (`planMode`) only tools marked `readOnly` run; others return `PLAN_REFUSAL` (`loop.ts:1292`). Composer modes (Normal, Plan, Skip) set `planMode` and `skipPermissions`. Skip permissions resets on restart.

**Approvals.** A gated call creates a card in `approvals` and waits. The card reaches clients over SSE. The owner approves or declines. `autoReview` (`approvals.ts`) can decide with `lowModel`. A reply from the owner mid-turn steers the turn (`approvals.steer`).

**Workers and sub-agents.** `tools/task.ts` calls `runConversation` with `child: true`, `quiet: true`, effort low. The tool offers `background` runs and `ask_bot` (another Bot). `routing.ts` maps a job type to a tier (`low`, `medium`, `high`) and a model on the same provider as the Bot. A validated job tries low, then medium. Plugins can mark themselves `childExcluded`.

**Crews.** `plugins/crew/` groups Bots with a shared brief and files and one thread. It drives the thread as a `threads` plugin and uses a router (`router.ts`) to pick who answers. A silent crew usually means the router chose nobody (`pickSpeakers`: any failure or low confidence picks nobody, unless the owner just spoke to the group, which picks the best one).

**Routines and triggers.** `plugins/routines/` stores routines (cron, once, webhook, app event). `scheduler.ts` ticks every 60 s for due routines, heartbeats and digests. Heartbeat (`heartbeat.ts`) is a low-effort, read-only turn in session `hb:<agentId>`; the reply `NO_REPLY` shows nothing. Webhooks arrive at `POST /hooks/:id?k=<secret>` (`hooks.ts`, off unless the owner allows them). Gmail events come from `plugins/google/gmail-trigger.ts`.

**External coding agents.** `plugins/claude-code`, `codex` and `cursor` start the vendor CLI as a session the Bot controls.

- Claude Code runs through the Agent SDK or, in Live mode, a `claude` pty. Hook events are written to a `claude-<id>.hooks.jsonl` file through `--settings`, and `onHook` (`runner.ts:410`) turns them into session state. Tool calls are judged by `plugins/claude-code/policy.ts` (rules, then `llmJudge`), with an allow, deny or ask verdict. The verdict returns over HTTP: the `PreToolUse` hook command pipes the payload to `curl -X POST http://127.0.0.1:<port>/claude-code-hook/<id>` with an `x-hook-secret` header (`runner.ts:477`). The route (`policy.ts:266`) answers with Claude Code's hook JSON (`hookSpecificOutput.permissionDecision`), or 204, which leaves the TUI's normal prompt. A live terminal is served on `GET /api/coding/terminals/:id/ws`.
- The Bot's own Linux computer is a separate path: plugin `computer` (Docker or Apple containers) and `code` (`execute`).
- Codex: headless runs use approval policy `never` in a `workspace-write` sandbox (`sandboxFor`; the owner-only `skipPermissions` switch uses bypass). Interactive runs use `on-request`, answered in the terminal tab. Cursor always passes `--force` and has no approval gate. Neither goes through `toolpipeline.ts`.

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

The chat message route is `POST /api/sendPrompt` (`http.ts:191`), which calls `ctx.loop.sendPrompt` (`loop.ts:315`).

## Custom providers, model capabilities, fallback

- **Custom providers** (`Settings.customProviders`, owner-only routes in `plugins/providers`): any OpenAI-compatible Chat Completions endpoint, reached through the same client as Fireworks and Local. Model ids are `<providerId>:<model>`. A bare id is Anthropic; a slug prefix that is neither built in nor configured is refused by the router with a `ConfigError` naming it. The key is sealed in `provider_keys` under `custom:<id>` (never in settings, never returned; only its last 4 characters are).
- **`capsOf(model)`** (`providers/caps.ts`) is the one place that answers "what can this model do": owner override (`Settings.modelOverrides`), then the provider's own model list (context window, vision, price), then built-in tables, then defaults. Behaviour that used to test the provider string (images, PDFs, reasoning parameter, context clearing, cache marks, tool search, context window, price) reads it. Wire shape (which client, which request format) is still chosen by provider.
- **Fallback** (`Settings.fallbackModel`): in `withGuards`, after retries are used up on a transient failure with nothing streamed and no Stop, the request is sent once to the fallback through its own client. It is skipped when the fallback cannot take the request (tools, images, PDFs, size), for background calls (activity, triage), and it never falls back again. Usage is recorded against the fallback, and the chat gets one notice per turn.
