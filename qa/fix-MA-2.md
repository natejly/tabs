# MA-2: Hosted OpenAI-compatible servers through "Other server"

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/ma-2`, branch `feat/ma-2-other-server`, from origin/build f1961cda9.

## Scope

Make the Local route's "Other server" work with hosted endpoints (OpenRouter, Gemini's OpenAI-compatible endpoint, DeepSeek, Groq, Together). One endpoint only.

Kept from the 2026-11-28 cut (PR #1263, DECISIONS.md): no new provider plugin, no list of endpoints, no provider-registry hook, no `splitModel` or router change, no new pasted-key provider. Several endpoints at once stays an open owner question. All changes are inside `packages/server/src/plugins/local/` plus the Settings form and `api.ts` in the desktop renderer.

## Findings

| id | status | file:line | fix plan |
|---|---|---|---|
| MA-2-1 models request sends no key | confirmed | `local/runtime.ts:52-64` (`getJson`, `get`), `:87` (`listAt` calls `getJson` with no headers), `:61-67` (`detectRuntime` probe) | `listAt` and the "Other server" probe take an optional key and send `Authorization: Bearer`. Chat already sends it (`runtime.ts` `post`; `fireworks.ts` `postJson` with `key()`), so only the list and probe change. Bearer is sent only for the `openai-compat` runtime, never to Ollama, llama.cpp, LM Studio or MLX |
| MA-2-2 `/v1` is forced on the base | confirmed | `local/runtime.ts:95-100` (`baseFor`), `:67` (probe strips `/v1` then adds it) | Use the typed base as it is (so `https://generativelanguage.googleapis.com/v1beta/openai` and `https://openrouter.ai/api/v1` work). Back-compat: a saved base that does not end in `/v1` is resolved once by probing `<base>/models` first and, if that does not answer 200/401, `<base>/v1/models`; the winner is cached per endpoint and is the base used for list and chat (`served` map already carries a base per model). A saved `http://127.0.0.1:8000` keeps working |
| MA-2-3 no hand-typed model ids | confirmed | `local/index.ts:17-36` (`Saved` has only url, enc, last4), `:204` (route body has url and key only) | `Saved` gains `models: string[]` (trimmed, deduped, max 50, each max 200 chars, no spaces). `PUT /api/local-endpoint` takes `models`. `listedLocal` merges them with the listed ones (listed wins a duplicate, a hand-typed id is added with label = id, no window). They show even when the list call fails (hosts without `/models`) |
| MA-2-4 key not registered for log redaction | confirmed | `local/index.ts:26-30` (`localKey` returns the opened key; `rememberSecret` is not called, unlike every other sealed secret) | `rememberSecret` in `localKey` and in `saveEndpoint` when a key is saved. Test: a log line that contains the key is redacted |
| MA-2-5 listed models reach `noteModels` only when the picker reads them | confirmed (partly) | `providers/keys.ts:46` calls `noteModels` for local; `listedLocal` (`local/index.ts:~165`) and the 30 s poll (`:~232`) do not, so a Bot on `local:<id>` after a restart uses the default window until a picker read | Call `noteModels` inside `listedLocal` for the merged list (hand-typed ids with no window carry no caps). No change to `keys.ts`. The window then comes from the `context_length` / `context_window` list fields the code already reads (`reported`) |
| MA-2-6 probe timeout too short for a hosted host | confirmed | `local/runtime.ts:49` `TIMEOUT = 400` ms for `get` | The `openai-compat` probe uses the 3 s list timeout. Local probes stay at 400 ms |
| MA-2-7 no preset select and no key or model fields in the form | confirmed | `desktop/.../pages/SettingsAdvanced.tsx:168-186` (URL input only), `api.ts:619` (`saveLocalEndpoint(url, key?)`) | Form gets: Preset select (OpenRouter `https://openrouter.ai/api/v1`, Gemini `https://generativelanguage.googleapis.com/v1beta/openai`, DeepSeek `https://api.deepseek.com`, Groq `https://api.groq.com/openai/v1`, Together `https://api.together.xyz/v1`, Custom), URL, API key (password field, shows "Key saved, ends in 1234" from `last4`, blank keeps the saved key), Model ids (text, comma or space separated). The preset only fills the URL. Preset list is a plain data array; no host logic anywhere else |
| key returned to the client | refuted as a risk now | `local/index.ts:~236` GET returns `last4` only | Keep. Add the test so it cannot regress. GET `/api/local-runtimes` also returns `models` (ids are not secret) |
| owner-only | already fixed | `local/index.ts:~239` `denyNonOwner`; `routeclass.test.ts:187,745` | Keep. Add a test for the new body fields from a non-owner |
| stale comment at `models.ts:11-13` | out of scope | the design assigns it to MA-2, but the cut says no `splitModel` change; a comment-only fix is allowed | Fix the comment only if it is wrong after reading; no behaviour change |

## Behaviour after the change

