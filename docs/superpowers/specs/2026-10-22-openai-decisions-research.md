# OpenAI Decisions API: research for Boathouse

Date: 2026-10-22. Status: research only. No code changed.
Code read: `meeting-overlay` worktree (019ecd0) and `build` worktree (a1d7f70). Paths are relative to `packages/`.

## 1. What it is (official sources only)

The Decisions API is a real OpenAI product. It launched in public beta on 2026-10-06. OpenAI says GA is "in the coming weeks".

- **Endpoint and model:** `POST /v1/decisions`. The only model is `gpt-6-luna`.
- **Request:** `model`, then `input` (text, or a user message with `input_text` / `input_image` parts; no `file_id`), then `questions[]`. Each question has `type`, `name`, `instructions`, and `choices` or `levels`.
- **Response:** `answers[]`, one per question name. There are three types:
  - `predicate`: returns `probability` (0 to 1) that a condition is true.
  - `choice`: picks one of your `choices` and returns `probabilities` and `confidence`.
  - `score`: returns a probability-weighted index over ordered `levels`, plus `confidence`.
  - An answer can also come back as `refusal`.
- **Speed:** OpenAI's only claim is "about 10x faster than the Responses API". No millisecond figure is published. One community user reported about 0.8 s for an image input. Third-party blogs quote about 150 ms, but that number is not from OpenAI, so this doc ignores it.
- **Price:** $0.10 per 1M input tokens. Output tokens and caching cost nothing. Regional and long-context multipliers apply. The docs say input caching is not available yet.
- **Data:** ZDR and HIPAA are available to eligible customers. US and EU residency are supported.
- **Not documented:** streaming, batch, rate limits, max questions per call, max choices.
- **Voice tie-in (2026-10-15):** GPT-Live sessions can run Decisions on transcript deltas (`session.triggers` gives `decision.event`), or delegate to it natively. The examples assume GPT-Live is the component hearing the audio. Nothing documents feeding it text from your own STT.

Sources:
- Guide: https://developers.openai.com/api/docs/guides/decisions
- Voice guide: https://developers.openai.com/api/docs/guides/decisions-voice
- Beta announcement: https://community.openai.com/t/decisions-api-is-now-available-in-public-beta/1403877
- Changelog (Oct 6 and Oct 15 entries): https://developers.openai.com/api/docs/changelog
- Model page: https://developers.openai.com/api/docs/models/gpt-6-luna
- Pricing: https://developers.openai.com/api/docs/pricing

Boathouse already lists `gpt-6-luna` as `OPENAI_CHEAP` (`server/src/providers/models.ts`). There is no OpenAI SDK. OpenAI calls are raw `fetch` (`providers/openai.ts`, `voice/transcriber.ts`), so a Decisions call would be one small fetch helper with no new dependency.

## 2. The key finding for the overlay

**Question detection is not the slow part.** It is a regex (`protocol/src/index.ts:1336-1338`, `looksLikeQuestion`) and costs about 0 ms. Swapping it for any network call, Decisions included, makes the first line **later**, not sooner.

Where the 3-6 s actually goes (meeting-overlay branch):

| Stage | Where | Today |
|---|---|---|
| End-of-speech cut ("them" track, overlay visible) | `chunker.ts:7-8,58` (`FAST_MIN_MS=4000`, `FAST_SILENCE_MS=700`, 100 ms sampling) | 0.7-0.8 s |
| webm to wav conversion through ffmpeg | `voice/whisper.ts` `run()` | ~0.1+ s (not measured) |
| whisper-cli **cold process and model load on every chunk**, default beam search, serial queue | `voice/whisper.ts` `run()` and `serial` | 1-3 s (spec estimate) |
| Overlay polls the server for segments | `Overlay.tsx:13` `POLL_MS=1500` | 0-1.5 s |
| Retrieval before the call | `assist.ts:31-33` | ~50 ms with rg; on build, one embed |
| Time to first token (Haiku / luna, effort low, streamed) | `assist.ts`, `prefs.ts:31-34` | 0.3-0.8 s |

