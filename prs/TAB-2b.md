# TAB-2b: native fill-in-the-middle for local runtimes

## What changed and why
`createLocalComplete` (server `plugins/local/complete.ts`) now uses a native fill-in-the-middle wire when a completion request has a suffix. It probes the base's origin once (`/api/version` -> Ollama `/api/generate` with `suffix`; `/props` -> llama.cpp `/infill`; otherwise `/v1/completions` with `suffix`). Any refusal, network error or unusable reply falls back to the TAB-2 chat-completions route in the same call, and the (origin, model) pair is remembered as chat-only. No new config field, no hard-coded FIM tokens, `runtime.ts` untouched. Stacked on TAB-2 and MA-2.

Findings: TAB-2b items 1 to 5 in qa/fix-TAB-2b.md.

## Tests
`packages/server/src/plugins/local/complete.test.ts`, 19 tests (fake HTTP server on an ephemeral port, plus a fake fetch for the probe and retry cases). With the old `complete.ts` restored, the wire tests and the 4 round-2 tests fail. Existing `providers/complete.test.ts` stays green. Server typecheck clean.

Round 2: an unreachable server or 5xx probe caches nothing (native FIM returns once the server is up); only 400, 404, 405, 422, 501 and malformed 200s mark a model chat-only, for 10 minutes; 401, 429, 5xx and network errors do not. `pnpm test:scoped --no-e2e` shows 3 failures in `slots.test.ts` that also fail on origin/build (an extra `workflows` plugin), unrelated to this change.

## Behaviour the owner will notice
Inline completion on Ollama or llama.cpp with a FIM-capable model now uses the model's own template. Other servers behave as before.

## Not verified
llama.cpp error status for a model without FIM tokens, and `suffix` on its `/v1/completions`: covered by fallback; check manually on llama-server b12359.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
