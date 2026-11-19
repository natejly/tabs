# Voice engines: local whisper.cpp, OpenAI Realtime talk mode, fast models for every provider

Branch `voice-engines` off `origin/build`. Three slices run by separate workers in this worktree. Each slice owns its files;
the contracts below are fixed so slices can proceed in parallel. Workers do NOT commit.

## Existing shape (read these first)

- `packages/server/src/plugins/voice/*` – the voice plugin: `index.ts` (routes `/api/voice`, `/transcribe`, `/speak`),
  `transcriber.ts` (OpenAI `Transcriber` for the `transcriber` slot), `speech.ts` (OpenAI TTS), `errors.ts`, `key.ts`, `limit.ts`.
- `packages/server/src/slots.ts` – capability slots. `Transcriber` interface (`partial?`, `transcribe`). `Slots.get` throws `SlotError`.
  Server-slot provisions can give a `status(ctx)` so readiness is per provider.
- `packages/server/src/plugins/builtin.ts` – `SLOT_DEFAULTS.transcriber`.
- `packages/server/src/voiceRoute.ts` – `FAST` table (anthropic, openai) used by `routeVoiceModel`; `loop.ts:250` calls it.
- `packages/server/src/plugins/computer/display.ts` `displayUpgrades` – THE pattern for an authenticated WebSocket upgrade
  (bearer subprotocol, origin check, `WebSocketServer({ noServer: true })`). Plugins register via `upgrades(ctx)` in the manifest.
- Desktop: `packages/desktop/src/renderer/src/components/TalkProvider.tsx` (`openCall`: mic → VAD → STT → send; reply → chunks → speech),
  `lib/talk/*` (pure, tested: `machine.ts` reducer with the `pending` approval gate, `filler.ts`, `queue.ts`, `bargein.ts`, `stt.ts`, `vad.ts`, `wav.ts`),
  `lib/screen.ts` (`wsUrl`, `bearerProtocol`), `pages/SettingsVoice.tsx`, `main/voice.ts` (`validateVoicePatch`), `api.ts` (`voiceInfo`, `transcribe`, `speakBlob`, `setCapability`).
- Protocol: `packages/protocol/src/index.ts` `VoiceSettings`, `DEFAULT_VOICE_SETTINGS`.
- Renderer CSP `connect-src` is the Boathouse server only (`ws://127.0.0.1:4000` allowed). The renderer can NOT reach api.openai.com: Realtime is relayed by the server.
- Tests: node:test via tsx. Server: `pnpm --filter @boathouse/server exec tsx --test <file>`; desktop: `pnpm --filter @boathouse/desktop exec tsx --tsconfig tsconfig.web.json --test <file>`.
  Typecheck: `pnpm --filter @boathouse/<pkg> typecheck`. Run ONE test file at a time.
- Ponytail rules apply: shortest working diff, reuse what is there, no speculative abstractions, one small test per non-trivial piece.

## Contract 1: `GET /api/voice` (slice A owns; slice C consumes). Put the types in protocol (slice C adds them; A mirrors the shape).

```ts
export interface LocalWhisperStatus {
  binary: string | null          // whisper-cli path, null = not installed
  brew: boolean                  // Homebrew found (install button possible)
  model: string                  // chosen model id, default 'base.en'
  ready: boolean                 // binary && chosen model file present
  models: { id: string; label: string; mb: number; ready: boolean }[]  // tiny.en, base.en, small.en, medium.en, large-v3-turbo
  installing?: boolean
  download?: { model: string; received: number; total: number | null }
  error?: string                 // last install/download failure, plain sentence
}
export interface VoiceInfo {
  dictation: { available: boolean; reason?: 'no_key' | 'not_installed' }
  openaiVoices: string[]         // [] without a key (unchanged)
  transcriber: { chosen: string; effective?: string; openaiReady: boolean }  // chosen = settings/default ('local' | 'openai'); effective = what transcribe() will use now
  local: LocalWhisperStatus
  realtime: { available: boolean }  // OpenAI key present (slice B adds this one field)
}
```
Extra routes (slice A): `GET /api/voice/local` → `LocalWhisperStatus` (poll while installing/downloading);
`POST /api/voice/local/install` → 202 `{ ok: true }` | 409 already running | 400 no Homebrew;
`PUT /api/voice/local/model` body `{ model }` → `LocalWhisperStatus` (persists choice, starts the download if the file is missing; 400 unknown model).
Switching engine uses the existing `PUT /api/capabilities/transcriber` `{ provider: 'local' | 'openai' }`.

