# Apple on-device models: Foundation Models and SpeechAnalyzer as Boathouse engines

Status: research + proof of concept, 2026-10-21. Phase 1 is this document plus one small, verified piece of code: the `transcriber:apple` provision (on-device speech). Nothing that needs Apple Intelligence was built, because Apple Intelligence is turned off on this Mac (see "What this Mac can do today").

Builds on `2026-10-21-providers-and-settings-design.md` (the `ClaudeClient` seam, router, keys) and `2026-10-22-capability-slots-design.md` (the `transcriber` slot, provisions, contract tests). Survey basis: `origin/build` at 7d480f6.

## Why

Three things only a local model gives: zero marginal cost for the dozens of tiny model calls Boathouse makes per turn (activity lines, Bot naming, index summaries, crew routing), privacy for text that should never leave the Mac, and something that still works offline. Apple ships two on-device engines with macOS 26 that need no key, no download step beyond turning a switch on, and no third-party runtime: the Foundation Models framework (a ~3B language model) and the SpeechAnalyzer family (speech to text). The question is which Boathouse jobs they are good enough for and how the Node server reaches Swift-only APIs.

## What this Mac can do today (checked 2026-10-21)

| Check | Result |
|---|---|
| macOS | 26.6.2 (build 25G83), MacBook Pro, Apple M2 Pro, 16 GB |
| Toolchain | Xcode 27.0 at `/Applications/Xcode.app`, Swift 6.4, SDK = macOS 27 (so macOS 27 APIs compile here but are `@available(macOS 27.0)` and do not run) |
| Foundation Models | `SystemLanguageModel.default.availability` = `.unavailable(.appleIntelligenceNotEnabled)`. Same for the `contentTagging` use case. `contextSize` reports 4096. 23 supported languages. |
| Apple Intelligence | Off. `com.apple.CloudSubscriptionFeatures.optIn` shows the account opted out; Siri is off. The model asset folders exist under `/System/Library/AssetsV2/com_apple_MobileAsset_UAF_FM_GenerativeModels` but are unusable until the switch is on. |
| SpeechTranscriber | `isAvailable` = true. 30 supported locales; 9 English locales already installed (`en_US` included). |
| `fm` CLI, Python SDK | Not present (both are macOS 27). |

Measured on-device speech, from a command-line Swift binary with no entitlements and no permission prompt (file input):

| Input | Audio length | Wall time | Transcript |
|---|---|---|---|
| wav 16 kHz, first run (asset check included) | 7.8 s | 1.67 s | word-perfect, with "nine" written as "9" |
| m4a (AAC), warm | 7.8 s | 0.43 s | identical |
| wav, 0.6 s clip, cold / warm | 0.6 s | 0.85 s / 0.31 s | "Add milk." |

So: speech is ready to use now. The language model needs the owner to turn Apple Intelligence on first (System Settings › Apple Intelligence & Siri › Turn on; Apple says it needs about 7 GB free and an M1 or later; the download runs in the background). After that, the probe in the appendix should print `AVAILABLE`.

## Apple's stack, piece by piece

### Foundation Models framework (macOS 26, iOS 26; Swift only)

