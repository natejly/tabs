# Voice (archived 2026-11-26)

All voice features were removed from the app. The code is not hidden: it is in git under the tag `archive/voice-2026-11-26` (the `origin/build` commit just before the removal, 593873cd7).

## Restore

```
git checkout archive/voice-2026-11-26 -- <paths>
```

Restore the paths below, then undo the edits to the shared files (`plugins/builtin.ts`, `plugins/registry.ts`, the Composer files, protocol `index.ts`, Settings). Easiest: `git diff archive/voice-2026-11-26 HEAD -- <shared file>` and revert the voice hunks.

## What was removed

- Dictation into composers (chat, coding, Sessions box), ⌘D, Dictate anywhere, instant voice commands (hold fn).
- Talk mode, push-to-talk, live transcription, spoken replies (TTS), the wake phrase "Hey Tabby", on-device Apple speech.
- Settings > Voice & shortcuts (now Settings > Shortcuts), the cheat-sheet dictation row, the ⌘K "Hands-free voice" command, the `/talk` command.
- iOS: Talk view, hands-free, voice session, Talk intent and the "Call Tabs" control, the voice endpoints in BoathouseKit.

## Paths (restore from the tag)

- `packages/server/src/plugins/voice/` (except the transcription pieces, see below), `packages/server/src/voice.test.ts`, `voiceRoute.test.ts`, `packages/server/scripts/{qa-voice,voice-bench,measure-handoff,measure-cal}.ts`, `scripts/qa-voice.sh`
- `packages/protocol/src/voice/` (spoken-prose rules, local fallbacks text), and the voice, dictation and instant-command types in `packages/protocol/src/index.ts`
- `packages/desktop/src/renderer/src/plugins/{voice,dictation,commands}/`, `lib/talk/`, `components/TalkProvider.tsx`, `lib/{speaker,speech,voiceRoute,dictateHold,wavStream,ownSend,micHint}.ts`
- `packages/desktop/src/main/{voice,voiceInput,voicePlugin,wake,ptt,appleStt,appleSttWire,dictationPlugin,dictationLogic,commands,commandsPlugin,actProc}.ts`
- `packages/desktop/native/{ptt,stt,wake}/`, `native/act/{main.swift,Info.plist}` (`common.swift` stayed: the Computer Use helper uses it)
- `packages/desktop/e2e/voice.spec.ts` and the `wt-voice*`, `feat-dictate-anywhere`, `feat-voice-plugin-toggle`, `feat-instant-commands`, `fix-vqa2b-call-label` specs, plus the matching `src/test/*` unit tests
- `ios/Boathouse/App/{VoiceSession,HandsFree,TalkIntent}.swift`, `ios/Boathouse/Views/Chat/TalkView.swift`, `ios/BoathouseControls/`, `ios/BoathouseKit/Sources/BoathouseKit/{Talk,VoiceThread,SpeechStream,SttRoute,LiveTranscriber,Endpoint}.swift` and their tests

## What stayed, and why

Meetings still needs speech to text and the microphone.

- `plugins/transcription/` (was `plugins/voice/`): `key.ts`, `errors.ts`, `transcriber.ts` (OpenAI `gpt-transcribe`), `whisper.ts` (local whisper.cpp, models, speaker turns), and a small manifest that provides the `transcriber` slot and the local-whisper routes (`/api/transcription`, `/local`, `/local/install`, `/local/model`). Meetings imports `transcriberFor` from here.
- Desktop: `components/TranscriberFields.tsx` (engine and model controls on the Meetings page), `components/LocalFallbacks.tsx` without its voice notes.
- Microphone permission text and the `audio-input` entitlement: Meetings and a website in a Browser tab. The speech-recognition usage string is gone.
- `scripts/local-bins.mjs` still builds whisper-cli and whisper-server for Meetings.
- The native notch helper (which decoded a `voice` section on its wire) was removed entirely on 2026-11-28; nothing of it ships.

## Settings and data

- Local settings (`settings.json`): the quick-entry shortcut moved from `voice.shortcut` to `quickShortcut`. `voice.shortcut` is still read as a fallback, so nobody loses their pick. Other `voice.*` keys (and `dictation`, `commands`) are ignored and left in the file.
- Server settings: `voiceAckMs` was removed. A client that still sends it is accepted and the value is ignored (like `webPages`). A stored value stays in the file.
- Plugin id `voice` is gone. A stored `disabledPlugins: ['voice']` or a Bot's plugin list naming `voice` is ignored; the agents plugin drops unknown plugin ids on boot. The transcription plugin has id `transcription`. The chosen local whisper model is still kept under the `voice.whisperModel` key.
- Usage ledger: old rows with source `voice`, `voice-end`, `tts` and `realtime` still read and keep their `voice` feature label. `stt` is still written by Meetings.
- The old Settings page id `voice` still resolves (to Shortcuts), so stored selections and phone links keep working.

