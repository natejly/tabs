# TAB-2: one-shot completion capability on the model clients, silent budget sources

Server only, generic hooks. Source: design/tab-complete.md section 10 "TAB-2" (written at 68a506a21), narrowed by DECISIONS.md "Tab completion calls" 5 and 7.

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/tab-2`, branch `feat/tab-2-server-hooks`, cut from `origin/fix/qa-qf-i` (ee6274d5c). The branch still tracks origin/fix/qa-qf-i: the first push must be `git push -u origin feat/tab-2-server-hooks`. `origin/build` has moved on this branch's files (claude.ts, providers/fireworks.ts, providers/router.ts, plugins/local/index.ts, plugins/local/endpointkey.test.ts; small edits). Merge origin/build once the INT-1222 batch lands, keeping both sides.

## Scope (after the narrowing)
1. `CompletionRequest`, optional `complete?(req)` and `canComplete?(model)` on `ClaudeClient` (claude.ts:80).
2. `withGuards` wiring: halt, budget, ledger row, trace.
3. `SILENT_BUDGET_SOURCES` exported `Set`, read by `before()`.
4. `ctx.claude.complete` and `ctx.claude.canComplete` for plugins.
5. `complete()` for the clients that need nothing from MA-2: the ChatGPT-login/OpenAI client (Responses API), the generic chat-completions client in fireworks.ts, the router, and the plan and Cursor/Grok clients (answer `no`).
6. A chat-completions `complete()` for the local client in the new `S/plugins/local/complete.ts`. It reuses today's helpers (`postJson`, `sysText`, `usageOf` from providers/wire.ts) and does not edit `plugins/local/runtime.ts`. The base comes from `localBaseFor` through the router's existing `localBase` argument, so nothing depends on MA-2's `resolveBase` yet (TAB-2b swaps in the probe).

Out of scope: Ollama `suffix`, llama.cpp `/infill` and `/v1/completions` (TAB-2b); the plugin, the route and the per-day cap (TAB-3); any change to `TurnRequest`, `caps.ts`, `S/plugins/types.ts`, `loop.ts`. No owner latency spike (call 5): the ChatGPT-login client answers `slow` until measured in product.

## Findings to confirm (design TAB-2 items 1 to 4)

| # | status | where now | fix plan |
|---|---|---|---|
| 1. `TurnRequest` has no `max_tokens` or `stop`; the Anthropic stream hard-codes 64000 | confirmed | `TurnRequest` and `ReviewRequest` in claude.ts:~40-75 (no such fields); `max_tokens: 64000` at claude.ts:203 in `createClaude().stream`. Chat-completions and Responses bodies (`toChatRequest` fireworks.ts:17, `toResponsesRequest` openai.ts:19) set no cap either. The only free-text route is `stream` with `tools: []` (claude-code/autotitle.ts). | Do not touch `TurnRequest` or the 64000. Add the separate `CompletionRequest` below; each client's `complete` sets its own small cap and stop on the wire. |
| 2. Router can expose an optional `complete(req)` per client; what each client offers | confirmed, with a correction | `createRouter` returns an object literal with `stream`, `review`, `runsUnattended`, `limitedUntil`, `interrupt`, `prewarm` (router.ts:~37-56). It builds only two clients itself: `openai` (`createOpenAI`) and `local` (`createFireworks` with `name: 'Local'` and a `localBase` function); `fireworks:` is no longer a provider the router picks, so `createFireworks` serves only Local. `plugins/local/runtime.ts:156` `chatAt` is /chat/completions only (no suffix, infill or /v1/completions: confirmed, those are TAB-2b). `claude-plan/client.ts` (782 lines, `runsUnattended: () => deps.enabled()` at :769, `limitedUntil` at :770, spawns one CLI per call) and Cursor/Grok (reached through `providerClient(id)` in cliclient.ts, gated by `ATTENDED`). | Router `complete` picks the client by prefix like `stream`. `canComplete(model)`: `claude-cli` and `cursor:`/`grok:` return `no` with no client call (so a missing client cannot throw); `openai` delegates (`slow`); `local` delegates (`fast`). |
| 3. `before()` is the only budget gate with a silent list | confirmed | claude.ts:361-371: five sources hard-coded at :365 (`activity`, `botid`, `crew-floor`, `crew-novelty`, `thread-title`). `NO_FALLBACK_SOURCES` at :333 is a different set (retry policy) and stays as is. `featureOf('inline-complete')` falls into `background` (protocol index.ts:~647), so completions share the background cap, the per-Bot and total caps and can reach the global hard stop. | Export `SILENT_BUDGET_SOURCES = new Set([...the five])`; `before()` does `SILENT_BUDGET_SOURCES.has(source)`. Behaviour of the five unchanged. Plugins add their own source at load (TAB-3), so the set is a plain mutable `Set`. No new `BUDGET_FEATURE`. |
| 4. Does the plan or ChatGPT-login client record cost for a tiny call; what Cursor and Grok do with a new source | resolved from code | Ledger: `Usage.record` (usage.ts:98) writes a `usage` upsert and a `usage_calls` row for every call and sets `usd` to 0 for `subscription` and `local` billing (usd = 0 on the ChatGPT plan). So the row and its count exist, the price does not: TAB-3's 1,500-requests-a-day failsafe is the cap that works for plan billing. Cursor and Grok: `ATTENDED = user, task, triage` (cliclient.ts:10); a new source such as `inline-complete` is not attended, so they stay unusable. The Claude plan client's `runsUnattended` is `deps.enabled()` regardless of source, but one CLI spawn per call and `MAX_REVIEWS = 2` make it wrong for completions. | All three answer `canComplete` `no` from the router, and the clients themselves have no `complete`. A test pins this. UNVERIFIED and left as is: whether a real ChatGPT-login call carries `usage` on a 1-token reply (the plugin's request-count cap does not rely on it). |

Also confirmed: `ctx.claude` in ctx.ts:103 is the `withGuards` wrapper and the Ctx type is `ClaudeClient` (ctx.ts:47), so adding the two optional members to the interface and to the wrapper exposes them to every plugin with no change to `S/plugins/types.ts`. `createClaude` (the direct Anthropic client, now used only by `eval/`) gets no `complete`: nothing routes to it in production (`anthropic:` ids map to the plan in `splitModel`), and adding an uncovered 64000-free path there would be dead code.

## Design

### Contract (claude.ts)
```
export interface CompletionRequest {
  model: string
  prompt: string          // the text before the cursor, already framed by the caller
  suffix?: string         // text after the cursor, for clients that can use it
  system?: string
  maxTokens: number       // required: a completion is always small
  stop?: string[]
  signal?: AbortSignal
  source: string          // required: the ledger source, e.g. 'inline-complete'
  agentId?: string
  onUsage?: (t: Tokens) => void                              // set by withGuards
  paid?: { billing: BillingSource; reason?: PayReason; notice?: string } // set by the client
}
export interface Completion { text: string; truncated: boolean }   // truncated = hit maxTokens
ClaudeClient.complete?(req: CompletionRequest): Promise<Completion>
ClaudeClient.canComplete?(model: string): 'fast' | 'slow' | 'no'
```
Names carry no provider and no feature word. `TurnRequest` and `ReviewRequest` are unchanged.

### withGuards
`complete(req)`: `before(req.agentId, req.source, req.model)` (halt, then budget, silent when the source is in the set); `onUsage` records through `g.usage.record` with `billingOf(model, paid)` the way `review` does; one `g.trace` `model` row; rethrow errors untouched. No retry loop and no fallback model (a completion is dropped, not retried; the plugin owns back-off). Present only `...(inner.complete && { complete })` and `canComplete` forwarded when the inner has it, so fakes without it stay without it. `canComplete` is never guarded (it is a pure lookup).

### Clients
- `providers/fireworks.ts`: `toCompletionBody(req, model)` (exported, pure) builds `{ model, messages: [system?, user], max_tokens, stop?, stream: false }` with no `tools`, no `tool_choice`, no `reasoning_effort`; `suffix` is folded into the user message in tagged blocks only when the caller passed one (the fill-in-the-middle wire is TAB-2b). `createFireworks` returns `complete` (non-streamed `postJson` with `retries: 0`, a 30 s timeout, abort composed) and `canComplete: () => 'fast'`. `usageOf` feeds `onUsage`.
- `plugins/local/complete.ts` (new): `createLocalComplete({ key, fetch, base })` returning `{ complete, canComplete }` for local models, built on `toCompletionBody` and `postJson` with the `base(model)` function the router already receives. Does not import or edit `runtime.ts`. `canComplete` returns `fast` when `base` resolves and `no` when `base` throws "No local model server is running". The router uses it for `local:` models, so TAB-2b can later add probes inside this file.
- `providers/openai.ts`: `complete` posts to the Responses endpoint through the same `authed`/`payFor` path (so billing and the plan-versus-key rule are unchanged), `max_output_tokens`, `store: false`, `stream: false` or the existing `readResponse` stream, no tools, `reasoning.effort` `minimal` or `low` only if `capsOf(model).reasoning`. The Responses API has no `stop` field, so `stop` is applied client-side by a shared `cutAtStop(text, stop)` helper (placed in providers/wire.ts) after the reply. `canComplete: () => 'slow'` (call 5: unmeasured, badge only).
- `providers/router.ts`: `complete` and `canComplete` as in finding 2.
- `claude-plan/client.ts`, Cursor and Grok clients: no `complete`; `canComplete` `no` is answered by the router, so these files need no edit (unless the test shows a gap). The design lists client.ts under "Files touched"; the router answer makes that edit unnecessary, so the spec drops it.

### ctx
No `ctx.ts` source change beyond what the type already gives (verify with a typecheck test that `ctx.claude.complete` is callable on a `createCtx` result with a fake that has it). Listed in the design's files; kept only if the typecheck needs it.

## Tests (all on fakes; no real provider, no model name, no port 4000)
1. `claude.complete.test.ts`: fake client with and without `complete`: wrapper exposes `complete` only when the inner has it; `canComplete` forwarded.
2. A refused budget for a silent source (`inline-complete` added to the set in the test) throws `BudgetError`, writes no `budget_refusal` audit row, pauses no Bot, raises no alert. A non-silent source still audits and pauses (control). The five existing sources unchanged (a table test over all five).
3. Halted: `complete` throws `HaltedError` before the inner call (inner call count 0).
4. Ledger: a successful call writes one `usage_calls` row with `source` = the request source, local billing 0 usd; a failing inner call writes none; `onUsage` tokens recorded once.
5. fireworks and local wire bodies on a fake HTTP server (ephemeral port): `max_tokens` and `stop` present, no `tools`, no `tool_choice`, `stream` false; the reply text is returned; a 400 surfaces as `ProviderError` with status.
6. openai wire body through the existing fake fetch in openai.test.ts: `max_output_tokens`, `store: false`, no `tools`; `stop` cut client-side at the first match; billing/paid recorded as for `review`.
7. Router: `canComplete` returns `no` for `claude-cli:`, `cursor:` and `grok:` ids even with no client registered (no throw), `slow` for `openai:`, `fast` for a local id with a base and `no` when no local server runs; `complete` on a `cursor:` model rejects with a `ConfigError`-class error (never reaches the plan client).
8. `ctx.claude.complete` reachable from a plugin context (createCtx with a completing fake).
9. Existing suites must stay green: `claude.errors`, `claude.stream-failure`, `budget`, `router`, `fireworks`, `openai`, `providers`.

Proof of failure: commit tests with the code; check out the parent of the source commits over claude.ts and the client files and show tests 2 to 7 fail (missing export or missing method), then restore with `git checkout HEAD --`.

## Commits (generic hooks, each separate)
1. `SILENT_BUDGET_SOURCES` set and `before()` reading it, with test 2's table.
2. The `CompletionRequest`/`complete?`/`canComplete?` contract and the `withGuards` wiring, with tests 1, 3, 4, 8.
3. Chat-completions `complete` (fireworks.ts + local/complete.ts) and OpenAI `complete`, with tests 5, 6.
4. Router wiring and tests 7.

## Risks
- Merge with origin/build on claude.ts, fireworks.ts, router.ts and local/index.ts (small edits there now); re-merge after INT-1222, never rebase.
- TAB-2b edits the same new complete.ts: keep its exports small (`createLocalComplete`) so that branch only adds to it.
- MA-2 changes `runtime.ts` and local/index.ts; TAB-2 does not touch either, so no conflict expected with MA-2.
- The reasoning-effort field on the Responses call may be rejected by some models: send it only when `capsOf` says the model reasons, as `stream` does, and do not add retries.
- A 30 s fetch timeout is generous for a completion; the caller's `signal` (TAB-3 aborts by streamId) is the real cut. The plugin owns the 1.5 s p50 pause rule.
- Review blockers to avoid: a provider name in the plugin-facing types, a feature name in claude.ts, a changed `TurnRequest`, a new default `max_tokens` on other calls, edits to `caps.ts`.

## Owner calls
None open. Decided here from DECISIONS.md: ChatGPT-login reports `slow` (call 5); Claude plan, Cursor and Grok report `no` (call 2); no silent cloud model is the plugin's rule (call 1), not this package's; `createClaude` gets no `complete` (dead path); no new `BUDGET_FEATURE` (background cap shared, design item 3).

## Round 1 (no review; finished the spec's scope)

Start: worktree was clean at ee6274d5c; merged origin/build (clean, no conflicts) as d734013c0; `pnpm install --frozen-lockfile` was needed (no node_modules).

### What changed (commit e39d0daf6, all in `packages/server/src`)
- `claude.ts`: `CompletionRequest`, `Completion`, optional `complete?`/`canComplete?` on `ClaudeClient`; exported mutable `SILENT_BUDGET_SOURCES` (the five sources) read by `before()`; `withGuards` `complete` (halt, budget, `onUsage` -> `usage.record` with `billingOf`, one `model` trace row, no retry, no fallback) and `canComplete` forwarded, both present only when the inner has them. `TurnRequest`, `ReviewRequest`, `NO_FALLBACK_SOURCES` untouched.
- `providers/wire.ts`: `cutAtStop`.
- `providers/fireworks.ts`: `toCompletionBody`, `completeChat` (shared non-streamed chat-completions call, 30 s timeout composed with the caller's signal, `retries: 0`), `complete` and `canComplete: 'fast'` on `createFireworks`.
- `providers/openai.ts`: `complete` (Responses body: `max_output_tokens`, `store: false`, no tools, `reasoning.effort: low` only if `capsOf` says it reasons; the endpoint is read through the existing stream reader because the plan endpoint only streams; stop applied client-side) and `canComplete: 'slow'`; goes through `authed`, so plan-versus-key billing is as for `review`.
- `plugins/local/complete.ts` (new): `createLocalComplete({ key, fetch, base })` -> `{ complete, canComplete }`; no `runtime.ts` edit.
- `providers/router.ts`: `canComplete` (openai `slow`, local `fast`/`no` by base, everything else `no` without touching a client) and `complete` (openai, local; otherwise `ConfigError`).
- No edit to `ctx.ts`, `claude-plan/client.ts`, cursor/grok clients, `caps.ts`, `TurnRequest` or `loop.ts`.

### Tests
- `claude.complete.test.ts` (6): spec tests 1, 2 (silent source: BudgetError, no audit, no pause; control source audits and pauses; table over the five), 3, 4, 8.
- `providers/complete.test.ts` (10): spec tests 5, 6, 7, plus `cutAtStop`, truncation flags, and a router-to-local wire test.
- Proof they fail without the fix: source files restored to d734013c0 (see the result below) and both files run; restored to HEAD afterwards.

### Left out / decisions
- Wire tests use a fake `fetch`, not a fake HTTP server on a port: the clients take an injected fetch, so the wire body is asserted identically with no port and no listener.
- The spec's four commits were folded into one: the edits interleave in `claude.ts`, and splitting would leave commits that do not typecheck.
- UNVERIFIED: whether a real ChatGPT-login call carries `usage` on a short reply; `onUsage` is always called (zeros if absent) so the ledger row exists regardless.