- Saved base used as typed. If it does not answer, one retry with `/v1` appended (old saved locals). Both are silent; no new setting.
- Key: sealed (AES-256-GCM, existing `seal`), only `last4` returned, `rememberSecret` on use, never in a URL or log. The agent cannot set URL, key or models: the route is `denyNonOwner`.
- Chat already uses `Authorization: Bearer <key>` against the resolved base (`createFireworks` -> `postJson`).
- Hosted ids with a slash (`google/gemini-2.5-flash`) are kept whole by `niceLabel` only for the label; the id sent is the full id. A test covers an id containing `/` and `:`.
- Caps: window from the list fields; vision, tools and reasoning are unknown, so the honest default stays (no screen tool). MA-3 adds the rest.

## Tests planned (all on a fake HTTP server, in `local/runtime.test.ts`, `local/discover.test.ts`, and a new `local/hosted.test.ts`)

1. Bearer required on `/models` and on `/chat/completions`: a fake that 401s without the header; list returns the models, chat succeeds. Without a key the list is empty and the endpoint reports 401 (up, not usable).
2. Base as typed, including `.../v1beta/openai` and `https://host/api/v1`: the requested URL is exactly `<base>/models`; no `/v1` inserted.
3. Back-compat: a saved `http://127.0.0.1:PORT` whose server only serves `/v1/models` is listed and chatted through `/v1`; the resolved base is cached.
4. Key never returned: `PUT` with a key, then `GET /api/local-runtimes` has `last4` and no key text anywhere in the JSON; the stored `kv` row holds only the sealed value.
5. Non-owner `PUT` is refused (403) with the new fields.
6. Hand-typed ids are listed, deduped against the list, kept when `/models` fails, and validated (spaces, too long, more than 50).
7. Caps: after `listedLocal`, `capsOf('local:<id>').contextWindow` equals the list's `context_length`, without a picker read.
8. Redaction: after `localKey` runs, `redact` hides the key.
9. Local runtimes unchanged: Ollama, llama.cpp, LM Studio and MLX probes send no Authorization header.
10. Renderer: preset fills URL only (key and ids untouched); blank key keeps the saved key; model-id parsing. A Playwright or unit test on the form, whichever the existing SettingsAdvanced tests use.
11. Each fix test must fail on the parent commit (proved per pkg-common).

Gated or manual (needs a real hosted key; not run in the isolated root): one real list and chat with a hosted endpoint, streaming and one tool call. Unverified: whether each host accepts `stream_options.include_usage`; the chat client already sends it. Record the result in the QA round, not here.

## Risks

- Probe order for old saved bases adds up to one extra request on first use; cached afterwards. An endpoint edit clears the cache.
- A hosted host that rejects `stream_options` fails every chat. Not guessed at: no per-host code is allowed. If the manual check finds one, report it as an owner call.
- Hand-typed ids with no listed window use `LOCAL_DEFAULT_WINDOW`, which may be too small for a hosted model; the owner can set a window override in the existing model settings (MA-3 improves this).
- `hot` poll every 30 s now calls the hosted `/models` with a key: cheap, but it is a request to a third party. It runs only when an endpoint is saved, as today.

## Owner calls

None new. Decided from DECISIONS.md (line 190): one endpoint, no new provider, keep the cut. Open question for later, unchanged: several hosted endpoints at once.

## Review blockers (from PACKAGES-R1)

A new pasted-key provider, an endpoint list, any router or `splitModel` change; a key printed, logged or returned; code for one host beyond its preset URL; breaking an existing saved local server.

## Round 1 (no review; spec scope)

Changed (all inside `plugins/local/` plus the renderer form):
- `packages/server/src/plugins/local/runtime.ts`: `get`/`getJson` take an optional key and send `Authorization: Bearer`; new `resolveBase` probes `<base>/models` (3 s timeout) and, for a saved base not ending in `/v1` that does not answer 200/401, retries `<base>/v1/models`; the winner is cached per address (`forgetResolvedBase` clears it). `baseFor('openai-compat')` returns the cached or typed base (no forced `/v1`). `detectRuntime`, `listAt`, `discoverLocal` carry the key; the key is only sent for `openai-compat`, never to Ollama, llama.cpp, LM Studio, MLX or LiteLLM. A non-JSON `/models` body now yields an empty list.
- `packages/server/src/plugins/local/index.ts`: `Saved.models`; `cleanModelIds` (trim, dedupe, max 50, max 200 chars, no spaces); `localKey` and `saveEndpoint` call `rememberSecret`; `PUT /api/local-endpoint` accepts `models` (owner-only as before) and drops the listing cache; `GET /api/local-runtimes` returns `models` (never the key); `listedLocal` merges hand-typed ids (listed wins a duplicate; shown even when `/models` fails) and calls `noteModels`, so the list's window reaches `capsOf` without a picker read.
- Renderer: `lib/hostedPresets.ts` (preset data array, `presetFor`, `applyPreset`, `parseModelIds`), `pages/SettingsAdvanced.tsx` (Preset select that only fills the URL, API key password field with "Key saved, ends in 1234", Model ids field), `api.ts` (`saveLocalEndpoint(url, key?, models?)`, `models` on the status type).

