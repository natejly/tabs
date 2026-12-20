# Voice on the Mac: Apple speech, Dictate anywhere, instant commands (P124)

All three are desktop-only, macOS-only and **off by default**. Speech is turned into text on this Mac. Nothing here sends audio anywhere.

## Apple speech (macOS 26 and later)
- Helper: `packages/desktop/native/apple-speech` builds `boathouse-apple-speech` (SpeechAnalyzer). `build-sck.mjs` compiles it with `-target arm64-apple-macos26.0`; a toolchain without the macOS 26 SDK skips it and the option is simply not offered.
- Calls (one-shot child process each, `main/appleSpeech.ts`): `available` (locale list), `prepare <locale>` (first use downloads Apple's model), `transcribe <locale> <wav>`. Exit codes 2 unsupported locale, 3 unavailable.
- The page sends a 16 kHz mono 16-bit WAV (`lib/wav.ts` clipToWav). Main checks the header and size, writes it to a private temp dir and deletes it after.
- Settings > Voice > Transcribe with: "This Mac (Apple speech)" appears when the helper lists locales. The choice is per device (`appleSpeech` in the desktop's local settings.json), not a server setting. "Apple speech language" follows the Language row unless a locale is picked; Prepare downloads the model ahead of time.
- Restart the audio service (Settings > Voice > Microphone): SIGTERM to Chromium's `audio.mojom.AudioService` utility process; Chromium starts a new one. Mirrors T3 Code's recovery for a stuck microphone.

## Dictate anywhere
- A global shortcut (default Control+Option+D) captures the focused field through `boathouse-act`, listens through `boathouse-stt` (on-device only, fails closed), and pastes on the second press with Command+V. Password fields and secure input are refused; newlines become spaces; the clipboard is restored.
- Needs Accessibility for `boathouse-act`, plus Microphone and Speech Recognition for `boathouse-stt`. No renderer or server path can reach the inserter (`dictationContract.test.ts`).
- The menu bar pill was cut, so results show as silent notifications.

## Instant commands (hold fn)
- Hold fn, say a command, release. A closed grammar in `main/commands.ts`: open an app, move the window, media keys, search (search is off until an engine is picked). A deny list stops anything that sends, pays or deletes. Never a shell, script or key combo.
- The fn key is watched by `boathouse-act` (a global `flagsChanged` monitor, Accessibility), not a separate helper. Not while locked, halted, or in a call (`commands:callActive`, for talk mode).
- Each run writes one audit row (kind and a fixed target, never the words) through `POST /api/voice/command-audit` (owner only).

## Unverified without a device
Real microphone, TCC prompts (Accessibility, Microphone, Speech Recognition), the model download, packaged signing of `boathouse-stt.app`, `boathouse-act.app` and `boathouse-apple-speech` (listed in `electron-builder.config.mjs` and `scripts/package.mjs`), and the audio service restart on a real Mac.
