# Voice latency

End-of-speech to first audio, stage by stage. Client marks (`[voice] latency …` console line per turn): hold, STT, sent (spec hit or cold), token, chunk, audio. Server: `runVoiceTurn` returns `{ ms: { preface, ttft, total }, model }` on the ndjson `done` line and logs `voice turn`; `/api/voice/speak` logs `speak first byte`.

## How to run

```
pnpm --filter @boathouse/server exec tsx scripts/voice-bench.ts [runs]
```

Needs OPENAI_API_KEY and CLAUDE_KEY (or ANTHROPIC_API_KEY) in the env, else read from the repo parent `.env`. Throwaway data root; about 40 paid calls at N=5. Each run replaces the `## Baseline` section below.

## Baseline (2026-10-26, commit ffa62e68)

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

## After (2026-10-26, commit 541a8573)

N=5 per stage (p90 is nearest-rank, so with N=5 it is the maximum). Real providers, no cache warm-up beyond what the stages themselves do.
Estimates assume the live-STT path: the renderer commits at the end of the hold, so STT final lands after the hold; the model-to-first-chunk and TTS TTFB medians above feed the sums.

| stage | median ms | p90 ms | n | note |
|---|---|---|---|---|
| server preface (snapshot+system) | n/a | n/a | 0 |  |
| model TTFT (request to first text delta) | n/a | n/a | 0 |  |
| first sentence chunk ready (from model request start) | n/a | n/a | 0 | from request start; chunker = desktop createSentenceChunker |
| turn start to first chunk (preface + chunk) | n/a | n/a | 0 |  |
| model total (runVoiceTurn) | n/a | n/a | 0 |  |
| server preface (snapshot+system) [OpenAI fallback] | 114 | 151 | 15 |  |
| model TTFT (request to first text delta) [OpenAI fallback] | 1090 | 2124 | 14 |  |
| first sentence chunk ready (from model request start) [OpenAI fallback] | 1306 | 2222 | 15 | from request start; chunker = desktop createSentenceChunker |
| turn start to first chunk (preface + chunk) [OpenAI fallback] | 1420 | 2336 | 15 |  |
| model total (runVoiceTurn) [OpenAI fallback] | 1743 | 2733 | 15 |  |
| server preface (snapshot+system) [OpenAI fallback] [effort medium, the old setting] | 143 | 603 | 15 |  |
| model TTFT (request to first text delta) [OpenAI fallback] [effort medium, the old setting] | 1254 | 1676 | 11 |  |
| first sentence chunk ready (from model request start) [OpenAI fallback] [effort medium, the old setting] | 1591 | 5110 | 15 | from request start; chunker = desktop createSentenceChunker |
| turn start to first chunk (preface + chunk) [OpenAI fallback] [effort medium, the old setting] | 2016 | 5253 | 15 |  |
| model total (runVoiceTurn) [OpenAI fallback] [effort medium, the old setting] | 2341 | 6341 | 15 |  |
| first turn to first delta, cold (no prewarm) [OpenAI fallback] | 1352 | 3856 | 5 |  |
| first turn to first delta, after call-start prewarm [OpenAI fallback] | 1480 | 2792 | 5 |  |
| prewarmVoice itself (off the critical path) [OpenAI fallback] | 258 | 346 | 5 | preface build + provider cache warm; OpenAI has no cache prewarm, so only the preface part applies on the fallback |
| TTS first chunk (6 words): response headers | 650 | 864 | 4 |  |
| TTS first chunk (6 words): first body byte (TTFB) | 650 | 864 | 4 |  |
| TTS first chunk (6 words): total | 1136 | 1181 | 4 |  |
| TTS full sentence (~20 words): response headers | 429 | 540 | 5 |  |
| TTS full sentence (~20 words): first body byte (TTFB) | 429 | 540 | 5 |  |
| TTS full sentence (~20 words): total | 1461 | 1560 | 5 |  |
| live STT: commit to final transcript | 581 | 635 | 5 |  |
| live STT: commit to final (bridge-reported ms) | 580 | 635 | 5 |  |
| file STT: gpt-transcribe upload to text (fast:true) | 891 | 912 | 5 | 155 KB wav |
| endpoint hold (holdFor, vadSilenceMs=500, MIN_HOLD 1200, QUIET 80) | 880 | 1800 | 10 | deterministic, 10 transcripts |
| ESTIMATE end-of-speech to first audio, no speculation | 3531 | 4451 | 10 | hold + live STT final + (preface+chunk) + TTS TTFB |
| ESTIMATE end-of-speech to first audio, with speculation | 2150 | 4451 | 10 | max(hold + STT final, firstAudioMs(speculative start)) |

### Per-transcript estimate (medians of the stages above)

| transcript | completeness-driven hold ms | speculates | est. no speculation | est. with speculation |
|---|---|---|---|---|
| "What time is it?" | 600 | yes | 3251 | 2150 |
| "Tell me a fun fact about otters." | 600 | yes | 3251 | 2150 |
| "How are you doing today" | 800 | yes | 3451 | 2150 |
| "What is the weather like in Boston" | 880 | yes | 3531 | 2150 |
| "Can you check my calendar and" | 1800 | no | 4451 | 4451 |
| "I was thinking that maybe we could" | 880 | yes | 3531 | 2150 |
| "Sounds good" | 680 | yes | 3331 | 2150 |
| "Remind me to call mom," | 1800 | no | 4451 | 4451 |
| "Draft an email to Sam about the launch plan and the budget for next quarter" | 1200 | no | 3851 | 3851 |
| (empty / unknown) | 1200 | no | 3851 | 3851 |

### Notes

- Model: none; effort sent: low; settings model anthropic:claude-sonnet-5-5; system prompt ~19650 chars, 3 tools.
- Prompt cache over 0 model calls (reused voice turns, fresh thread each): cache_read median n/a tokens, cache_creation median n/a, uncached input median n/a; calls with zero cache read: 0.
- Model errors (15): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CgRJXVn7k2C71F1hroWSD"} | 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CgRJXWscK7XqFhuVWJqpW"} | 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CgRJXXX3tCm35Fw2Es4XP"}
- The default Anthropic model failed every run (see errors above), so the model rows and estimates below use the OpenAI medium tier, NOT the default.
- [OpenAI fallback] Model: openai:gpt-6-luna, openai:gpt-6.1-sol; effort sent: low; settings model openai:gpt-6.1-sol; system prompt ~19778 chars, 3 tools.
- Prompt cache over 15 model calls (reused voice turns, fresh thread each): cache_read median 4614 tokens, cache_creation median 0, uncached input median 3; calls with zero cache read: 3.
- [OpenAI fallback] [effort medium, the old setting] Model: openai:gpt-6-luna, openai:gpt-6.1-sol; effort sent: medium; settings model openai:gpt-6.1-sol; system prompt ~19778 chars, 3 tools.
- Prompt cache over 16 model calls (reused voice turns, fresh thread each): cache_read median 4614 tokens, cache_creation median 0, uncached input median 3; calls with zero cache read: 2.
- The TLS pre-connect (warmSpeech) is not measured separately: after the first request the process already holds a keep-alive connection.
- TTS errors (1): Couldn't reach OpenAI. Check the internet connection.
- STT utterance: "Hey, can you tell me what the weather is going to be like in Boston this weekend?" (5.0 s, 16 kHz s16le, streamed in 64 ms frames).
- STT sample transcript: "Hey, can you tell me what the weather is going to be like in Boston this weekend?"
