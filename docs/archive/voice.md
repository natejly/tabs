# Voice (archived 2026-11-26)

All voice features were removed from the app. The code is not hidden: it is in git under the tag `archive/voice-2026-11-26` (the `origin/build` commit just before the removal, 92ff361aa).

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
- The native notch helper still decodes a `voice` section on its wire; the app always sends `{ mode: 'off' }`. Its voice and call drawing code is dormant.

## Settings and data

- Local settings (`settings.json`): the quick-entry shortcut moved from `voice.shortcut` to `quickShortcut`. `voice.shortcut` is still read as a fallback, so nobody loses their pick. Other `voice.*` keys (and `dictation`, `commands`) are ignored and left in the file.
- Server settings: `voiceAckMs` was removed. A client that still sends it is accepted and the value is ignored (like `webPages`). A stored value stays in the file.
- Plugin id `voice` is gone. A stored `disabledPlugins: ['voice']` or a Bot's plugin list naming `voice` is ignored; the agents plugin drops unknown plugin ids on boot. The transcription plugin has id `transcription`. The chosen local whisper model is still kept under the `voice.whisperModel` key.
- Usage ledger: old rows with source `voice`, `voice-end`, `tts` and `realtime` still read and keep their `voice` feature label. `stt` is still written by Meetings.
- The old Settings page id `voice` still resolves (to Shortcuts), so stored selections and phone links keep working.
