# Voice: Dictation, Quick Entry, Talk Mode

Status: design, 2026-10-22. Boathouse and Claude Desktop both ship dictation and a global quick-entry (`docs/reverse-engineering/boathouse/findings/renderer.md` §Voice and §Settings "Microphone"; `claude-desktop/findings/native.md` Info.plist `Microphone`/`SpeechRecognition`, `Dictation*`). This fills out the `voice` plugin stub in `packages/server/src/plugins/voice/index.ts`.

Size: medium-large, about 25 files and 2.5-3.5k lines including tests (server ~500, desktop main ~600, renderer ~900, tests ~700-900). Three sonnet-sized tasks: server, desktop main (+ protocol types), renderer. Hard parts: no packaging config exists yet, no renderer component harness (so renderer tests are pure logic), and the soft coupling to providers/apps.

## Why

Typing a thought to a Bot is slower than saying it, and the Bot should be one keystroke away from anywhere on the Mac. The owner should press a key, speak or type, and move on, without thinking about engines or keys.

## Goals

- **Quick entry.** A global shortcut (default `⌥Space`, configurable) opens a small floating window: a Bot picker, one text field, a mic. Enter sends and hides. The owner never needs the main window.
- **Dictation.** A mic button in the Composer. Click to start and click to stop, or press and hold. The transcript is inserted into the text field, never auto-sent.
- **Talk mode.** An optional speaker toggle: the Bot's replies are read aloud. Local `say` by default (free, private); OpenAI voices when a key exists and the owner picks them.
- **Microphone permission flow** that explains itself and recovers from a "No".
- **One server transcription path**: OpenAI `gpt-4o-transcribe` (fallback `whisper-1`) using the key the providers work stores. No key, no dictation, and a clear one-line hint.
- **`voice` plugin** gets a real `status()` and routes. Everything else is desktop.

## Non-goals