- **Model.** One system model, about 3B parameters, quantized, shared by every app on the device. Apple's own description: good at summarization, entity extraction, text understanding, refinement, short dialog, and classification; "not designed to be a chatbot for general world knowledge". Apple's human evals put it level with Qwen-2.5-3B. There is a `contentTagging` use case variant for tags, topics and entities.
- **API shape.** `LanguageModelSession(instructions:tools:)`, `respond(to:)`, `streamResponse(to:)` (snapshot streaming of partial structs, not token deltas), `prewarm()`, a `Transcript` that can be saved and replayed into a new session.
- **Guided generation.** `@Generable` structs or a runtime `DynamicGenerationSchema` → `GenerationSchema`. It is constrained decoding: the output always has the requested shape. Apple is careful to say it improves reliability, not correctness: a label is guaranteed to be one of the enum cases, not guaranteed to be right. A JSON schema of the kind Boathouse's `review()` callers already pass (objects, strings, enums, arrays, numbers, booleans) maps onto `DynamicGenerationSchema` directly.
- **Tool calling.** The `Tool` protocol: name, description, `parameters: GenerationSchema`, `call(arguments:)`. Tools run inside the Swift process while `respond` is awaiting, so a Node-side tool means a round trip over the helper's pipe. Apple's guidance (TN3193): keep descriptions to a phrase and give the model **3 to 5 tools at most**. A Boathouse Bot snapshot carries dozens.
- **Context window: 4096 tokens per session, shared by everything.** Instructions, every prompt, tool schemas, tool outputs, `Generable` schemas and every response all count. Overflow throws `exceededContextWindowSize` and the session is dead; the fix is a new session with a condensed transcript. Since 26.4 there is `contextSize` and `tokenCount(for:)` (prompts, instructions, tools, schemas, transcript entries), both back-deployed to 26.0, so a helper can budget before it sends.
- **Speed.** Apple's published numbers for the 2025 model on an iPhone 15 Pro: about 30 tokens/s generation and about 0.6 ms time-to-first-token per prompt token. An M2 Pro should be faster; nobody has published Mac numbers and it could not be measured here. Expect roughly one to two seconds for a 300-token structured answer to a 1.5k-token prompt, plus model warm-up on a cold process.
- **Rate limits.** None in the foreground. A process that is "in the background" on battery gets a budget and then `rateLimited` errors; Apple says to avoid streaming there and to retry later. A headless helper spawned by the server has no foreground UI, so it will probably be treated as background on battery. This is the biggest unknown for Boathouse and must be measured once the switch is on (see Risks).
- **Guardrails.** The system refuses some content and the error is a generic guardrail violation. 26.4 reduced false positives. Owner chat text that is scrubbed by the vault before summarization should rarely trip it, but the caller must treat a refusal as "no summary", never as an error shown to the owner.
- **Adapters.** Per-app LoRA adapters trained with Apple's Python toolkit, loaded with `SystemLanguageModel(adapter:)`. Not relevant until a task's quality is measured and found wanting.
- **Availability reasons.** `deviceNotEligible` (Intel Mac, iPhone before 15 Pro), `appleIntelligenceNotEnabled` (this Mac today), `modelNotReady` (still downloading). The provider's `status` must map each to one sentence.

### macOS 27 / iOS 27 (shipped fall 2026; this Mac has not upgraded)

Confirmed in the installed SDK as `@available(macOS 27.0)`: the `LanguageModel` protocol (any model behind the same session API), `PrivateCloudComputeLanguageModel`, `GenerationOptions.toolCallingMode` (`.allowed`, `.required`, `.disallowed`), image `Attachment`, `DynamicProfile`, `response.usage`. From the WWDC26 session: the on-device model was rebuilt and `contextSize` is shown as 8192 there; the Private Cloud Compute model has a 32k window and reasoning levels, needs an entitlement, and is free for developers under two million first-time downloads. The `fm` CLI ships with macOS 27 (`fm chat`, pipe-friendly), and a Python SDK (`apple_fm_sdk`, Python 3.10+, Apple silicon + Xcode) reaches the same on-device model. Apple also published `FoundationModelsUtilities` (Apache-2.0: skills, transcript history management, and `ChatCompletionsLanguageModel`, which goes the other way: it lets the framework call any OpenAI-style server) and Anthropic published `ClaudeForFoundationModels`. The framework itself was promised as open source "later this summer".

What this means for Boathouse: upgrading the Mac to 27 doubles the window and improves tool calling, and `fm` becomes a zero-code bridge for experiments. Private Cloud Compute is out of reach: it needs an entitled, signed app, and the iOS plan is a sideloaded build with no developer account.

### OpenAI-compatible bridges (third party, all need Apple Intelligence on)

| Project | Shape | Notes |
|---|---|---|
| gety-ai/apple-on-device-openai | SwiftUI app serving `/v1/chat/completions` on 127.0.0.1:11535 | Streaming yes; function calling marked WIP; MIT |
| scouzi1966 `afm` (`pip install macafm`) | CLI server on port 9999, `/v1/chat/completions`, also serves MLX models | Python runtime |
| `apfel` (Homebrew) | `apfel --serve`, OpenAI-compatible | Also a terminal chat |
| ZPVIP/apple-to-openai | `uv run` server with `/v1/models` | macOS 26+, Apple silicon |
| Apple `fm` (macOS 27) | CLI, not a server | First-party, no install |

Assessment: good for a one-afternoon experiment because `providers/fireworks.ts` already speaks Chat Completions and only needs a base URL. Wrong as the production path: a GUI app or Python runtime the owner must launch, a port to manage, none of them expose guided generation from a JSON schema (so `review()` is back to parsing free text), and they are Mac-only anyway, which is exactly the constraint a tiny Swift helper of our own has without the extra moving parts.