## Contract 2: Realtime relay WebSocket (slice B owns; slice C consumes)

Path `/api/voice/realtime?voice=<openai voice>&silence=<300..2000>`; auth is the `bearer.<token>` subprotocol exactly like the display socket (token never in the URL). 
Close 1008 "no key" when there is no OpenAI key; 1011 when upstream fails. Server opens `wss://api.openai.com/v1/realtime?model=gpt-realtime` with the real key (header auth) and sends ONE locked `session.update`:
```
{ type: 'session.update', session: { type: 'realtime', output_modalities: ['audio'], instructions: SPEAK_INSTRUCTIONS,
  audio: { input: { format: { type: 'audio/pcm', rate: 24000 }, transcription: { model: 'gpt-4o-mini-transcribe' },
                    turn_detection: { type: 'server_vad', create_response: false, interrupt_response: true, silence_duration_ms: <silence> } },
           output: { format: { type: 'audio/pcm', rate: 24000 }, voice: <voice> } } } }
```
`create_response: false` is the safety core: the realtime model never answers the owner. It only transcribes, and speaks text the server hands it.
Client → server JSON (anything else is dropped, never forwarded; in particular `session.update` and `response.create`):
- `{ type: 'input_audio_buffer.append', audio: <base64 pcm16 mono 24k> }`, `{ type: 'input_audio_buffer.clear' }`, `{ type: 'response.cancel' }` → forwarded as-is.
- `{ type: 'speak', text }` → server sends `{ type: 'response.create', response: { conversation: 'none', output_modalities: ['audio'], instructions: 'Read the user message aloud exactly as written, word for word. Add nothing, skip nothing, answer nothing.', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }] } }`. `text` max 4000 chars, same `allowSpeak` rate limit as `/speak`.
Server → client: every upstream event verbatim (the client uses `input_audio_buffer.speech_started`, `conversation.item.input_audio_transcription.delta|completed` (`transcript`), `response.output_audio.delta` (`delta` base64 pcm16 24k; also accept the old name `response.audio.delta`), `response.done`, `error`), plus `{ type: 'relay.ready' }` once upstream answered `session.updated`, and `{ type: 'relay.error', message }` (plain sentence, never the key or an upstream body).
One speak at a time (the client's speech queue is sequential): the client treats the next `response.done` as the end of its current speak.

## Contract 3: `VoiceSettings` (slice C owns)

`talkMode: 'standard' | 'realtime'` (default `'standard'`), validated in `main/voice.ts`. Realtime is only used when `talkMode === 'realtime'` and `voiceInfo().realtime.available`; otherwise the standard call runs.

---

## Slice A (server): local whisper.cpp transcriber

Files: NEW `packages/server/src/plugins/voice/whisper.ts`, NEW `whisper.test.ts` (same dir), EDIT `voice/index.ts`, EDIT `plugins/builtin.ts` (`transcriber: 'local'`), EDIT `plugins/meetings/slots.ts` (3 lines: use the fallback helper), EDIT `src/voice.test.ts` only where the new default breaks it.

1. `whisper.ts`
   - `MODELS`: `tiny.en` 75 MB, `base.en` 142 MB, `small.en` 466 MB, `medium.en` 1500 MB, `large-v3-turbo` 1600 MB. URL `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-<id>.bin`. Files live in `path.join(ctx.cfg.dataRoot, 'whisper')`.
   - Chosen model: `kvGet/kvSet(ctx.db, 'voice.whisperModel')` (see `db.ts`), default `base.en`.
   - `findBinary()`: first of `whisper-cli`, `whisper-cpp` found via PATH or `/opt/homebrew/bin`, `/usr/local/bin` (`fs.accessSync` X_OK). `findBrew()` same dirs. `findFfmpeg()` same. Cache per process; re-check after an install.
   - `installWhisper(ctx)`: spawn `brew install whisper-cpp` (inherit nothing, collect stderr tail for the error sentence), module-level `installing` flag, resolves when done; refuse a second concurrent run.
   - `downloadModel(ctx, id)`: `fetch` (injectable via `Deps.fetch`) the URL to `<file>.part` streaming, track `{ model, received, total }` in module state, rename on success, delete `.part` on failure. One download at a time.
   - `localStatus(ctx): LocalWhisperStatus`.
   - `whisperTranscriber(ctx, deps): Transcriber`: write bytes to a temp file under `os.tmpdir()`; mime `audio/wav|ogg|mpeg|flac` is passed straight, `audio/webm|mp4` go through `ffmpeg -y -i in -ar 16000 -ac 1 -f wav out` (no ffmpeg → `VoiceError(502,'provider', 'Local dictation needs ffmpeg for this audio format. brew install ffmpeg')`). Run `whisper-cli -m <model> -f <file> -nt -np -l <language ?? 'en'> -t 4` (`execFile`, injectable `deps.execFile`, timeout 60 s, maxBuffer 1 MB); output = stdout lines joined, whitespace-collapsed, trimmed. `partial()` = same with `-bo 1 -bs 1` (greedy, faster). Not installed/model missing → `VoiceError(503, 'no_key', 'Local dictation is not set up. Install whisper.cpp in Settings > Voice.')` (the route already maps `no_key` to 503). Always unlink temp files.
   - Provision: `{ slot: 'transcriber', id: 'local', label: 'Local (whisper.cpp)', description: 'Runs on this computer. No key, works offline.', impl: (ctx) => whisperTranscriber(ctx, deps), status: (ctx) => ready | { state: 'needs_connection', hint: 'Install whisper.cpp in Settings > Voice' | 'Download the model in Settings > Voice' } }`.
2. `index.ts`
   - `provides: [local, openai]`. `transcriberFor(ctx)`: `ctx.slots.get('transcriber')`; on `SlotError`, when `ctx.settings.get().capabilities.transcriber` is unset (the owner never chose) and `getOpenAiKey(ctx)` exists, return `openAiFor(ctx, deps)` (export this helper; meetings/slots.ts uses it instead of `ctx.slots.get` so meetings keep working for an owner with only a key). Plugin `status`: ready when `transcriberFor` resolves, else needs_connection with the slot hint.
   - `GET /api/voice` returns Contract 1 (`realtime.available` = key present; slice B may touch the same line, keep it one expression). `/transcribe` uses `transcriberFor`.
   - New routes from Contract 1. Audit `voice.local_install`, `voice.local_model`.
3. `builtin.ts`: `transcriber: 'local'`.
4. Tests (`whisper.test.ts`, fakes only, never spawns brew or downloads): args built for wav vs webm (ffmpeg step), stdout parsing, 503 when no binary, status hints, download progress + rename with a fake fetch stream, `PUT /model` rejects unknown ids, fallback to OpenAI when local is not set up and the owner never chose, `GET /api/voice` shape. Fix `voice.test.ts` expectations that the new default breaks (keep the test intent: with an OpenAI key and no whisper, dictation is available via the fallback).
5. Run: `whisper.test.ts`, then `src/voice.test.ts`, then `src/meetings.test.ts`, then `pnpm --filter @boathouse/server typecheck`.

## Slice B (server): OpenAI Realtime relay + fast models for every provider

Files: NEW `packages/server/src/plugins/voice/realtime.ts`, NEW `realtime.test.ts`, EDIT `voice/index.ts` (ONLY: `upgrades: (ctx) => realtimeUpgrades(ctx, deps)` and the `realtime: { available }` field of `GET /api/voice`; slice A edits this file at the same time, so re-read it right before each edit and keep edits to those two spots), EDIT `src/voiceRoute.ts`, `src/voiceRoute.test.ts`, `src/loop.ts` (one line), `src/providers/keys.ts` (export `cachedModels(p): string[] | undefined`).

1. `realtime.ts` implements Contract 2. Copy the auth/origin/refuse pattern from `displayUpgrades`. Upstream client: `import WebSocket from 'ws'`, injectable `deps.connect?(url, headers) => WebSocket-like` for tests. Buffer client messages until `relay.ready`. Close both sides on either close; ping/idle like display.ts (idle 10 min). Audit `voice.realtime` `{ ms, speaks }` on close. Never log or forward the key; `relay.error` text comes from `upstreamError`-style plain sentences.
2. `voiceRoute.ts`: `FAST` gains `fireworks: 'fireworks:accounts/fireworks/models/llama-v3p1-8b-instruct'`. `routeVoiceModel` gains optional `known?: string[]` (the provider's listed model ids from the keys cache): when given and non-empty and it lacks the fast model, return `same` (never route to a model the account cannot run). `keys.ts` exports `cachedModels(p)` reading the existing `cache` map (ids only, undefined when not cached). `loop.ts:250` passes `known: cachedModels(providerOf(botModel))`.
3. Tests: `realtime.test.ts` with a fake upstream (an EventEmitter with `send/close/readyState`) and the relay function factored so the test does not need a real socket: locked session.update sent first; client `speak` → verbatim `response.create` with `conversation: 'none'`; client `session.update`/`response.create` never reach upstream; `input_audio_buffer.append`/`response.cancel` forwarded; upstream events forwarded verbatim; `relay.ready` after `session.updated`; no key → 1008. `voiceRoute.test.ts`: fireworks routes fast; `known` without the fast model stays put.
4. Run: `realtime.test.ts`, `src/voiceRoute.test.ts`, `src/voice.test.ts`, `src/loop.test.ts`, then `pnpm --filter @boathouse/server typecheck`.

## Slice C (protocol + desktop): Realtime call, Settings › Voice

Files: EDIT `packages/protocol/src/index.ts` (`talkMode`, `LocalWhisperStatus`, `VoiceInfo`, `WHISPER_MODEL_IDS` optional), EDIT `desktop/src/main/voice.ts`, EDIT `renderer/src/api.ts` (use the protocol `VoiceInfo`; add `voiceLocal()`, `installWhisper()`, `setWhisperModel()`), NEW `renderer/src/lib/talk/realtime.ts` (pure, testable), NEW `renderer/src/lib/talk/pcm.ts` (float32 → pcm16 base64, base64 pcm16 → Float32Array), EDIT `TalkProvider.tsx`, EDIT `pages/SettingsVoice.tsx`, EDIT `test/voice.test.ts`, NEW `test/realtime.test.ts`, EDIT `lib/mock.ts` if `mockVoice` needs `talkMode`.

1. Protocol: Contract 1 types + `VoiceSettings.talkMode` (default `'standard'`). `main/voice.ts` validates it.
2. `lib/talk/realtime.ts`: `createRealtimeLink({ send(json: object): void; onSpeechStart(): void; onPartial(text): void; onFinal(text): void; onAudio(pcm: Float32Array): void; onSpeakDone(): void; onError(msg): void })` with `handle(event: unknown)` for incoming JSON (names from Contract 2, both audio delta names), `appendAudio(pcm: Float32Array)` (encodes pcm16 base64, sends `input_audio_buffer.append`), `speak(text)`, `cancel()` (sends `response.cancel` and `input_audio_buffer.clear` is NOT sent; cancel also sets a flag so the pending speak resolves). Pure: no WebSocket, no DOM.
3. `TalkProvider.tsx`: when `settings.talkMode === 'realtime' && info?.realtime.available`, `openCall` swaps three seams and nothing else:
   - mic: `AudioContext({ sampleRate: 24000 })`, ScriptProcessor frames → `link.appendAudio` and `barge.frame(rms)` (keep `createBargeIn` for ducking; `cut` → `dispatch speechStart ttsPlaying:true` as today). No `createSegmenter`, no `createTurnStt`, no `/transcribe` calls.
   - turn end: `onFinal(text)` → `markLat('transcript'); dispatch({ type: 'utterance', text })`; `onSpeechStart` while `state.ttsPlaying` → treat as barge (same as today's cut path). `onPartial` only updates a local `latest` (no UI needed).
   - speech: `queue.speak` → `link.speak(text)` and await `onSpeakDone`/abort; audio deltas are scheduled on the same AudioContext (AudioBufferSource chain, keep a `playhead` time); abort/stopSpeech → `link.cancel()` and stop the scheduled sources. Keep `prefetch` undefined.
   - socket: `new WebSocket(wsUrl('/api/voice/realtime?voice=..&silence=..'), [bearerProtocol(token)])` using `lib/screen.ts` helpers and the connection from `api.ts`; `relay.error`/close → toast + end the call.
   - UNCHANGED and shared: `talkReduce` (so the `pending` approval gate still pauses utterances), `createFillerScheduler` (fillers still never describe a write and never run while an approval is open), `createSpeechQueue`, `createReplyAdapter`, `createSentenceChunker`, `heard` bookkeeping, `api.sendPrompt(... voice)`. The Bot's loop still runs every turn, so tool calls go through the same approval gate; the Realtime model only transcribes and reads the Bot's text aloud.
   - Prefer a small internal split (e.g. `inputs`/`speaker` objects chosen by mode) over duplicating `openCall`.
4. `SettingsVoice.tsx`:
   - Status line: "Talk mode: Ready" when `dictation.available`; otherwise the reason ("needs whisper.cpp or an OpenAI key").
   - "Transcription" select: Local (whisper.cpp) / OpenAI → `api.setCapability('transcriber', id)`; options disabled with a hint when not ready (reuse `lib/capabilities.ts` helpers if they fit, else a plain disabled option).
   - Local block: not installed + brew → "Install with Homebrew" button (POST, then poll `GET /api/voice/local` every 1 s until `installing` is false); not installed, no brew → hint with `brew install whisper-cpp`; installed → "Model size" select over `local.models` (label + MB, "downloaded" marker) → `PUT /api/voice/local/model`; while `download` is present show a `<progress>` with received/total and keep polling. Show `error` as the Field error.
   - "Talk mode engine" select: Standard / OpenAI Realtime; Realtime option disabled without a key (hint: "Needs an OpenAI key"). Hint under Realtime: "Audio streams to OpenAI both ways. Lower latency. Tool calls still ask on screen."
   - Everything is a select (owner rule: known option sets are selects).
5. Tests: `test/voice.test.ts` add `talkMode` accepts standard/realtime only; NEW `test/realtime.test.ts`: event translation (speech_started, transcription completed → onFinal, both audio delta names decode to Float32, response.done → onSpeakDone, error → onError), `appendAudio` encodes pcm16 base64 correctly for a known sample, `cancel` sends response.cancel and resolves the pending speak.
6. Run: `test/voice.test.ts`, `test/realtime.test.ts`, `test/talk.test.ts`, `test/talkfast.test.ts`, then `pnpm --filter @boathouse/protocol typecheck` and `pnpm --filter @boathouse/desktop typecheck`.