- On-device speech recognition (SFSpeechRecognizer, Swift helper, whisper.cpp). Too heavy; revisit if owners want offline dictation.
- Voice calls, phone calls, meeting join, wake word, hands-free "always listening" loop (Boathouse's `sand_voice_call`).
- Voice-message attachments stored in the transcript. Audio is transcribed and thrown away.
- Per-Bot voices (Boathouse's `setBoathouseAgentVoice`). One voice setting per device.
- Windows/Linux. The shortcut and `say` paths are macOS; other platforms hide the TTS-local engine and still get dictation if `MediaRecorder` works.

## Anti-goals

- Anything that records without the owner's hand on a control. The mic is live only while a visible recording UI is up, and every exit path stops the tracks (the macOS orange dot must go away).
- Audio or transcripts in logs, the audit log, the database, or the Bot's context beyond the text the owner then sends.
- The OpenAI key reaching the renderer or the daemon. Audio goes renderer to our server to OpenAI.
- Auto-sending a transcript. A mis-heard "send the $5,000" must be readable before it goes.
- Talk mode reading out routines, proactive messages, or other Bots' turns the owner didn't start.

## Design

### Server: `voice` plugin (`plugins/voice/index.ts`, plus `transcribe.ts`)

Capability slots (`2026-10-22-capability-slots-design.md`, implemented): `transcribe.ts` is the `transcriber:openai` provision on the `voice` manifest (`provides: [{slot:'transcriber', id:'openai', label, impl, status}]`), and `voice` also has `consumes: ['transcriber']`. TTS (`/speak`, `say`) is not a slot (spec "Left out on purpose"; one implementation, renderer-driven) and is untouched.

- Still `tools: []`, `suggestable: false` (the Bot never sees it). `defaultEnabled: true` (it was false only because it was a stub). No collections, no schema: nothing is stored server-side.
- Provision `status` (the `transcriber:openai` provider's readiness): `ready` when `getOpenAiKey(ctx)` returns a key, else `needs_connection`. `voice`'s own `status(ctx)` for dictation comes from `ctx.slots.status('transcriber')`, so it follows whichever transcriber is chosen (the provider's hint reads through; the Voice settings line shows it). `getOpenAiKey` lives in `plugins/voice/key.ts` and is the only seam: today it returns `process.env.OPENAI_API_KEY`; when swarm/providers merges it becomes `resolveKey(ctx, 'openai')` (one-line change, listed in the merge notes). The builder does not wait for providers. The provision status describes dictation and OpenAI voices; local `say` works regardless.
- `routes(app, ctx)`, behind owner auth like all plugin routes:
  - `GET /api/voice` returns `{dictation: {available: boolean, reason?: 'no_key'}, openaiVoices: string[]}`. `openaiVoices` is a static list (`alloy`, `ash`, `coral`, `echo`, `fable`, `nova`, `onyx`, `sage`, `shimmer`), empty without a key.
  - `POST /api/voice/transcribe`. Body is the raw audio; `Content-Type` one of `audio/webm`, `audio/mp4`, `audio/ogg`, `audio/wav`. Returns `{text}`.
    - Limits: 10 MB body (about 2 min of Opus is under 1 MB, so this is generous), 30 requests/min. Both are local to the voice routes, not global middleware: Hono's `bodyLimit` (`hono/body-limit`, `maxSize: 10*1024*1024`, `onError` -> 413, rejects on `Content-Length` and while streaming, before buffering) on `/transcribe`, and a ~15-line in-memory sliding-window limiter in `plugins/voice/limit.ts` (injectable clock) shared by `/transcribe` and `/speak`. Errors: `503 {error:'no_key', message}`, `413`, `415`, `429`, `502 {error:'provider', message}` with a plain sentence ("OpenAI said the key is out of credit"). Never echo the key or upstream bodies verbatim.
    - Calls `ctx.slots.get('transcriber').transcribe({bytes, mime}, { fast })` (a `SlotError` maps to `503 {error:'no_key'|'provider_unavailable', message}`). The `fast?: boolean` option exists on the slot so a caller can prefer speed (the mini model); dictation passes nothing. The `openai` provider forwards multipart (`file`, `model=gpt-4o-transcribe`, `response_format=json`) to `https://api.openai.com/v1/audio/transcriptions`. On 400/404 "model not found/no access" it retries once with `whisper-1`, and remembers the fallback in memory for the process lifetime.
    - Trims the result; empty text returns `{text: ''}` (the UI says "Didn't catch that").
    - The `fetch` is injected (`makeVoice({fetch})`, passed to the provision) so tests never touch the network. The `whisper-1` fallback stays inside the provider.
  - `POST /api/voice/speak` `{text (≤ 4000 chars), voice}` returns `audio/mpeg`, streamed from OpenAI `v1/audio/speech` (`gpt-4o-mini-tts`, `mp3`). Same limits and error shape. Only used when the owner picked the OpenAI engine.
- Audit: one line per call, `voice.transcribe {bytes, ms, ok}` / `voice.speak {chars, ms, ok}`. No text, no audio.

### Desktop main (`packages/desktop/src/main/voice.ts`, `quick-entry.ts`)

- **Local settings** (`local-settings.ts`, per device, 0600 like the rest): `voice: {shortcut: string, talk: boolean, engine: 'local' | 'openai', sayVoice?: string, openaiVoice: string}`. Defaults: `{shortcut:'Alt+Space', talk:false, engine:'local', openaiVoice:'alloy'}`. `engine:'openai'` without a key quietly behaves as `local`.
- **Quick-entry window.** A second `BrowserWindow`, created lazily and kept hidden afterward for instant open: 560x132, frameless, `alwaysOnTop: 'floating'`, `skipTaskbar`, `visibleOnAllWorkspaces`, vibrancy `under-window`, same `webPreferences` as the main window (sandbox, context isolation, preload) and same `lockDownSession`/window-open/navigation locks. It loads the same renderer file/dev URL at `#/quick` (so the CSP applies to it too). `main.tsx` routes `#/quick` to a trimmed `QuickEntry` entry that imports only `api.ts`, the preload connection and a Bot list fetch: it does not mount `App`, so no second SSE stream, notifications or app state.
  - Shortcut handler toggles it: shown centered on the display under the cursor, focused. It hides on `blur`, `Esc`, or after send.
  - If the server isn't reachable (`remoteServer()` unset or health fails) the window shows a one-line "Can't reach your server" notice instead of the field (the builder locates the main banner's copy/component and reuses it if it is importable, else a local string). Quick-entry sends use their own renderer wiring; reply notifications come from the main-process SSE as today. Quick-entry replies are notified, never spoken.
- **Shortcut registration.** `registerQuickEntry(accel)` calls `globalShortcut.register`; it returns `{ok:false, error:'in use'}` when macOS or another app owns it, and the previous binding stays. Validation (pure fn, tested): needs at least one modifier plus one key, no bare letters, and not the reserved stop-all chord, which `index.ts:82` registers inline as `CommandOrControl+Alt+Shift+.`. The validator normalises before comparing: aliases `Cmd/Command/Ctrl/Control/CommandOrControl/CmdOrCtrl` map to one `mod` (conservatively, Cmd and Ctrl both collide), `Alt/Option` to `alt`, key case-folded, modifiers as a sorted set. The stop-all registration stays inline (no refactor). Re-registering unregisters only this binding (never `unregisterAll`, which `index.ts` calls at quit, `index.ts:103`).
- **Microphone.**
  - `systemPreferences.getMediaAccessStatus('microphone')` returns `granted | denied | not-determined | restricted`. `askForMediaAccess('microphone')` shows the macOS prompt (only works from `not-determined`).
  - `window.ts` `lockDownSession` uses one shared `allow(permission)` predicate for both handlers. Rewrite both, as one pure exported function `mediaAllowed(permission, wcId, mediaTypes, ids)` plus thin adapters: `setPermissionRequestHandler(wc, permission, cb, details)` passes `details.mediaTypes`; `setPermissionCheckHandler(wc, permission, origin, details)` passes `[details.mediaType]` and `wc` may be null (deny). Allow `media` only when the types are exactly `['audio']` and `wc.id` is the main or quick-entry window id (webContents id is the only discriminator, since the main origin is `file://`/the dev URL). The check handler must allow it too, or `getUserMedia`/`enumerateDevices` fail. Clipboard stays allowed; video, screen capture and everything else stay denied.
  - CSP (`remote.ts` `pageCsp`) gains `media-src blob:` (needed to play `/speak` audio). Nothing else loosens. Update the exact-shape assertions in `main.test.ts` (lines ~64-70).
  - Packaging: the repo has no electron-builder config today (`packages/desktop/build/` holds only icons). Add `packages/desktop/build/entitlements.mac.plist` (`com.apple.security.device.audio-input`) and a minimal `packages/desktop/electron-builder.yml` with `mac.extendInfo.NSMicrophoneUsageDescription = "Boathouse uses the microphone only while you dictate."`, `mac.entitlementsInherit`/`entitlements` pointing at the plist, and no `NSSpeechRecognitionUsageDescription`. No build script is added or wired; this only makes the config exist. In dev (stock Electron) the mic prompt appears under Electron's identity; the manual checklist notes this.
- **Local speech.** `say(text, voice?)` runs `execFile('/usr/bin/say', ['-v', voice, '-f', '-'])` with the text on **stdin** (no shell, no text in argv, so a reply starting with `-` can't become a flag). `voice` must be in the cached output of `say -v '?'` or it is dropped. `stopSaying()` kills the child. One utterance at a time; a new `say` stops the previous. `listVoices()` returns `{name, lang}` for the Settings picker, filtered to the owner's language plus English and capped at 40.
- **Protocol types** (`packages/protocol/src/index.ts`): add `LocalSettings.voice` and `DesktopApi.voice` (the shapes listed here).
- **IPC** (`ipc.ts`, `window.desktop.voice`, preload): `getSettings()`, `setSettings(patch)` (validates; shortcut change goes through `registerQuickEntry`, returns `{ok, error?}`), `micStatus()`, `askMic()`, `openMicSettings()` (opens the fixed Privacy > Microphone pane URL; it is its own IPC because `openExternalSafe` only allows http/https/mailto), `say(text)`, `stopSaying()`, `listVoices()`, `quickEntry.hide()`, `quickEntry.openMain(agentId)`.

### Desktop renderer

- **`lib/recorder.ts`** (the one place that touches `getUserMedia`/`MediaRecorder`):
  - `createRecorder({getStream, MediaRecorderCtor, now})` is a small state machine `idle | recording | transcribing`. Prefers `audio/webm;codecs=opus`, else `audio/mp4`.
  - Press-and-hold vs toggle: `pointerdown` starts; `pointerup` after more than 350 ms stops (hold); a shorter press leaves it recording until the next click (toggle).
  - Hard cap 120 s (auto-stop, then transcribe what was said). `cancel()` (Esc, window blur, unmount, Bot switch) stops tracks and discards the audio. Exposes an `AnalyserNode` level for the live meter.
  - On stop: `POST /api/voice/transcribe` with the blob, then returns the text. The blob is dropped immediately. `api.ts` `req()` is JSON-only, so add one small `rawFetch(path, init)` helper (auth + base URL, no JSON encoding or parsing) used for the audio POST and the streamed `audio/mpeg` GET.
- **`lib/speech.ts`**: `cleanForSpeech(markdown) -> string`. Removes code blocks (replaced by "code omitted"), inline-code backticks, URLs (kept as the link text, else "link"), tables, images, headings/emphasis markers and emoji; collapses whitespace; truncates to 1200 chars at a sentence boundary and appends "and more in the chat" when cut.
- **Composer.** Mic button next to attach.
  - Idle: mic icon. Recording: red pulsing dot, level bar, elapsed time, Esc cancels. Transcribing: spinner. The transcript is inserted at the caret, with a leading space if needed, and the field is focused. Empty result: toast "Didn't catch that".
  - Unavailable states keep the button visible but inert, with a tooltip/one-line hint, never a modal: `no_key` -> "Dictation needs an OpenAI key. Add one in Settings > Voice"; mic `denied` -> "Microphone is off for Boathouse" + "Open System Settings" button; `restricted` -> "Microphone is blocked by your Mac's settings".
  - A speaker toggle beside it turns **talk mode** on or off (per device). While audio is playing the icon animates; clicking it again stops the speech.
- **Talk mode trigger.** A hook watching the same SSE events the chat uses: when talk mode is on and a turn **the owner sent from this app** finishes for the Bot being viewed, speak that turn's final assistant text (after `cleanForSpeech`). "Sent from this app" is tracked in the renderer, since the protocol has no such marker: the main `Composer` send path records `{agentId, at}` in a small module (`lib/ownSend.ts`) when it sends; quick-entry never records. The hook speaks when that agent's busy state falls and the final `assistant_text` has initiator `user` and no `proactive`, then clears the record. A pure `shouldSpeak(ownSend, event, viewedAgentId, talkOn)` carries the decision. It stops on: new send by the owner, Esc, Bot switch, talk off, or window quit. Routines, proactive messages, sub-agent turns and background Bots never speak. Engine: local `say` unless `engine:'openai'` and a key exists, then `POST /api/voice/speak` played through an `Audio` element on a blob URL (revoked after).
- **Quick-entry view (`#/quick`).** One row: Bot picker (avatar + name; defaults to the last Bot used from here, else the first Bot; `⌘↑/⌘↓` cycles), the text field (auto-focused, Enter sends, Shift+Enter newline, grows to 4 lines), mic button (same recorder; hold or toggle). Empty state hint: "Ask {Bot} anything".
  - `Enter`: `POST /api/sendPrompt` then hide; the existing notify path tells the owner when the Bot replies.
  - `⌘Enter`: send, then `quickEntry.openMain(agentId)` (shows the main window on that Bot).
  - Hold-to-talk from a closed state is not a goal; the window opens first, the owner holds the mic (or presses `Space` on the empty field to toggle).
  - The text field's content survives a blur-hide for 60 s (so a stray click doesn't eat a draft); it is cleared after send.
- **Settings > Voice** (General section, shown regardless of `advancedMode`, since the owner shouldn't hunt):
  - A status line: "Dictation: Ready" / "Dictation needs an OpenAI key" with an **Add key** button. Once swarm/providers lands it opens the OpenAI row of its Providers editor (shown even when Advanced is off; nothing else revealed). Until then the button is absent and the line reads "set OPENAI_API_KEY on the server".
  - **Quick entry shortcut**: a key-recorder field (click, press keys, Esc clears to default). Shows "That shortcut is in use" on failure and keeps the old one.
  - **Read replies aloud**: toggle (same value as the Composer speaker).
  - **Voice**: `Mac voice` dropdown (`say` voices, with a Play sample button); when a key exists, an extra group "Natural (OpenAI)" with the nine voices. Choosing from the OpenAI group sets `engine:'openai'` and the hint says "Reply text is sent to OpenAI to make audio." Choosing a Mac voice sets `engine:'local'`.
  - **Microphone** row: current status (Allowed / Not allowed / Not asked) and the matching action (Allow / Open System Settings).
- **Apps page** (swarm/apps, optional): a "Voice" row showing the same status pill and **Add key**. It is not a Bot connection (no tools), so it has no per-Bot toggle.

### Microphone permission flow

1. First tap of any mic control calls `micStatus()`.
2. `not-determined`: show a one-line inline note ("Boathouse will ask your Mac for the microphone") and call `askMic()`; if granted, start recording at once.
3. `denied`: do not start; show "Microphone is off for Boathouse" and **Open System Settings** (`openMicSettings()`). When the window regains focus, re-check, and clear the hint if now granted.
4. `granted`: `getUserMedia({audio: {echoCancellation: true, noiseSuppression: true}})`, record.
5. If `getUserMedia` itself throws (no input device), show "No microphone found".

### Conversation mode (`/talk`, owner request 2026-10-21)

Hands-free voice conversation with the current Bot, using the real agent loop: the same tools, memory, approvals and model. It is not a separate realtime speech model.

- **Start and stop:** `/talk` in the composer starts a conversation with this chat's Bot. `/talk` again, the **End** button on the pill, or Esc ends it. There's no global shortcut.
- **Listening:** the mic stays open, and voice-activity detection (energy plus hangover in the renderer, about 700 ms of silence ends a turn, configurable) splits your speech into turns. No push-to-talk.
- **Your turn:** each finished utterance is transcribed by the `transcriber` slot (`POST /api/voice/transcribe`) and sent as a normal user message, marked `initiator: 'owner'` and `surface: 'voice'`.
- **The Bot's turn:**
  - The reply is spoken **while it streams**. Text is cut at sentence boundaries, each sentence goes to TTS (OpenAI TTS with a key, otherwise macOS `say`), and the audio plays in a queue.
  - `cleanForSpeech` strips markdown, code and URLs.
  - First audio should start within about 1–2 s of the reply starting.
- **Barge-in:** if voice activity is detected while the Bot is speaking, playback stops right away and the queue clears. The utterance becomes the next message. If the Bot was still generating, it's interrupted through the existing interrupt API.
- **Tools and approvals:** while a tool runs, the Bot says a short filler line ("Checking your calendar…") produced by the client from the tool-call entry. It is not a model call. A pending approval is announced as "I need your OK on screen" and the card shows as usual. Nothing is ever approved by voice.
- **Indicator:** a "Talking with <Bot> · 03:12" pill pinned in the rail, like the meeting pill. It shows a live mic level and an End button. The transcript still appears in the chat as normal messages.
- **Guardrails:**
  - It only runs while the app window is open.
  - The mic is released on End, window close or quit.
  - It ends automatically after 5 minutes of silence, with a spoken "Ending our call".
  - Echo: the mic is muted while TTS plays, unless barge-in detection exceeds the TTS level, so the Bot doesn't hear itself.
- **Tests:**
  - VAD segmentation and sentence chunking (`chunkSentences`), both pure.
  - The playback queue and barge-in, with fake audio and a fake clock.
  - The `/talk` parser and that filler text is generated from tool entries.
  - Manual: a real two-way conversation with an interruption mid-sentence.

## Security

- Voice is owner-driven UI, not a Bot capability: no tools, so no approval policy, taint, or outbox applies. Audio leaves the machine only to our own server, then to OpenAI, only after an explicit owner gesture.
- The OpenAI key stays server-side (`secrets.ts`-encrypted via providers); the new routes never return it, and error messages are rewritten, not passed through.
- Recording UI is always visible and the mic permission is audio-only and window-scoped (see lockdown above). No background capture, no wake word.
- Transcripts are the owner's own typed-equivalent input; they are not trusted differently from typing.
- Remote server mode: the audio travels on the same authenticated channel as `sendPrompt`; `say` still runs on the owner's Mac (desktop main), never on the server.
- `say` receives text via stdin, voice names via allowlist. No `shell: true` anywhere.

## Tests

No real network, microphone, OS speech, or global shortcuts in unit tests: inject fakes.

All tests use the repo's runner: `node:test` via `tsx --test` with `node:assert/strict`. No vitest, no jsdom, no new dependencies. Server tests are flat in `packages/server/src/` (e.g. `voice.test.ts`) so the `src/*.test.ts` glob picks them up; desktop tests in `packages/desktop/src/test/*.test.ts`.

Server (`packages/server/src/voice.test.ts`, fake `fetch`):
- `transcriberContract` runs on the `transcriber:openai` provision with a fake `fetch` (`{text}` string, empty audio -> `''`, `fast` option accepted).
- Provision `status()` / `ctx.slots.status('transcriber')`: no key -> `needs_connection`; env or stored key -> `ready`.
- `/transcribe`: no key -> 503 `no_key`; missing/other content type -> 415; over 10 MB -> 413; 31st request in a minute -> 429; success returns trimmed text and sends `model=gpt-4o-transcribe` as multipart with the bearer key; model-access 404 retries with `whisper-1` once and sticks; upstream 401/429/500 map to plain 502 messages that contain neither the key nor the upstream body; empty transcript -> `{text:''}`.
- `/speak`: over 4000 chars -> 413; unknown voice -> 400; success streams `audio/mpeg`.
- Both routes 401 without owner auth. The audit entries contain no text and no audio. The response and logs never contain the test key string.
- `GET /api/voice` reflects key presence.

Desktop main (`packages/desktop/src/test`):
- Accelerator validator: accepts `Alt+Space`, `CommandOrControl+Shift+K`; rejects no modifier, bare key, and the stop-all chord.
- `registerQuickEntry` with a fake `globalShortcut`: success; conflict returns `{ok:false}` and keeps the previous binding; changing the shortcut unregisters only the old accelerator.
- Permission handler: allows `media` with `['audio']` for the main/quick window ids; denies `['video']`, `['audio','video']`, other `webContents`, and every other permission except clipboard.
- `say` builder: text goes to stdin, never argv; a voice not in the fake `say -v ?` list is dropped; a second call kills the first; `stopSaying` kills the child.
- Local settings: voice defaults, 0600 mode, invalid patch rejected.

Renderer (pure-logic tests only, in `packages/desktop/src/test/`; there is no component harness and none is added, so UI behaviour goes in the manual checklist). Logic is factored into pure modules: `recorder.ts` (state machine), `speech.ts`, `shouldSpeak`, `micHint(state)`, and a quick-entry draft/keys helper:
- `recorder`: tap toggles on second press; hold (>350 ms) stops on release; 120 s cap auto-stops and transcribes; `cancel()` stops all tracks and never calls the API; unmount stops tracks; a second `start()` while recording is ignored; transcript errors surface and leave the state at `idle`.
- `cleanForSpeech`: code blocks, links, tables, images, headings, emoji, long text truncation at a sentence.
- `shouldSpeak`: speaks only owner-initiated turns for the viewed Bot; not routine/proactive/sub-agent turns; stops on new send, Bot switch and toggle off; `engine:'openai'` without a key falls back to local.
- Quick-entry helper: key map (Enter send, Shift+Enter newline, ⌘Enter send+open main); draft kept 60 s after blur then dropped.
- `micHint(state)`: right hint for `no_key`, `denied`, `restricted`, none when ready; `insertAtCaret` adds a leading space only when needed.

Manual / screenshot checklist (`/run`; in dev the mic prompt carries Electron's identity, a packaged build carries Boathouse's):
1. Fresh profile with no OpenAI key: mic is greyed with the hint; Settings > Voice shows "needs an OpenAI key"; Add key validates and enables the mic without a restart.
2. First mic tap: macOS prompt appears; Allow records; screenshot of the recording UI (meter, timer).
3. Deny in System Settings and retry: the denied hint and Open System Settings work; granting it clears the hint on refocus.
4. Hold the mic 3 s, release: transcript lands in the field, not sent. Tap-to-toggle works. Esc cancels; the orange mic dot disappears within a second of every exit path.
5. `⌥Space` from another app: the window appears on the active display, field focused; Enter sends and hides; the reply notification arrives; `⌘Enter` opens the Bot in the main window; Esc and click-away hide it.
6. Change the shortcut to one the system owns: "in use" message, old shortcut still works. Quit the app: the shortcut is released.
7. Talk mode on: a reply is read by the chosen Mac voice; sending a new message cuts it off; a routine's reply stays silent; code blocks are skipped. Switch to an OpenAI voice: audio plays; with the key removed it falls back to the Mac voice.
8. Remote-server mode: dictation and quick entry work; speech still plays on the Mac.
9. Screenshots: Composer (idle, recording, transcribing), quick-entry (empty, with draft, no-server), Settings > Voice (key, no key, denied).

## Decided by Claude (owner may override)

- No auto-send of transcripts, ever (a mis-heard word shouldn't act). A "send when I stop" option is deliberately not offered.
- Talk mode only reads replies; it does not listen. No hands-free loop.
- Local `say` is the default speech engine (free, private); OpenAI voices are opt-in because the reply text leaves the machine.
- Dictation is OpenAI-only; with no key it's visibly off with a hint rather than a worse on-device fallback.
- Voice settings are per device (local settings), not server settings: the shortcut and the speaker belong to the Mac, not the Bot.
- Quick entry shows a Bot picker rather than `@mention` parsing, defaulting to the last Bot used.
- `defaultEnabled: true` for the plugin (it stores nothing and does nothing until used).
- Caps: 120 s recording, 10 MB upload, 1200 spoken characters, 4000 characters per `/speak`.

## Depends on

- `2026-10-22-capability-slots-design.md` (implemented): the `transcriber` slot, `provides`/`consumes`, `ctx.slots`.
- **Soft:** `swarm/providers` (`resolveKey`, key editor) and `swarm/apps` (Voice row). Neither gates this work: `build` has neither today, so ship with the `getOpenAiKey` env seam and no Add-key button; each merge turns on its piece with a one-line change.
- The existing `/api/sendPrompt`, SSE events, notify path, `lockDownSession`, `pageCsp`, local-settings and plugin-route mounting (all in `build`).

## Left to the builder

- How the renderer learns "the turn the owner sent from this app finished" (reuse whatever the chat's busy/transcript events already expose; do not add a new server event unless unavoidable).
- Visual details (icons, meter style, animations), vibrancy tuning, exact copy.
- Key-recorder component details and the `say` voice-list caching/filtering heuristics.
- Output format fallback when `MediaRecorder` lacks `audio/webm` (Safari-like builds are not expected in Electron).
- The key-combo normalisation table beyond the aliases listed.

## Decisions from the builder check

1. **Cross-branch coupling:** not gated. Ship with `getOpenAiKey` (env fallback) as the single seam; Add-key button and Apps Voice row appear only when providers/apps exist. Merge order is irrelevant.
2. **Test framework:** `node:test` via `tsx --test` with `assert/strict` everywhere; not vitest. Server test is flat `src/voice.test.ts`; desktop tests in `src/test/`. Renderer has no component harness and none is added, so renderer tests cover pure modules (`recorder`, `speech`, `shouldSpeak`, `micHint`, quick-entry helper); UI behaviour is manual.
3. **Owner-sent detection:** renderer-side `lib/ownSend.ts` records `{agentId, at}` on main-Composer sends; speak when that agent's turn ends with initiator `user` and no `proactive`. Quick-entry sends never record, so its replies are notified, not spoken.
4. **Packaging:** none exists, so create `build/entitlements.mac.plist` and a minimal `electron-builder.yml` (usage string, entitlements) without wiring a build script. Dev runs prompt under Electron's identity.
5. **Rate/body limits:** local to voice routes: Hono `bodyLimit` (413 before buffering) and a small injectable-clock limiter in the plugin; no global middleware.
6. **Quick entry bundle:** trimmed `QuickEntry` entry routed from `main.tsx` on `#/quick`; does not mount `App` (no second SSE). Loads the same file/URL, so CSP and preload are shared.
7. **Stop-all chord:** the real accelerator is `CommandOrControl+Alt+Shift+.`; the validator normalises aliases and modifier order and treats Cmd and Ctrl as colliding.

Contradictions fixed: vitest -> node:test; nonexistent electron-builder config -> create minimal one; `lockDownSession` rewrite of both handlers (check handler uses `details.mediaType`, null `webContents` denied, must allow audio); `main.test.ts` CSP assertions updated; stop-all chord name corrected and the "no shortcut module" fact acknowledged (validator-only protection); banner/notify wiring owned by quick-entry; Settings > Voice ignores `advancedMode` and degrades without the Providers editor; protocol `LocalSettings`/`DesktopApi` changes listed; non-JSON `rawFetch` helper added.
