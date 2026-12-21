# TAB-2b: native fill-in-the-middle for local runtimes

Server only, inside `S/plugins/local/complete.ts` (S = packages/server/src). Source: design/tab-complete.md section 5.5 item 1 and section 10 "TAB-2", narrowed by DECISIONS.md "Tab completion calls" 5 and 7.

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/tab-2b`, branch `feat/tab-2b-local-fim`, cut from `feat/tab-2-server-hooks` (e39d0daf6) with `origin/feat/ma-2-other-server` (862729add) merged as fd783be2f (clean, no conflicts). Dependencies installed. No product code changed in this step; worktree clean. First push: `git push -u origin feat/tab-2b-local-fim`. Stacked: it carries TAB-2 and MA-2 commits, so it merges after both.

## Scope
Add three native wires to `createLocalComplete` (exports stay `createLocalComplete`, `complete`, `canComplete`), chosen by probe from the base the router already passes (`localBaseFor`, which for an "Other server" is the base MA-2's `resolveBase` stored):
1. Ollama `POST <origin>/api/generate` with `suffix`.
2. llama.cpp `POST <origin>/infill`.
3. `POST <base>/completions` (OpenAI-compatible) with `suffix`.
4. Fallback to the existing chat-completions `completeChat` (TAB-2) on any of the above failing.

Out of scope: any new config field, any hard-coded FIM token, `runtime.ts`, `caps.ts`, `TurnRequest`, the plugin and route (TAB-3), strategy caching across requests beyond this client (the plugin's `fimcache.ts` in TAB-3 may add its own).

## Verification of the llama.cpp README (the UNVERIFIED items)
Read the llama.cpp `tools/server/README.md` (master; the repo pins no README, and the installed `llama-server` is `1.0.0 (build 12359, b1b770d90)`, so master is the nearest readable source and the tag text was not fetchable, a 404 on `b8359`; treat anything below as master's wording, re-check against the installed build in manual QA).
- **`/infill`: documented.** Body: `input_prefix`, `input_suffix`, optional `input_extra` (`[{filename,text}]`), optional `prompt` (text after the FIM-middle token), plus every `/completion` option (`n_predict`, `stop` array, `stream`, `cache_prompt`). The server builds the template from the model's own FIM tokens, so no token is written by us. Response is the `/completion` shape: `content`, `stop` (bool), `stop_type` (`limit` means it hit `n_predict`). The README names no status or message for a model without FIM tokens: UNVERIFIED. Plan: treat any non-2xx as "unsupported" and fall back.
- **`/v1/completions` with `suffix`: not documented** for llama.cpp. Only `prompt`, `max_tokens`, llama.cpp extras and `choices[0].text` appear in what was read; `suffix` is UNVERIFIED there. Plan: send it as the OpenAI field; if the server ignores it we cannot tell from the status, so the route is tried only when neither Ollama nor llama.cpp was recognised, and a reply is accepted as is. A server that errors on `suffix` falls back to chat.
- **Ollama `/api/generate` `suffix`:** documented in docs/api.md (research 2-research.md line 58): `suffix`, `options.stop`, `options.num_predict`, `stream: false`. The page does not list which models accept it; a model without insert support answers 4xx, which falls back. The reply field is `response`; `done_reason` `length` means truncated.

## Probe (no new config, no hard-coded tokens)
`probeStrategy(base, fetch)` once per (origin) and kept in a module-level `Map` for the process, cleared on error ("probe only"):
- origin = the base with a trailing `/v1` (and slashes) stripped.
- `GET <origin>/api/version` 200 JSON with `version` -> `ollama`.
- else `GET <origin>/props` 200 -> `llama`.
- else `completions` (route tried lazily; first 4xx/404/405/501 marks the origin `chat` for the session).
- Probes have a short timeout (1 s), run in parallel with nothing else, and never throw (a network error means `chat`). They carry the same bearer key as chat (never logged).
Per-model failure (400/4xx/501, or an empty or malformed body) is remembered per (origin, model) as "no native FIM" and the request is answered by chat in the same call, so the caller sees one result. Aborts and timeouts (`req.signal`) do not fall back and do not mark the model.

## Wire bodies (all `stream: false`, no tools, never the user text in a URL)
| route | body | text read from | truncated when |
|---|---|---|---|
| Ollama `/api/generate` | `{ model, prompt, suffix, stream:false, options:{ num_predict: maxTokens, stop } }` (+ `system` when given) | `response` | `done_reason === 'length'` |
| llama.cpp `/infill` | `{ input_prefix: prompt, input_suffix: suffix, n_predict: maxTokens, stop, stream:false, cache_prompt:true }` (model not sent; the server holds one) | `content` | `stop_type === 'limit'` |
| `/completions` | `{ model, prompt, suffix, max_tokens, stop, stream:false }` | `choices[0].text` | `finish_reason === 'length'` |
`suffix` is sent only when the request has one and the strategy is native; with no suffix the chat route is used (a plain continuation gains nothing from FIM). `stop` omitted when empty. `onUsage` filled from `prompt_eval_count`/`eval_count` (Ollama), `tokens_evaluated`/`tokens_predicted` (llama.cpp), `usage` (completions); zeros when absent so the ledger row exists. Output goes through the existing `cutAtStop` as a safety cut. Post-processing (fences, suffix echo) stays the plugin's (TAB-3).

## canComplete
Unchanged contract: `fast` when `base` resolves, `no` when it throws. Pure lookup, no probe (a probe is async).

## Findings to confirm (TAB-2b items from the design)
| # | status | where now | fix plan |
|---|---|---|---|
| 1. Ollama `suffix` wire | confirmed missing | `plugins/local/complete.ts` only calls `completeChat` (`/chat/completions`); `runtime.ts` `chatAt` is chat only | `/api/generate` strategy above |
| 2. llama.cpp `/infill` | confirmed missing; params now read from README (see above) | same | `/infill` strategy above |
| 3. `/v1/completions` with `suffix` | confirmed missing; `suffix` UNVERIFIED for llama.cpp | same | route tried only for unrecognised servers, falls back to chat |
| 4. Probe from MA-2's `resolveBase` base, no new field | confirmed possible | `resolveBase` (`runtime.ts:79`) returns `{ base }`, memoised in `resolvedBases`; `localBaseFor` (`plugins/local/index.ts:125`) hands the router that base; `baseFor` for Ollama is `http://127.0.0.1:11434/v1`, for llama `http://127.0.0.1:8080/v1` | probe by origin as above; `complete.ts` imports nothing from `runtime.ts` (base arrives as a function), so no edit to `runtime.ts` |
| 5. Fallback to chat on 400 or "unsupported" | confirmed missing | none | per-model memo plus same-call chat answer |