### SpeechAnalyzer and SpeechTranscriber (macOS 26, iOS 26)

- Speech framework, fully on-device, no Apple Intelligence requirement, no key, no network after the one-time per-locale asset download (`AssetInventory.assetInstallationRequest(supporting:)`). Up to 5 locales can be reserved at once.
- Locales here: `de_AT de_CH de_DE en_AU en_CA en_GB en_IE en_IN en_NZ en_SG en_US en_ZA es_CL es_ES es_MX es_US fr_BE fr_CA fr_CH fr_FR it_CH it_IT ja_JP ko_KR pt_BR pt_PT yue_CN zh_CN zh_HK zh_TW` (30).
- Input: anything `AVAudioFile` reads (wav, m4a/mp4 AAC, mp3, aiff, caf). Not WebM/Opus, which is what the desktop's `MediaRecorder` produces (`audio/webm;codecs=opus` in `lib/meetings/recorder.ts`; dictation too). Two fixes: convert with ffmpeg exactly as `transcriber:local` does today, or record `audio/mp4` where `MediaRecorder.isTypeSupported('audio/mp4')` is true in Electron's Chromium (to verify; if true, both the Apple and whisper paths lose the ffmpeg dependency).
- Quality and speed, third-party numbers: Inscribe's LibriSpeech run on an M2 Pro gives SpeechAnalyzer a 2.12% word error rate clean and 4.56% noisy, versus Whisper small at 3.74% / 7.95% and Whisper base at 5.42% / 12.51%; MacStories transcribed a 34-minute recording in 45 s versus 1:41 for Whisper large-v3 turbo. The measurements above on this Mac agree: real-time factor around 0.05 warm.
- Versus the two providers Boathouse has: `openai` needs a key, network and money per minute; `local` (whisper.cpp) needs `brew install whisper-cpp`, a 75 MB to 1.6 GB model download and ffmpeg, and runs on 4 CPU threads. `apple` needs a Mac on macOS 26 and nothing else. Its limits: 30 locales, server must run on the Mac, and no word-level timestamps are used (available via `attributeOptions` if meetings ever want them).

## How the Node server reaches Swift-only APIs

Three shapes were considered.

**A. One helper process per request** (argv or stdin in, one JSON line out). Precedent in this repo: `packages/desktop/native/sck/main.swift` compiled with `/usr/bin/swiftc` on first use into `<data>/bin/`, and `whisper-cli` run through `execFile`. Simplest lifecycle: nothing to supervise, a crash is one failed request. Cost: process start plus model load per call. For speech that is 0.3 s warm end to end, which is fine. For the language model it means a cold session per call; acceptable for background jobs, not for anything interactive.

**B. One long-lived helper, JSON lines over stdio**, spawned by the plugin, restarted on exit. Keeps the model warm, can stream snapshots, and can run tool calls by writing `{"tool_call":…}` and waiting for `{"tool_result":…}`. About 150 lines of Swift and 100 of TypeScript more than A. Needed only if the language model is ever used for streaming or tools.

**C. A local HTTP server speaking the OpenAI chat API** (ours or one of the bridges above) behind `fireworks.ts` with a base-URL override. Smallest TypeScript diff, but see the bridge assessment.

Decision: **A for speech now, A for the first language-model phase (structured, one-shot `review()` calls), B only if a later phase needs streaming or tools, C never beyond an experiment.** An unsigned helper built by `swiftc` runs fine (the sck helper does); Speech needs no TCC prompt for file input; Foundation Models from a CLI works (every bridge above is one), with the background rate-limit caveat.

## Fit with the provider and slot systems

### The model layer (`providers/`)