## Restored in part (2026-12-20, parity package P123)

Dictation is back, built fresh on the transcription plugin rather than restored file by file:

- Server: `plugins/voice/` (plugin id `voice`, no Bot tools) serves `GET /api/voice` and `POST /api/voice/transcribe`. Speech to text, the local whisper models and their routes stay in `plugins/transcription/`. `voice` is no longer stripped from stored plugin lists.
- Desktop: a mic button and `⌘D` / `⌘⇧D` (Ctrl+D elsewhere) in the chat composer, the coding session composer and the Sessions start box; `Esc` discards; rolling partial words while recording on a local model. Words land at the caret and are never sent.
- Settings > Voice: Transcribe with, Language, Streaming transcription, Speech models (language filter, Download, Use model, Use existing, Delete or Unlink), GPU or CPU, idle unload and Unload now. Server settings `voiceStreaming`, `voiceDevice`, `voiceIdleUnload`, `voiceLanguage`.
- Still archived (P124, P125): Apple on-device speech, Dictate anywhere, instant commands, Talk mode, spoken replies, the wake phrase, iOS voice.

## Restored in part (2026-12-20, parity package P126)

The iOS side is back, adapted to the current server rather than restored byte for byte:

- Talk: `Views/Chat/TalkView.swift` (full call screen with the Crewmate and level rings, top pill, transcript peek, voice settings sheet), `App/HandsFree.swift` (on-device speech in, the reply read aloud, echo-cancelling voice engine, barge-in, push to talk, speaker or headset route), `App/VoiceSession.swift` (hold-to-talk dictation in the composer, `VoiceStore`). Like the desktop's Talk mode, spoken turns go into the Bot's own main chat and the reply is read a sentence at a time as it streams in. The old voice thread (`/api/voice/turn`, `/live`, the `voice` SSE summaries, `end-check`, speculative early turns) is not restored; the server no longer has those routes.
- Call Tabs: `App/TalkIntent.swift` (App Intent and the "Call Tabs" / "Talk to Tabs" Siri phrases), the `BoathouseControls` Control Center extension (iOS 18), `boathouse://talk[/<bot>]`, and the composer's waveform button. The call opens only after Face ID unlock and never from a locked phone.
- BoathouseKit: `Talk.swift`, `SpeechStream.swift`, `Endpoint.swift`, `VoiceThread.swift` (trimmed), and new `Voice.swift` for `GET /api/voice`, `POST /api/voice/transcribe` and the streamed `POST /api/voice/speak`.
- Settings: This phone > Voice (voice, speed, pause, push to talk, which engine the Mac dictates with).
- Not restored: gpt-live-transcribe over a socket (`LiveTranscriber`, `SttRoute`): the server has no `/api/voice/live/ws` and Tabs stores no OpenAI key. Calls always use Apple on-device speech.
- Unverified without a device: microphone, Speech Recognition, echo cancellation, Siri, the Action button and Control Center.


## Restored in part (2026-12-20, cleanup package C8)

- Read aloud player: a pill above the composer while a reply is read (play or pause, back and forward a sentence, a seek bar, speed 0.75 to 1.5, the voice, Stop). Voices come from the system (`speechSynthesis`), local voices first. A voice that reports word boundaries (this Mac's own voices) highlights the word in the reply (the CSS Custom Highlight `read-aloud`) and in the player; click a word to continue from it. A voice with no word timings (a network voice, or one that sends none within two seconds) plays without highlight and the player names it. "Read from here" in the selection bar uses the same player.
- Bot tools `voice_speak` (read this reply aloud; the desktop speaks it through the player) and `voice_handback` (one short update for a live Talk call, said at the next pause). Both live in the Voice plugin, which a Bot adds in its plugin list (off by default: every Bot carrying them would cost about 500 prompt tokens). The voice thread is the short list of hand-back lines kept per Bot (`GET /api/voice/thread/:agentId`, owner only) plus whether a call is open (`POST /api/voice/call`); the conversation itself stays in the Bot's own chat.
- Live transcription socket: `GET /api/voice/live/ws` (restored `plugins/voice/live.ts`) and, on the phone, `LiveTranscriber` and `SttRoute`. Off by default (Settings > Voice > Live call transcription, unverified, `voiceLive`); the socket also needs an OpenAI key, which Tabs does not store, so it refuses with 404 or 503 and the phone keeps Apple on-device speech. Tested against a fake realtime server.