Already fixed: none. Refuted: none.

## Tests planned (new `plugins/local/complete.test.ts`, a fake local HTTP server on an ephemeral port in 48000-48989 via `listen(0)`; no model or provider name, ids like `fake-fim`)
1. Ollama fake (`/api/version`, `/api/generate`): body has `suffix`, `options.stop`, `options.num_predict`, `stream:false`, no `tools`/`messages`; text and `truncated` read; usage recorded.
2. llama fake (`/props`, `/infill`): body has `input_prefix`, `input_suffix`, `n_predict`, `stop`, no `tools`; `stop_type: limit` -> truncated.
3. Unknown fake (`/completions`): body has `prompt`, `suffix`, `max_tokens`, `stop`, no tools; `finish_reason: length` -> truncated.
4. Fallbacks: Ollama `/api/generate` 400 "does not support insert" -> chat body served in the same call, memo means the next call skips `/api/generate` (call counter); llama `/infill` 501 -> chat; `/completions` 404 -> chat; a 200 with malformed JSON -> chat.
5. No suffix on the request -> chat route, no native call.
6. Abort: `req.signal` aborted mid native call rejects, no chat call, model not marked.
7. Probe cache: two requests, one probe; probe network error -> chat, nothing thrown; key sent as bearer on probe and call.
8. Hard-coded token guard: grep-style test over `complete.ts` source for `<|fim` / `<fim` / `fim_` token text (fixture is data in the test, scanned only, nothing executed).
9. Existing `providers/complete.test.ts` router-to-local wire test and `claude.complete.test.ts` stay green; typecheck server clean.
Proof of failure: commit, `git checkout fd783be2f -- packages/server/src/plugins/local/complete.ts`, tests 1 to 7 fail; restore with `git checkout HEAD --`.