- The seam is `ClaudeClient` (`stream`, `review`, `prewarm`) picked by the `provider:` prefix in `providers/router.ts`. `PROVIDER_IDS` is `['anthropic','openai','fireworks']`; `keys.ts` assumes every provider is a key plus a model-list call.
- An `apple` provider is **keyless**. `providerInfo` needs one branch: `connected` = the helper reports `.available`, `source: 'device'` (a new `ProviderInfo.source` value, or `null` with a `hint`), `models: [{ id: 'apple:on-device', label: 'Apple on-device', hint: 'Private', contextWindow: 4096 }]`, `error` = the availability reason as a sentence ("Turn on Apple Intelligence in System Settings › Apple Intelligence & Siri", "This Mac can't run Apple Intelligence", "Apple Intelligence is still downloading"). `priceOf` returns `{0,0,…}` so Usage counts tokens at $0 rather than "—". Settings › Providers shows a status pill instead of a key field for this row.
- **`review()` fits.** It is exactly `system + user + JSON schema → object`, which is guided generation. The helper takes `{system, user, schema, maxTokens}` and answers `{json}` or `{error}`. The TypeScript side converts the JSON schema to the helper's `DynamicGenerationSchema` subset (object, string, enum, number, integer, boolean, array of those; anything else is refused at build time with a clear error so it never reaches the model).
- **`stream()` does not fit on the 3B model.** A Bot turn sends a long system prompt, the transcript, and tens of tool schemas; 4096 shared tokens are gone before the first reply. The provider should answer `stream()` with a synthesized message of one sentence ("Apple on-device can only run small tasks; pick it for Small tasks, not as a Bot's model") rather than pretend. The Model dropdown hides `apple:*` from Bot pickers and offers it only where small tasks are chosen (below).
- **`prewarm`**: no-op, like the other non-Anthropic providers.

### Which jobs it is for ("tiers")

Boathouse has no formal tiers. It has roles, each a model string: the Bot model (`Settings.model`, per-Bot override), the reviewer model (`Settings.reviewerModel`, default Haiku), the activity narrator (`activity.model`, falling back to the reviewer on Anthropic or `gpt-5-nano` on OpenAI), and the spoken-turn fast model (`voiceRoute.ts` per provider). Every small task on `build` goes through `ctx.claude.review()` with `reviewerModel`:

| Caller | Input size | On-device fit |
|---|---|---|
| `plugins/activity` narrator line | ≤ 6k chars (~1.5k tokens), tiny schema | Yes. The ideal job: many calls, zero stakes, latency hidden. |
| `plugins/agents/botid` role name and Bot suggestions | small | Yes (classification + a short phrase). |
| `plugins/crew/router` picks | small | Yes (classification). |
| `plugins/core/ctxindex` item summaries | up to 12k chars | Only with input cut to ~8k chars; still one of the best fits (private file contents never leave the Mac). |
| `plugins/meetings/summarize` | whole transcripts | No at 4k; would need map-reduce chunking (TN3193's pattern). Later, or on macOS 27. |
| `approvals.ts` auto-review | medium | **Keep on Haiku.** A 3B model should not be the thing that decides an approval, even though a bad answer fails closed. |
| Chat titles | none today | Not implemented anywhere on `build`; when added it is `review()`-shaped and goes to the same small-task model. |
| Memory | none today | OptMem's tools do not call a model on `build`; a future consolidation step would be `review()`-shaped. |
| Offline Bot fallback | a turn | Not on the 3B model; see Phase 3. |

Proposal: one new Advanced setting, **"Small tasks"** (`Settings.taskModel`, `''` = same as the reviewer model), read through `ctx.settings.taskModel()`, used by narrator, botid, crew router, ctxindex and meetings. Approvals stay on `reviewerModel`. That is one setting and five call sites, and it is the only place `apple:on-device` can be chosen.

### The `transcriber` slot

`transcriber:apple` is a third provision in the `voice` plugin next to `local` and `openai`, resolved through `ctx.slots.get('transcriber')` by `voice` (dictation) and `meetings` (chunks). It passes `transcriberContract`. `status` reports "Needs a Mac on macOS 26 or later" off-platform (server slots carry OS limits in `status`, per the slots spec) and "Needs Xcode or the Command Line Tools to build the speech helper" when neither the binary nor `/usr/bin/swiftc` exists. `SLOT_DEFAULTS.transcriber` stays `local` for now so nothing changes for anyone; the owner picks Apple in Settings › Capabilities. Once it has run for a while, flipping the default to `apple` is a one-word change.

### iOS

The iOS plan (`2026-10-21-ios-app-design.md`, on the `plugin-hooks` branch) is a SwiftUI client, iOS 17 minimum, free-team sideload, server reached over Tailscale, and voice in v2. On the phone:

- **Dictation** with `SpeechTranscriber` locally, sending text to the server. No audio over Tailscale, works for drafting while offline. Needs iOS 26 at runtime (guard with `#available`; the app's minimum can stay 17). Requires `NSMicrophoneUsageDescription` only; no developer-program entitlement.
- **Foundation Models on the phone** needs iOS 26 and an iPhone 15 Pro or newer. Possible uses are thin: the server owns every Bot turn and approval, pushes are a fixed ping with nothing to summarize, and "never fake a decision" rules out an offline local Bot. Not worth a line of code in v1 or v2.
- **Private Cloud Compute** is out: entitlement plus a developer account.

So the iOS angle is: dictation via `SpeechTranscriber` when voice lands in v2, and nothing else.

## Recommendation

1. **Ship `transcriber:apple`** (built and verified below). It is faster and more accurate than the whisper.cpp small model, needs no install, and costs nothing. Recommend it in Settings › Voice copy on Macs; flip the default after a week of use.
2. **Turn Apple Intelligence on** (owner action, ~7 GB) and then build **Phase 2**: an `apple` model provider that implements `review()` only, plus the "Small tasks" setting. First measure two things with the helper before wiring call sites: latency for a narrator-sized prompt, and whether a headless helper hits `rateLimited` on battery.
3. **Do not run Bot turns on the 3B model.** Revisit after the Mac is on macOS 27 (8k window, better tool calling, `fm` for quick experiments).
4. **Skip the third-party OpenAI bridges**, except as a throwaway experiment through `fireworks.ts` with a base URL.

## Implementation plan

**Phase 1 (this branch): research + `transcriber:apple`.** Files: `packages/server/native/speech/main.swift` (helper: file + locale in, `{"text"}` or `{"error"}` out, asset install on demand), `packages/server/src/plugins/voice/apple.ts` (provision, `status`, compile-on-first-use into `<data>/bin/boathouse-speech` with `/usr/bin/swiftc`, ffmpeg conversion for webm/ogg reusing `findFfmpeg`, 2-letter language → locale), `apple.test.ts` (contract factory, status mapping, ffmpeg path, helper error, single compile), one line in `voice/index.ts` `provides`. No protocol, UI or default change: Settings › Capabilities lists it from the registry.

**Phase 2 (after Apple Intelligence is on): small tasks on-device.** About 12 files, ~600 lines with tests.
- `packages/server/native/fm/main.swift`: `{"op":"status"}` → `{available, reason, contextSize}`; `{"op":"generate", system, user, schema?, maxTokens}` → `{json}` | `{text}` | `{error, kind: 'context' | 'guardrail' | 'rate_limited' | 'unavailable'}`. Uses `tokenCount` to refuse before sending, `DynamicGenerationSchema` for `schema`, `GenerationOptions(maximumResponseTokens:)` as a runaway guard only.
- `providers/apple.ts`: `ClaudeClient` with `review()` through the helper (JSON schema → helper schema subset), `stream()` returning the one-sentence message, `listApple()` from `status`.
- `protocol`: `PROVIDER_IDS += 'apple'`, `ProviderInfo.source` gains `'device'`, `Settings.taskModel`.
- `providers/keys.ts`: keyless branch for `apple`; `models.ts`: label, hint, `priceOf` zero; `router.ts`: pick `apple`.
- `settings.ts`: `taskModel()`; call sites: `plugins/activity/index.ts`, `plugins/agents/botid.ts`, `plugins/crew/router.ts`, `plugins/core/ctxindex.ts` (cut input to ~8k chars when the provider is `apple`), `plugins/meetings/summarize.ts` (chunk or refuse with a sentence when `apple`).
- Desktop: Providers row for Apple shows a status pill and no key field; "Small tasks" dropdown under Model (Advanced); Bot model pickers filter out `apple:*`.
- Tests: fake helper (`execFile` dependency) for every path; schema-subset conversion unit tests; narrator and botid on `apple` with the fake; `/api/providers` shape for the keyless row. Manual: measure latency and rate limiting; note the numbers in this spec.

**Phase 3 (optional, only if wanted): long-lived helper.** JSON lines over stdio with snapshot streaming and tool round-trips; a tool-less offline Bot fallback that trims history to fit and shows "Offline: answering with the on-device model, no tools" as a notice. Revisit on macOS 27.

## Risks and open questions

- **Background rate limiting.** A headless helper on battery may be budgeted. Mitigations if it bites: run small tasks only when on power (`pmset -g batt`), batch narrator calls, or accept deterministic labels on battery. Measure first.
- **Guardrail refusals** on owner text: treat as "no result", keep the deterministic fallback every small-task caller already has.
- **4k window**: every Phase 2 caller needs an input cap; `tokenCount` makes the cap exact.
- **Owner's Mac state**: Apple Intelligence off today; macOS 27 not installed. Both are owner decisions; the provider's `status` must say so in one sentence, never fail silently.
- **Audio format**: dictation and meetings record WebM/Opus; the Apple path needs ffmpeg for those until the recorder switches to `audio/mp4` (to verify in Electron).
- **Non-Mac servers**: both engines are macOS-only; `status` says "Needs a Mac on macOS 26 or later" and the slot/provider is simply not chosen there.

## Decided by Claude (owner may override)

- Speech first, language model second, bridges never. Per-request helper processes, not a daemon, until streaming or tools are needed.
- A separate "Small tasks" model setting rather than reusing `reviewerModel`, so approvals never run on the 3B model.
- `apple:*` is not offered as a Bot model.
- `SLOT_DEFAULTS.transcriber` stays `local` in this phase.

## Left to the builder (Phase 2)

The exact helper JSON field names, the `DynamicGenerationSchema` subset converter's error wording, and where the "Small tasks" row sits in Settings within the existing tokens.

## Appendix: probes used (Swift, run with `swiftc -O` on this Mac)

Foundation Models availability (prints `UNAVAILABLE: appleIntelligenceNotEnabled` here today):

```swift
import FoundationModels
let m = SystemLanguageModel.default
switch m.availability {
case .available: print("AVAILABLE")
case .unavailable(let r): print("UNAVAILABLE: \(r)")
}
print("contextSize:", m.contextSize)
```

Speech (the shape the Phase 1 helper is built from; `sample.wav` of 7.8 s took 1.67 s cold, 0.43 s warm as m4a):

```swift
import Speech, AVFoundation
let t = SpeechTranscriber(locale: Locale(identifier: "en_US"), transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
if let req = try await AssetInventory.assetInstallationRequest(supporting: [t]) { try await req.downloadAndInstall() }
let analyzer = SpeechAnalyzer(modules: [t])
let file = try AVAudioFile(forReading: URL(fileURLWithPath: CommandLine.arguments[1]))
let collector = Task { var s = ""; for try await r in t.results where r.isFinal { s += String(r.text.characters) }; return s }
if let last = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: last) } else { await analyzer.cancelAndFinishNow() }
print(try await collector.value)
```

## Sources

- Apple, TN3193 "Managing the on-device foundation model's context window" (4096 tokens, what counts, `tokenCount`, 3–5 tools): https://developer.apple.com/documentation/technotes/tn3193-managing-the-on-device-foundation-model-s-context-window
- Apple, WWDC26 session 241 "What's new in the Foundation Models framework" (rebuilt model, `contextSize` 8192, PCC 32k, `LanguageModel` protocol, `fm`, Python SDK): https://developer.apple.com/videos/play/wwdc2026/241/
- Apple, WWDC26 session 339 "Bring an LLM provider to the Foundation Models framework": https://developer.apple.com/videos/play/wwdc2026/339/
- InfoQ on the 26.4 `contextSize` / `tokenCount` additions: https://infoq.com/news/2026/03/apple-foundation-models-context
- Apple developer forums on background rate limiting: https://developer.apple.com/forums/thread/789788 and https://developer.apple.com/forums/thread/791086
- Apple Intelligence requirements (M1 or later, ~7 GB): https://support.apple.com/121115
- Apple Intelligence Foundation Language Models Tech Report 2025 (~3B model, task fit, evals): https://arxiv.org/pdf/2507.13575
- Bridges: https://github.com/gety-ai/apple-on-device-openai , https://pypi.org/project/macafm/ , https://betterstack.com/community/guides/ai/apfel-device-llm/ , https://github.com/ZPVIP/apple-to-openai
- FoundationModelsUtilities and open-source status: https://blakecrosley.com/blog/foundation-models-open-source ; tool calling mode: https://blakecrosley.com/blog/foundation-models-tool-calling-ios-27
- SpeechAnalyzer benchmarks: https://www.gigazine.net/gsc_news/en/20260714-apple-speech-analyzer-benchmark/ (Inscribe, M2 Pro, LibriSpeech) and https://www.gigazine.net/gsc_news/en/20250619-apple-speech-analyzer (MacStories speed test)
