# Voice latency

End-of-speech to first audio, stage by stage. Client marks (`[voice] latency …` console line per turn): hold, STT, sent (spec hit or cold), token, chunk, audio. Server: `runVoiceTurn` returns `{ ms: { preface, ttft, total }, model }` on the ndjson `done` line and logs `voice turn`; `/api/voice/speak` logs `speak first byte`.

## How to run

```
pnpm --filter @boathouse/server exec tsx scripts/voice-bench.ts [runs]
```

Needs OPENAI_API_KEY and CLAUDE_KEY (or ANTHROPIC_API_KEY) in the env, else read from the repo parent `.env`. Throwaway data root; about 40 paid calls at N=5. Each run replaces the `## Baseline` section below.

## Baseline (2026-10-26, commit 51539f09)

N=5 per stage (p90 is nearest-rank, so with N=5 it is the maximum). Real providers, no cache warm-up beyond what the stages themselves do.
Estimates assume the live-STT path: the renderer commits at the end of the hold, so STT final lands after the hold; the model-to-first-chunk and TTS TTFB medians above feed the sums.

| stage | median ms | p90 ms | n | note |
|---|---|---|---|---|
| server preface (snapshot+system) | n/a | n/a | 0 |  |
| model TTFT (request to first text delta) | n/a | n/a | 0 |  |
| first sentence chunk ready (from model request start) | n/a | n/a | 0 | from request start; chunker = desktop createSentenceChunker |
| turn start to first chunk (preface + chunk) | n/a | n/a | 0 |  |
| model total (runVoiceTurn) | n/a | n/a | 0 |  |
| server preface (snapshot+system) [OpenAI fallback] | 159 | 472 | 15 |  |
| model TTFT (request to first text delta) [OpenAI fallback] | 1940 | 5526 | 12 |  |
| first sentence chunk ready (from model request start) [OpenAI fallback] | 2088 | 4061 | 15 | from request start; chunker = desktop createSentenceChunker |
| turn start to first chunk (preface + chunk) [OpenAI fallback] | 2234 | 4234 | 15 |  |
| model total (runVoiceTurn) [OpenAI fallback] | 2525 | 7271 | 15 |  |
| TTS first chunk (6 words): response headers | 491 | 1029 | 5 |  |
| TTS first chunk (6 words): first body byte (TTFB) | 491 | 1029 | 5 |  |
| TTS first chunk (6 words): total | 938 | 1607 | 5 |  |
| TTS full sentence (~20 words): response headers | 698 | 30044 | 5 |  |
| TTS full sentence (~20 words): first body byte (TTFB) | 698 | 30045 | 5 |  |
| TTS full sentence (~20 words): total | 1788 | 30179 | 5 |  |
| live STT: commit to final transcript | 507 | 586 | 5 |  |
| live STT: commit to final (bridge-reported ms) | 507 | 586 | 5 |  |
| file STT: gpt-transcribe upload to text (fast:true) | 903 | 4569 | 5 | 131 KB wav |
| endpoint hold (holdFor, vadSilenceMs=500, MIN_HOLD 1200, QUIET 80) | 1480 | 1800 | 10 | deterministic, 10 transcripts |
| ESTIMATE end-of-speech to first audio, no speculation | 4712 | 5032 | 10 | hold + live STT final + (preface+chunk) + TTS TTFB |
| ESTIMATE end-of-speech to first audio, with speculation | 2805 | 5032 | 10 | max(hold + STT final, firstAudioMs(speculative start)) |

### Per-transcript estimate (medians of the stages above)

| transcript | completeness-driven hold ms | speculates | est. no speculation | est. with speculation |
|---|---|---|---|---|
| "What time is it?" | 1200 | yes | 4432 | 2805 |
| "Tell me a fun fact about otters." | 1200 | yes | 4432 | 2805 |
| "How are you doing today" | 1400 | yes | 4632 | 2805 |
| "What is the weather like in Boston" | 1480 | yes | 4712 | 2805 |
| "Can you check my calendar and" | 1800 | no | 5032 | 5032 |
| "I was thinking that maybe we could" | 1480 | yes | 4712 | 2805 |
| "Sounds good" | 1280 | yes | 4512 | 2805 |
| "Remind me to call mom," | 1800 | no | 5032 | 5032 |
| "Draft an email to Sam about the launch plan and the budget for next quarter" | 1800 | no | 5032 | 5032 |
| (empty / unknown) | 1500 | no | 4732 | 4732 |

### Notes

