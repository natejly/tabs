#!/bin/sh
# Headless voice latency and one-reply-per-utterance check. Stubbed STT/TTS/model.
cd "$(dirname "$0")/.." || exit 1
export PATH="${HOME}/.nvm/versions/node/v20.16.0/bin:${PATH}"
exec pnpm --filter @boathouse/server exec tsx scripts/qa-voice.ts