Two more things to know:
- `rateLimiter(8000)` in `Overlay.tsx:82` drops a second question asked within 8 s.
- `looksLikeQuestion` misses indirect questions ("I'd love your take on the Q3 numbers") and fires on rhetorical ones and on stray "?" characters.

### Recommended path to about 2 s (all local, no Decisions needed)

Each fix below gives an **expected** number. Measure each one before trusting it.

1. **Keep whisper warm.** whisper.cpp ships `whisper-server`, which loads the model once. Send it the "them" fast chunks with greedy decoding (`-bo 1 -bs 1`, the same flags the partials use). Expected: 1-3 s becomes about 0.3-0.7 s for a 4-8 s chunk on base.en. Effort: medium (spawn and lifecycle like the existing `llama-server` in `retrieval/llama.ts`).
2. **Push instead of poll.** The server already streams assist answers over SSE. Push new segments to the overlay the same way, or at minimum poll at 250-300 ms while the overlay is visible. Expected: −0.75 s on average, −1.5 s worst case. Effort: small.
3. **Skip ffmpeg.** Send 16 kHz WAV/PCM straight from the AudioContext path, which already has PCM for the SCK helper. Expected: −0.1 to 0.2 s. Effort: small to medium.
4. **Speculative start.** When the regex hits, start retrieval and generation right away (already the case), and do it on partials as soon as the spec's rolling-partials work lands.
5. Optionally lower `FAST_SILENCE_MS` from 700 to 500 ms. This trades latency for more mid-sentence cuts. Make it a setting and tune it.

Expected budget after 1-3: 0.7 (pause) + 0.5 (warm whisper) + ~0 (push) + 0.5 (TTFT) ≈ **1.7-2.2 s**. That meets the target and keeps audio and STT on the Mac.

### Where Decisions does help the overlay: precision, run in parallel

Use Decisions as a **parallel veto**, never as a gate in front of generation:

- On a regex hit, fire generation **and** a Decisions call at the same moment. Generation streams but stays hidden for at most ~300 ms, or shows immediately if you'd rather not wait. If `predicate` "this is a question or request addressed to the user that they may need to answer" comes back below the threshold, cancel the stream and drop the card.
- Optionally run Decisions on **non-regex "them" segments** too, to catch indirect questions. This costs no first-line time on regex hits. On indirect questions it adds one Decisions round trip, which is the only way to catch them at all.
- A single call can also return a `choice` that sets what kind of answer to give: `factual_lookup | status_update | opinion | action_request | not_for_me`. That can pick the prompt and decide whether retrieval runs (skip it for `opinion`, which saves the embed).

Effect:
- **Latency:** 0 added on regex hits. It may also remove the 8 s rate limiter, because false positives get vetoed instead of throttled.
- **Cost:** roughly 300-500 input tokens per segment. At about 600 "them" segments an hour that is ~0.3M tokens/hr, about **$0.03 per meeting hour**. Only regex hits: about $0.003.
- **Privacy:** sends "them" transcript **text** (never audio) to OpenAI. If the assist model is Anthropic, this adds a second vendor that sees meeting text, including non-questions if you choose the "catch indirect" option. If the assist model is already OpenAI, nothing new leaves the Mac. Send only regex hits plus the previous line to keep exposure smallest.
- **Effort:** small. One `decisions.ts` fetch helper, a pref (`questionCheck: 'off' | 'openai'`), cancel wiring in `Overlay.tsx` and `assist.ts`. Default it to off. It needs an OpenAI key.

