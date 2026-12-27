# Local fallbacks (no OpenAI key)

Boathouse works with only a ChatGPT sign-in. Without an OpenAI API key these features run on this computer.

| Feature | Runs with no key | Lower quality than the cloud |
|---|---|---|
| Meeting transcription, and audio files attached to a chat | whisper.cpp, `base.en` model | Less accurate with accents and noise; English-only model |
| Memory and file search | EmbeddingGemma 2 (270M, Q8_0) through llama-server | Smaller embedder than a cloud model; fewer loosely worded matches |
| Chat models | ChatGPT plan models | n/a |

Users see this in a one-time dismissible banner, inline hints in Settings > Memory (each with an "Add API key" button that opens Settings > Models), and the iOS Voice settings (text only; the phone has no Models page). The text comes from `localFallbacks()` in `packages/protocol/src/voice/localFallbacks.ts`, mirrored in `ios/BoathouseKit/.../LocalFallbacks.swift`. Change both together.

The model picker lists models a key would unlock as disabled rows in a last group, "Needs an API key" (`ProviderInfo.unavailable`, separate from `models`, so no router or validator can pick one). OpenAI rows say "Needs an OpenAI API key".

## Bundle vs download

| Piece | Size | How it ships |
|---|---|---|
| whisper-cli, whisper-server (static, Metal embedded) | about 16 MB | Bundled in `Resources/bin` |
| llama-server and its dylibs | about 30 MB | Bundled in `Resources/bin` |
| whisper `base.en` model | 148 MB | Downloaded on first use (the Meetings page shows a Download button and progress) |
| EmbeddingGemma 2 Q8_0 GGUF | 310 MB | Downloaded on first use of search (progress in Settings > Memory), kept in `<data>/models/` |

Binaries are small, so they are bundled and work offline right after install. The models would roughly triple the DMG, so they are downloaded once, with a SHA-256 check, a `.part` file and an atomic rename (`packages/server/src/download.ts`). Until the embedding model arrives, search is keyword-only.

Lookup order at run time:

- whisper-cli: `BOATHOUSE_WHISPER_CLI`, then `Resources/bin`, then PATH and Homebrew. whisper-server: `BOATHOUSE_WHISPER_SERVER`, same order.
- llama-server: `BOATHOUSE_LLAMA_SERVER`, then `Resources/bin`, then Homebrew, then PATH. The bundled build comes before Homebrew because an old Homebrew build cannot load EmbeddingGemma 2.

## Pins

Update these together with the sha256 values, then re-run `node scripts/local-bins.mjs --check`.

- llama.cpp `b11889`, `llama-b11889-bin-macos-arm64.tar.gz`, sha256 `4a3aa4a1e6425d6e0709dc3752943f5e58f4fde6ccb9cebdf0f5de8d1d694f57` (constants in `scripts/local-bins.mjs`; needs build 11799 or newer for EmbeddingGemma 2).
- whisper.cpp `v1.9.5`, commit `d1be6fde11ac6e0407606b4e42fe72d34add8037`, built with cmake from source (no macOS CLI release exists): Metal embedded, static libraries.
- whisper models: Hugging Face `ggerganov/whisper.cpp` at commit `5359861c739e955e79d9a303bcbc70fb988958b1`. `MODEL_SHA256` in `plugins/transcription/whisper.ts` holds base.en `a03779c8…c6d002`, plus tiny.en, small.en, medium.en, large-v3-turbo and the multilingual tiny, base, small, medium and large-v3. A model file the owner links with "Use existing" is theirs and is not hash-checked. The tdrz model is not pinned and downloads unchecked.
- Embedding model: `ggml-org/embeddinggemma-2-GGUF` at commit `58faf90940886df2d62be555c8765d00dac362c5`, `embeddinggemma-2-Q8_0.gguf`, sha256 `2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135` (`MODEL_FILE` in `plugins/retrieval/llama.ts`).

To update: get the new sha with `curl -s https://huggingface.co/api/models/<repo>/tree/<commit>` (`lfs.oid` is the sha256) or from the release digest, change the constants, and run the tests.

`scripts/local-bins.mjs` is called by `scripts/package.mjs` before electron-builder. It caches builds in `~/.cache/boathouse-bins` (`BOATHOUSE_BINS_CACHE`), needs `cmake` for the whisper build, checks every file with `otool -L` (nothing outside system libs or the same folder), and ad-hoc signs. electron-builder signs everything in `.stage/bin`.

## Environment overrides

- `BOATHOUSE_LLAMA_SERVER`: path to a llama-server binary.
- `BOATHOUSE_LLAMA_MODEL`: use this GGUF file for embeddings; skips the download.
- `BOATHOUSE_WHISPER_CLI`, `BOATHOUSE_WHISPER_SERVER`: paths to the whisper binaries.
- `BOATHOUSE_BINS_CACHE`: cache folder for `scripts/local-bins.mjs`.

## Known gaps

- Meeting recording's "me" track sends webm; the server converts it with ffmpeg for local whisper, and ffmpeg is not bundled. An attached M4A, AAC or Opus file needs it too (`plugins/transcription/audiofile.ts`); without it only WAV, MP3, FLAC and Ogg Vorbis are read. Dictation converts to WAV in the page, so it needs no ffmpeg.
- Nothing downloads a model by itself; the user presses Download (whisper) or just uses search (embeddings).