- Model: none; effort sent: medium; settings model anthropic:claude-sonnet-5-5; system prompt ~19650 chars, 3 tools.
- Prompt cache over 0 model calls (reused voice turns, fresh thread each): cache_read median n/a tokens, cache_creation median n/a, uncached input median n/a; calls with zero cache read: 0.
- Model errors (15): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CgRHEK2dDWqmLFLbn8kri"} | 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CgRHEMC6MPgJDJKtGwMvu"} | 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CgRHENtnb2VJCWbxVuHAZ"}
- The default Anthropic model failed every run (see errors above), so the model rows and estimates below use the OpenAI medium tier, NOT the default.
- [OpenAI fallback] Model: openai:gpt-6-luna, openai:gpt-6.1-sol; effort sent: medium; settings model openai:gpt-6.1-sol; system prompt ~19778 chars, 3 tools.
- Prompt cache over 18 model calls (reused voice turns, fresh thread each): cache_read median 4614 tokens, cache_creation median 0, uncached input median 3; calls with zero cache read: 0.
- STT utterance: "Hey, can you tell me what the weather is going to be like in Boston this weekend?" (4.2 s, 16 kHz s16le, streamed in 64 ms frames).
- STT sample transcript: "Hey, can you tell me what the weather is going to be like in Boston this weekend?"
- Run-to-run variance (hand-added; two earlier identical runs the same day, same code): TTS first-chunk TTFB median 1254 / 730 / 491 ms, live STT commit-to-final median 605 / 444 / 507 ms, file STT median 842 / 1020 / 903 ms, OpenAI-fallback TTFT median unmeasured / 1201 / 1940 ms. One or two TTS requests per run stall for 15-190 s (total), which is what the p90 column shows; unexplained, not a bench artifact as far as seen (requests are sequential). Treat medians as +-40% and compare "after" runs against several baselines.
- The estimate is the sum of independent medians, so it ignores correlation and the model-vs-TTS overlap beyond what `firstAudioMs` models. The Anthropic credit failure means there is NO baseline for the real default model (anthropic:claude-sonnet-5-5) yet; rerun once the account has credit.

## After (2026-10-26, commit 04b58791)

N=5 per stage (p90 is nearest-rank, so with N=5 it is the maximum). Real providers, no cache warm-up beyond what the stages themselves do.
Estimates assume the live-STT path: the renderer commits at the end of the hold, so STT final lands after the hold; the model-to-first-chunk and TTS TTFB medians above feed the sums.

| stage | median ms | p90 ms | n | note |
|---|---|---|---|---|
| server preface (snapshot+system) | n/a | n/a | 0 |  |
| model TTFT (request to first text delta) | n/a | n/a | 0 |  |
| first sentence chunk ready (from model request start) | n/a | n/a | 0 | from request start; chunker = desktop createSentenceChunker |
| turn start to first chunk (preface + chunk) | n/a | n/a | 0 |  |
| model total (runVoiceTurn) | n/a | n/a | 0 |  |
| server preface (snapshot+system) [OpenAI fallback] | 57 | 121 | 15 |  |
| model TTFT (request to first text delta) [OpenAI fallback] | 1052 | 1340 | 13 |  |
| first sentence chunk ready (from model request start) [OpenAI fallback] | 988 | 1623 | 15 | from request start; chunker = desktop createSentenceChunker |
| turn start to first chunk (preface + chunk) [OpenAI fallback] | 1153 | 1678 | 15 |  |
| model total (runVoiceTurn) [OpenAI fallback] | 1392 | 1929 | 15 |  |
| server preface (snapshot+system) [OpenAI fallback] [effort medium, the old setting] | 55 | 65 | 15 |  |
| model TTFT (request to first text delta) [OpenAI fallback] [effort medium, the old setting] | 1403 | 4076 | 12 |  |
| first sentence chunk ready (from model request start) [OpenAI fallback] [effort medium, the old setting] | 1658 | 5213 | 15 | from request start; chunker = desktop createSentenceChunker |
| turn start to first chunk (preface + chunk) [OpenAI fallback] [effort medium, the old setting] | 1716 | 5280 | 15 |  |
| model total (runVoiceTurn) [OpenAI fallback] [effort medium, the old setting] | 2083 | 5280 | 15 |  |
| first turn to first delta, cold (no prewarm) [OpenAI fallback] | 1058 | 1265 | 5 |  |
| first turn to first delta, after call-start prewarm [OpenAI fallback] | 1789 | 3576 | 5 |  |
| prewarmVoice itself (off the critical path) [OpenAI fallback] | 65 | 71 | 5 | preface build + provider cache warm; OpenAI has no cache prewarm, so only the preface part applies on the fallback |
| TTS first chunk (6 words): response headers | 668 | 730 | 5 |  |
| TTS first chunk (6 words): first body byte (TTFB) | 668 | 730 | 5 |  |
| TTS first chunk (6 words): total | 1321 | 1927 | 5 |  |
| TTS full sentence (~20 words): response headers | 1098 | 4795 | 5 |  |
| TTS full sentence (~20 words): first body byte (TTFB) | 1098 | 4795 | 5 |  |
| TTS full sentence (~20 words): total | 2251 | 19633 | 5 |  |
| live STT: commit to final transcript | 617 | 753 | 5 |  |
| live STT: commit to final (bridge-reported ms) | 617 | 753 | 5 |  |
| file STT: gpt-transcribe upload to text (fast:true) | 590 | 1307 | 5 | 142 KB wav |
| endpoint hold (holdFor, vadSilenceMs=500, MIN_HOLD 600, QUIET 80) | 880 | 1800 | 10 | deterministic, 10 transcripts |
| ESTIMATE end-of-speech to first audio, no speculation | 3318 | 4238 | 10 | hold + live STT final + (preface+chunk) + TTS TTFB |
| ESTIMATE end-of-speech to first audio, with speculation | 1901 | 4238 | 10 | max(hold + STT final, firstAudioMs(speculative start)) |

