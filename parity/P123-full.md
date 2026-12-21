# P123 Voice 1: dictation and local speech models (full pass)

Branch feat/parity-p123 (no earlier PR existed). Row: settings-misc-50, plus the dictation the package says to restore.

## Built in this pass
- settings-misc-50, Local speech model management, all parts:
  - Models list on Settings > Voice, filterable by language (all, English only, multilingual), with Download, Use model, Delete (or Unlink for a linked file).
  - "Use existing": Handy and Hugging Face cache files are found and linked in one click; any ggml .bin path can be linked by hand (magic-byte checked, owner only, stays where it is, no hash applies).
  - Five multilingual whisper models added (tiny, base, small, medium, large-v3), pinned to the same Hugging Face commit with the LFS sha256.
  - GPU or CPU: Auto (falls back to CPU for the run after one GPU error and retries once), GPU, CPU. whisper-cli and whisper-server get `-ng` on CPU.
  - Idle unload: never, immediately, 2, 5, 10, 15 minutes, 1 hour, on the warm whisper-server; "Unload now" button; the page says whether the model is in memory.
  - Streaming transcription switch: rolling partial words while recording (local engine only, so a cloud engine is never billed per partial).
- Dictation (restored as a small plugin instead of file-for-file): plugin `voice` (no Bot tools) with GET /api/voice and POST /api/voice/transcribe (rate limited, 10 MB cap, language, partial, mock via BOATHOUSE_VOICE_MOCK); mic button in the chat composer, the coding session composer and the Sessions start box; Cmd+D / Cmd+Shift+D (Ctrl+D elsewhere) toggles, Esc discards, 5 minute cap, words inserted at the caret and never sent; "Listening" line with the partial words.
- Settings > Voice page (new, between Keybindings and Archive): Transcribe with, Language, Streaming transcription, Speech models, Run speech recognition on, Unload the speech model when idle.
- Cleanup: `voice` removed from the GONE list in cutengines.test.ts and from stale-plugin id stripping (agents plugin and its test); old alias voice -> shortcuts removed.

## Left out
- None for settings-misc-50.
- Not in this package, owned elsewhere: Apple on-device speech, Dictate anywhere, instant commands (P124); Talk mode, TTS, wake phrase, iOS voice (P125). The T3 voice rows without a backlog id (dictionary, cleanup model, raw audio, test microphone) are not part of P123.

## Settings added (server, registry ids in brackets)
- voiceStreaming true [voice.streaming]
- voiceDevice 'auto' [voice.device]
- voiceIdleUnload '10m' [voice.idle-unload]
- voiceLanguage 'auto' [voice.language]
- Registry also lists voice.transcribe-with and voice.models (no server key; they use the transcriber capability and the model kv).

## QA later
- Real microphone: press the mic in the three composers, with a local model downloaded and with an OpenAI key; partials appear only on local; Esc discards; 5 minute cap.
- First-use flow with no model: toast points to Settings > Voice; install whisper.cpp, download base.en, record.
- Use existing with a real Handy or HF cache file; link a bad file (rejected); Delete and Unlink.
- GPU error fallback on a real Mac; idle unload with 2 minutes; Unload now frees memory (check whisper-server process).
- Settings > Voice layout, search ("whisper", "gpu"), reset-to-default icons, Liquid Glass.
- Packaged app: microphone permission prompt (Meetings already ships the usage string).
- Server tests that fail on origin/build and were not touched: contract.test.ts (a, c, d, e), coreimports.test.ts.
