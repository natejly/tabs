# P124 Voice 2: Apple on-device speech, Dictate anywhere, instant commands (full pass)

Branch feat/parity-p124 (no earlier PR existed; P123 had merged as #1688). Row: desktop-shell-49, plus the Dictate anywhere and hold-fn instant commands the package says to restore.

## Built in this pass
- desktop-shell-49, Apple Speech bridge, all four calls:
  - list locales, prepare a locale (first use downloads Apple's model), transcribe 16 kHz audio locally, restart the audio service.
  - Helper `native/apple-speech` (SpeechAnalyzer, macOS 26+), `main/appleSpeech.ts` (WAV check, one prepare per locale, temp file deleted), `main/appleSpeechHost.ts` (IPC), `main/audioService.ts` (SIGTERM the `audio.mojom.AudioService` utility; T3 does this on Linux only, here every platform).
  - Settings > Voice: "This Mac (Apple speech)" in Transcribe with, "Apple speech language" with Prepare, and a Microphone section with "Restart the audio service". Dictation in the three composers uses it when chosen.
- Dictate anywhere (restored from archive/voice-2026-11-26): `native/act` (capture, paste, copy) and `native/stt` (mic mode, on-device only), `main/dictationLogic.ts`, `main/dictationPlugin.ts`, renderer plugin `dictation` (Settings > Voice section). The menu bar pill was cut, so results are silent notifications.
- Instant commands (restored, hold fn): `main/commands.ts`, `main/commandsPlugin.ts`, `main/actProc.ts`, renderer plugin `commands`, `POST /api/voice/command-audit` (owner only). The fn key is watched by the act helper (new `fn` op, a global flagsChanged monitor) instead of native/ptt, which P125 owns.
- Build and packaging: `build-sck.mjs` compiles the helpers (apple-speech with the macOS 26 target, skipped on an older SDK), `electron-builder.config.mjs` and `scripts/package.mjs` list the stt and act app bundles.
- Registry rows: voice.apple-locale, voice.restart-audio, voice.dictate, voice.dictate-shortcut, voice.commands, voice.commands-search (counts 303 and 244; settingsRegistry test no longer lists voice.dictate and voice.commands as deleted, on purpose).

## Left out
- None. Reason 3 applies to verification only (no device, no signing): code paths are built and the helpers compile; all three features are off by default and unverified.

## Settings added (device-local, desktop settings.json, no server key)
- appleSpeech { on: false, locale: '' }
- dictation { on: false, shortcut: 'Control+Option+D' }
- commands { on: false, search: 'off' }

## QA later
- macOS 26: Settings > Voice shows "This Mac (Apple speech)"; Prepare downloads a language; dictate in a chat composer with no whisper model and no key; unsupported language message; older macOS shows no option.
- Restart the audio service with the mic silent after a device change.
- Dictate anywhere: Accessibility, Microphone and Speech prompts; paste into TextEdit; password field refuses; lock screen cancels; shortcut collision message.
- Instant commands: hold fn and say "open Calendar", "move window left", "pause", "search for x" (engine set); a deny word does nothing; one audit row per run, no words in it.
- Packaged app: signing of boathouse-stt.app, boathouse-act.app, boathouse-apple-speech and their usage strings.
- Pre-existing red tests seen, not touched: settingsPages, settingsRegistry (devices.server, labels), pluginModules, settingsFreeze, appChords, desktop ModelSelect.tsx and server cli-chat/client.test.ts type errors.