### Per-transcript estimate (medians of the stages above)

| transcript | completeness-driven hold ms | speculates | est. no speculation | est. with speculation |
|---|---|---|---|---|
| "What time is it?" | 600 | yes | 3038 | 1901 |
| "Tell me a fun fact about otters." | 600 | yes | 3038 | 1901 |
| "How are you doing today" | 800 | yes | 3238 | 1901 |
| "What is the weather like in Boston" | 880 | yes | 3318 | 1901 |
| "Can you check my calendar and" | 1800 | no | 4238 | 4238 |
| "I was thinking that maybe we could" | 880 | yes | 3318 | 1901 |
| "Sounds good" | 680 | yes | 3118 | 1901 |
| "Remind me to call mom," | 1800 | no | 4238 | 4238 |
| "Draft an email to Sam about the launch plan and the budget for next quarter" | 1200 | no | 3638 | 3638 |
| (empty / unknown) | 1200 | no | 3638 | 3638 |

### Notes

- Model: none; effort sent: low; settings model anthropic:claude-sonnet-5-5; system prompt ~19650 chars, 3 tools.
- Prompt cache over 0 model calls (reused voice turns, fresh thread each): cache_read median n/a tokens, cache_creation median n/a, uncached input median n/a; calls with zero cache read: 0.
- Model errors (15): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CgRJtsg6DQo3gt4f8WkpH"} | 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CgRJtts2L82eaoQpDvtCK"} | 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CgRJtuaBj7cturRnakRs5"}
- The default Anthropic model failed every run (see errors above), so the model rows and estimates below use the OpenAI medium tier, NOT the default.
- [OpenAI fallback] Model: openai:gpt-6-luna, openai:gpt-6.1-sol; effort sent: low; settings model openai:gpt-6.1-sol; system prompt ~19778 chars, 3 tools.
- Prompt cache over 15 model calls (reused voice turns, fresh thread each): cache_read median 4614 tokens, cache_creation median 0, uncached input median 3; calls with zero cache read: 0.
- [OpenAI fallback] [effort medium, the old setting] Model: openai:gpt-6-luna, openai:gpt-6.1-sol; effort sent: medium; settings model openai:gpt-6.1-sol; system prompt ~19778 chars, 3 tools.
- Prompt cache over 15 model calls (reused voice turns, fresh thread each): cache_read median 4614 tokens, cache_creation median 0, uncached input median 3; calls with zero cache read: 0.
- The TLS pre-connect (warmSpeech) is not measured separately: after the first request the process already holds a keep-alive connection.
- STT utterance: "Hey, can you tell me what the weather is going to be like in Boston this weekend?" (4.5 s, 16 kHz s16le, streamed in 64 ms frames).
- STT sample transcript: "Hey, can you tell me what the weather is going to be like in Boston this weekend?"

### Before to after (hand-written from the two tables; medians, OpenAI fallback model both times, NOT the default Anthropic model)

| stage | baseline median | after median | verdict |
|---|---|---|---|
| endpoint hold, 10 transcripts | 1480 | 880 | real: deterministic (complete 1200 to 600) |
| estimate, no speculation | 4712 | 3318 | mostly the hold; STT/TTS/model medians moved within noise |
| estimate, with speculation | 2805 | 1901 | same |
| model TTFT | 1940 (earlier run 1201) | 1052 | within run-to-run noise of the baseline runs; same-run effort comparison below |
| model TTFT, effort low vs old medium (same run) | n/a | 1052 vs 1403 (p90 1340 vs 4076) | low looks better, and much better at p90; an earlier after run showed 1090 vs 1254, so the median gain is small and the tail gain is the consistent part |
| first turn, prewarm vs cold | n/a | 1789 vs 1058 (p90 3576 vs 1265); earlier run 1480 vs 1352 | no benefit measurable on OpenAI: its provider has no cache prewarm and the preface build is only 50-250 ms. Not shown to help; the Anthropic prompt-cache prewarm could not be measured (no credit) |
| TTS stalls (p90 total) | 30179 | 19633 (earlier run: one request failed after two header stalls, which led to the 3x longer retry wait) | stalls still happen; the guard bounds the wait for headers, a stall mid-body is not covered |
| TLS pre-connect | n/a | not measured | keep-alive connection already exists after the first request in one process |

Not measured here, so no claim: speculation hit rate from normalized comparison (needs real call traffic; covered by a unit test only), and the continuation safety net.