Tests: `local/hosted.test.ts` (11 tests: Bearer on list/probe/chat, base as typed for v1beta/openai, api/v1 and a bare host, `/v1` fallback and cache, key never returned and sealed at rest, non-owner 403, hand-typed ids merged/kept when down/validated, caps from the list, redaction, no Authorization to local runtimes), `desktop/src/test/hostedPresets.test.ts` (3). Existing `runtime.test.ts` and `discover.test.ts` still pass (25 tests in the three server files).

Not changed, with reasons: `models.ts:11-13` comment (read: still accurate, no `splitModel` change); `keys.ts` (the `noteModels` call moved into `listedLocal` instead). The 401 case: a host that answers 401 on `/models` without a key counts as up, so the typed base wins and no `/v1` retry is made.

Decisions: no per-host code; presets are a data array. Hand-typed ids use the typed or resolved base and carry no window (default window applies until MA-3). `settingsRegistry.test.ts` fails here on a base-branch issue (`devices.server` unregistered, and `React is not defined` when run outside the package script); neither touches this package.

Unverified (needs a real hosted key, not run): a real list and chat with a hosted endpoint, streaming, one tool call, and whether each host accepts `stream_options.include_usage`.

## Round 2 (review MA-2-1)

Merged origin/build (clean). Fixed:
- Blocking 1, key follows an endpoint change: `local/index.ts` `saveEndpoint` keeps `prev.enc` and `last4` only when the new URL has the same origin as the saved one (`sameOrigin`, an unparsable URL counts as different). Switching to another host with a blank key drops the key, so no Bearer goes to the new host and the form shows no "Key saved". Same host, other path keeps it.
- Blocking 2, tests that fail only on missing exports: new `local/hostedBehaviour.test.ts` imports only names the parent also exports (`listAt`, `detectRuntime`, `discoverLocal`, `chatAt`, `saveEndpoint`, `listedLocal`, `localKey`). Tests: Bearer on list and probe, base as typed (v1beta/openai, bare host), chat Bearer, caps from the list, key not following a host change (and kept on the same origin).

Proof (commit 95ad3438f; `git checkout f1961cda9 -- local/runtime.ts local/index.ts`, run, restore; tree clean after): on the parent 4 of 5 fail for behaviour (Bearer, base as typed, caps, key following). The chat-Bearer test passes on the parent: chat already sent the key there, it is a regression guard only. With the fix: 30 pass, 0 fail across `src/plugins/local/*.test.ts`.

Left (minor, not blocking): Preset select snapping back to the matching preset when choosing Custom; a renderer test for blank key keeps saved key; no message for a 401 from a wrong key; no way to clear a saved key; cold-start `localBaseFor` test (inconclusive in review).

Decision: same-origin (scheme, host, port) is the rule for keeping a key; no per-host code. (Superseded in round 3.)

## Round 3 (review MA-2-2)

Merged origin/build; one content conflict in `local/index.ts`, resolved keeping both sides.
- Key rule decided: build's identical-URL rule (`next.url === prev.url`) wins; the package's `sameOrigin` is removed. It is stricter, already shipped on build, and means a changed path also drops the key. `saveEndpoint` keeps the package's `models` parameter, `rememberSecret` and `forgetResolvedBase`.
- Chat and embeddings use build's `keyForBase`; `baseFor('openai-compat', url)` returns the cached resolved /v1 base, so `keyForBase` matches both the typed and the resolved base. `listAt`, `detectRuntime` and `discoverLocal` keep the package's `key:` argument (`makeRuntime.live` passes it only for openai-compat).
- Tests: `hostedBehaviour.test.ts` test 5 now expects identical-URL retention (other path drops the key) plus a new `keyForBase` test (typed base matches; other port and Ollama base do not). `endpointkey.test.ts` (build's) updated: the base is used as typed, so chat goes to `<base>/chat/completions`, not `/v1/...` (package rule MA-2-2).
- Verified on the merged tree (round 3): `src/plugins/local/*.test.ts` 33 pass, 0 fail; server and desktop typechecks pass; `pnpm test:scoped --no-e2e`: 2 failures, both in `claude-code/browsermcp.test.ts` (extra `continue_on_machine` tool in an allow-list assertion), a file this package does not touch, from build.

## Round 4 (review MA-2-int1223)

Merged origin/build (2b054bbe1) cleanly. Blocking item fixed:
- native-mac-guards G-17 (raw `<select>` outside ui/): the hosted Preset picker in `packages/desktop/src/renderer/src/pages/SettingsAdvanced.tsx` now uses the ui `Select` (same preset options from `HOSTED_PRESETS`, same `applyPreset` URL-only behaviour; keyboard reachable through the Select's own keys). No guard limit or baseline changed.
- Proof (commit fa9bf5343): with the previous version of the file restored, `native-mac-guards.test.ts` fails G-17 (26 pass, 1 fail); with the fix 27 pass, 0 fail. The file was restored and the tree is clean.
- Verified: desktop typecheck passes; `pnpm test:scoped --no-e2e` passes (28 + 3 tests, 0 fail).
- Left: none. Decision: the guard test is the regression test; no new test needed.