**Local-first alternative for the same precision gain:** EmbeddingGemma 2 via `llama-server` is already spawned for retrieval. Compute cosine similarity between the segment and ~50 labelled question / not-question exemplars, or run a tiny logistic layer over the 256-dim vectors. Expected: about 20-50 ms when warm, $0, nothing leaves the Mac. The tradeoff is lower accuracy than luna on indirect phrasing. **Recommendation:** build this one first. Keep Decisions as an opt-in "higher accuracy" setting. Use the same labelled set to evaluate both and to set thresholds (the Decisions guide gives the same advice).

### Not recommended: GPT-Live plus Decisions triggers

This is the lowest-latency setup on paper: OpenAI's own STT plus `session.input_transcript.delta` triggers, with no chunk boundaries. But it streams all meeting audio to OpenAI for the whole meeting. That breaks the local-whisper, local-first preference. Cost would be GPT-Live at $0.05/min (about $3 per hour) plus model usage, and only "them" audio would be covered if it is the only track sent. Consider it only as an explicit cloud mode, if the local fixes above fall short.

## 3. Other places in Boathouse (build branch)

| Current call | Where | Decisions replacement | Latency / cost | Privacy | Effort | Verdict |
|---|---|---|---|---|---|---|
| Heartbeat: full low-effort `runConversation` on the Bot's model with tools, mostly to answer `NO_REPLY` | `heartbeat.ts:88-141`, every `max(30, everyMinutes)` min | `predicate` "is there something worth telling the user now?" over a compact context (calendar, unread, open tasks). Run the full turn only when it comes back above the threshold. | Most ticks change from a multi-second, multi-k-output-token turn to one input-only call. Big cost cut on the Bot's model. | Heartbeat context goes to OpenAI even when the Bot is Anthropic | Small | **Best non-overlay fit**, opt-in |
| Crew "who speaks next" | `plugins/crew/router.ts:18-36`, `ctx.claude.review` on reviewerModel (Haiku) | `choice` with one entry per crew member, plus `none`. Confidence is returned natively. | Probably faster than Haiku structured output (needs measuring). Input-only price. | Chat text goes to OpenAI | Small | Good fit, opt-in |
| Voice model routing (regex `routeVoiceModel`) | `voiceRoute.ts:5-20`, `loop.ts:253` | `choice` `small | full` | Adds a round trip to every voice turn. The regex plus escalate-on-tool (`loop.ts:783`) already covers misses. | — | — | **Skip** |
| Auto-review allow / block / ask | `approvals.ts:82` | `choice` | Faster and cheaper | Security gate: a probability threshold on a beta model is not where to save 300 ms | — | **Skip** for now. Maybe later as a pre-filter that can only escalate to `ask`. |
| Server meeting hints `looksLikeQuestion` | `hints.ts:18-31` | Same as the overlay check | Not on a latency path | — | — | Reuse the overlay helper if it ships |
| Retrieval rerank | `LlamaReranker` defined but never called (`retrieval/llama.ts:136`) | Not a fit. Decisions answers questions about one input; it does not rank N candidates. | — | — | — | Wire the existing local reranker instead |
| Briefings | `proactive-briefings` branch, built from templates, no LLM | `predicate` "is this briefing worth sending?" could suppress empty briefs | Tiny | Calendar text to OpenAI | Small | Low priority; YAGNI until briefs feel noisy |

## 4. Plain recommendation

1. **Fix overlay latency locally first:** warm `whisper-server` with greedy decoding, push segments instead of polling, skip ffmpeg. This is the only thing that gets from 3-6 s to about 2 s. The Decisions API cannot get there, because detection already costs ~0 ms.
2. Then improve **question precision** with a local EmbeddingGemma exemplar classifier. Offer Decisions as an opt-in parallel veto that never sits in front of generation.
3. Outside the overlay, the clearest Decisions win is **gating the heartbeat**. The crew router is second.
4. Before building any of this, spend about an hour measuring real `/v1/decisions` latency from the Mac (p50 / p95 over 50 calls with ~400-token inputs). OpenAI publishes no millisecond figure, and the API is still beta.
