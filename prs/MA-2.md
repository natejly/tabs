# MA-2: hosted OpenAI-compatible servers through "Other server"

## What changed and why
The Local route's "Other server" now works with hosted endpoints (OpenRouter, Gemini, DeepSeek, Groq, Together). One endpoint only; no new provider, no endpoint list, no router or `splitModel` change (the 2026-11-28 cut stands).

- The models request and the probe send the saved key as `Authorization: Bearer` (only for the Other server, never for Ollama, llama.cpp, LM Studio, MLX).
- The base is used as typed (`.../v1beta/openai`, `.../api/v1`). A saved base that did not answer is retried once with `/v1` appended, so old local setups keep working; the winner is cached per address.
- Hand-typed model ids are saved (max 50, no spaces) and merged with the listed ones; they show even when `/models` fails.
- A preset select (OpenRouter, Gemini, DeepSeek, Groq, Together, Custom) only fills the URL. The form also has an API key field (blank keeps the saved key, shows the last 4) and a Model ids field.
- The key is registered for log redaction (`rememberSecret`); listed models reach `noteModels`, so their windows are used.

Finding ids: MA-2-1 to MA-2-7.

## Tests
- `packages/server/src/plugins/local/hosted.test.ts` (11) and `packages/desktop/src/test/hostedPresets.test.ts` (3); existing local tests still pass.
- `hostedBehaviour.test.ts` (5) imports only names the parent also exports. Proof (commit, check out the parent's `runtime.ts` and `index.ts`, run, restore): on parent f1961cda9, 4 of 5 fail for behaviour (Bearer, base as typed, caps, key following a host change); the chat-Bearer one is a regression guard (chat already sent the key). With the fix, 30 pass across `src/plugins/local`.
- A saved key is kept on an endpoint change only when the new URL is identical to the saved one (build's rule; the package's same-origin rule was dropped in round 3). Any other URL with a blank key drops it. Chat uses build's `keyForBase`, which also matches a cached resolved /v1 base (test in `hostedBehaviour.test.ts`).

## Behaviour the owner will notice
- Settings, Models, Other server shows Preset, API key and Model ids fields.
- Saved addresses are no longer rewritten to end in `/v1` unless they need it.

- Round 4: the Preset picker uses the ui Select (fixes native-mac guard G-17); behaviour unchanged.

## Screenshots
None taken (form-only change).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