## Risks
- llama.cpp error behaviour for a no-FIM model and `/v1/completions` `suffix` are UNVERIFIED; fallback on any non-2xx covers it, and manual QA with a real FIM model on the installed build (1.0.0, b12359) is a QA line, not a test.
- A server that accepts `suffix` but ignores it returns a normal-looking reply; the plugin's suffix-echo filter and the "ignores the suffix" fallback belong to TAB-3.
- Ollama on a custom port: probe by origin of the base, so it still works; an Ollama behind a path prefix is treated as chat (probe misses).
- Edits only `complete.ts` plus its test, so MA-2 and TAB-2 conflicts are none; rebase never, merge origin/build later.
- Review blockers to avoid: provider or model names in code or tests, hard-coded FIM tokens, a new config field, an edit to `runtime.ts`.

## Owner calls
None open. Decided: probe by origin with `/api/version` then `/props`; `/completions` only for unrecognised servers; fall back on any non-2xx.

## Round 1 (build, no review)
Changed: `packages/server/src/plugins/local/complete.ts` (rewritten, same three exports) and new `plugins/local/complete.test.ts`. Commit 5c04138e2.
- Probe `probeStrategy` per origin (1 s timeout, never throws, bearer key sent), cached in a module Map only when the probe got an answer; a network error leaves no entry and chat answers. `/api/version` JSON with `version` -> ollama, `/props` 200 -> llama, else `completions`.
- Native wires exactly as the table above; usage zeros when absent; `cutAtStop` safety cut; truncated is dropped when our own stop cut the text.
- Fallback: any non-2xx, network error, malformed JSON or wrong shape -> `(origin, model)` added to a no-native set and chat answers in the same call. Abort or timeout throws and marks nothing. A 404/405/501 on `/completions` marks the origin chat-only.
- No suffix -> chat, no probe. `runtime.ts`, config, caps untouched. No FIM token text in source (a test scans for it).
Decisions: model id sent is `splitModel(req.model).id`; llama `/infill` omits the model. A server with a path prefix is treated as unrecognised, so `/completions` is tried then chat.
Tests: 15 in `complete.test.ts` (Ollama, llama, completions wires; stop omitted and cut; 400, 501, 404 and malformed fallbacks; no-suffix; abort; probe cache and bearer; probe errors; canComplete; token guard). Proof: with `complete.ts` restored to fd783be2f, 9 of 15 tests in the file fail (the wire, fallback-memo, abort and probe-cache tests); restored with `git checkout HEAD --`, tree clean.
Left: real-model manual QA on llama-server 1.0.0 (b12359) for a no-FIM model's error status and `/v1/completions` `suffix` (UNVERIFIED, a QA line).

## Round 2 (review TAB-2b-1)
Changed: `plugins/local/complete.ts` and `complete.test.ts`, commit ad9597c9d (parent 277f44f3d).
1. Probe cache: `probe` treats a network error, timeout or 5xx as "no answer"; `probeStrategy` returns undefined and caches nothing when neither probe got an HTTP answer below 500; `completions` is cached only after a real answer (e.g. 404). Chat answers that call; the next call probes again.
2. No-native marks: `nativeCall` returns `'unsupported'` only for 400, 404, 405, 422, 501 and malformed or wrong-shape 200s; 401, 408, 429, other 5xx and network errors return undefined (chat this call, nothing remembered). Marks live in a Map with a 10 minute TTL (`NO_NATIVE_TTL_MS`).
3. `pnpm test:scoped --no-e2e` slots failures: PRE-EXISTING on origin/build bf76608f6. Run in a detached scratch worktree of origin/build: `src/slots.test.ts` 16 pass, 3 fail (the same three: provider list gains `workflows`; the always-on Workflows plugin landed in build after the slots test fix 60b8aba70). Not TAB-2b code; not fixed here (outside scope; belongs with build). Scratch worktree removed.
Tests (4 new, 19 in file): server down then Ollama up -> native; 5xx probes then Ollama -> native; 503/429/401/network do not mark; 422 marks and the mark expires after the TTL (mocked Date).
Proof: with `complete.ts` at 277f44f3d, the 4 new tests fail (14 to 17 in the log). Restored with `git checkout HEAD --`, tree clean.
Verify: complete.test.ts plus providers/complete.test.ts 29 pass 0 fail; tsc server exit 0; `test:scoped --no-e2e` exit 1 with exactly the 3 pre-existing slots failures, all else passing (server 508 pass, other package 8 pass).
Minor left: `/props` 401 with a key set still reads as "not llama"; probes ignore `req.signal` (up to 2 s wait on cancel); path-prefixed servers stay unrecognised.