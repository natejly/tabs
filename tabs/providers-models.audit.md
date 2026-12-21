# Tabs audit: model provider clients, routing, usage accounting

Checkout: `/Users/natejly/Desktop/personal-agent/wt-graph` (detached at origin/build fcaede318). Read-only audit; no tests, builds or CLIs were run. Paths below are relative to the checkout.

## What production actually routes to

Since commit 7a1a93e3b ("Remove pasted API-key providers and claude-code apiKey auth") the router (`packages/server/src/providers/router.ts`) serves only:

- `claude-cli:` the owner's `claude` CLI (Claude plan), `plugins/claude-plan/client.ts`
- `openai:` the ChatGPT login, Responses API, `providers/openai.ts` + `plugins/chatgpt/pay.ts`
- `local:` any OpenAI-compatible local server, through `providers/fireworks.ts` with name "Local"
- `cursor:` / `grok:` the Cursor and Grok CLIs as chat models, `plugins/cli-chat/`

`createClaude` (direct Anthropic Messages API, `claude.ts`) is reached only from `eval/automode.eval.ts`; the hosted Fireworks path is dead. `splitModel` maps `anthropic:`, `fireworks:`, custom slugs and bare ids to the Claude plan. Findings are weighted for the live paths.

## Findings

### providers-models-01 (high, reliability): Claude plan session slots stay pinned for 6 hours after a turn that ends on a tool call; four of them block every new Claude-plan chat

`packages/server/src/plugins/claude-plan/client.ts:516` (`room()`), with `outstanding()` at :218 and `touch()` at :291.

`room()` evicts only sessions that are `!busy && !outstanding(x).length`, and a session with an unanswered tool call gets a 6 h TTL (`OUTSTANDING_MS`). That is right while the loop is still running the tool, but the client never learns that a turn ended without another `stream` call. The loop ends turns that way in normal use:

- an `endsTurn` tool (`loop.ts:1807`): crew `pass` (`plugins/crew/room.ts:42`), the plan widget (`plugins/core/widgets.ts:128`), three mission tools (`plugins/missions/tools.ts:32,43,54`)
- owner Stop while a tool is running (no `stream` call is waiting, so `wait()`'s abort handler never drops the session)
- "out of tool rounds" (`loop.ts:1739`), `loop_detected` (:1774), `denials_stop` (:1817, :1822), a budget/halt error before the next call, or the fallback model answering the later rounds

Each of those leaves one CLI process holding a live slot until the same chat talks again or 6 hours pass. Subagent sessions (`sub:<id>`) and crew-thread sessions are often never used again. With four pinned (`MAX_LIVE = 4`) every new Claude-plan session fails with `ConfigError('Too many Claude plan chats are running at once. Finish or stop one first.')`: not retried, no fallback, and nothing is visibly running for the owner to stop.

Concrete: a crew of four Claude-plan Bots where all four `pass` in one round; the owner then opens their main chat after its 10-minute idle drop and gets "Too many Claude plan chats". Or: the owner hits Stop while three workers are mid-tool.

Separately the cap fails hard instead of waiting: a parent turn plus the default `subagentMaxConcurrent` 4 workers is five sessions, so the fourth worker fails at once (`tools/task.ts:50`, `protocol/src/index.ts:415`).

Why untested: `client.test.ts` "turn: adopting a pooled process counts against the live-session cap" (~:620) asserts the unevictability as intended; no test ends a turn without answering the call. The cli-chat client (`plugins/cli-chat/client.ts:244`) evicts any run with no waiter, so the two clients disagree.

Smallest fix: in `room()`, when nothing is evictable, drop the least recently used session that is `!busy` (a seed respawn already carries pending results, so a live turn survives it, as the compaction path relies on). Better: add an optional `ClaudeClient.release(agentId, sessionId)` the loop calls from its turn-end `finally`, and make a full cap wait briefly instead of throwing.

Confidence: high on the mechanism, medium-high on frequency.

### providers-models-02 (medium, bug): the Claude sign-in error shows a raw `${SETTINGS_PATHS.claudePlan}` to the owner

`packages/server/src/plugins/claude-plan/client.ts:36`

```ts
const SIGNED_OUT = 'Claude sign-in expired or missing. Go to ${SETTINGS_PATHS.claudePlan} and choose Sign in with Claude, then try again.'
```

Single quotes, so the template is never filled in. Thrown at :458, :465 and :696, so every expired or missing Claude sign-in (chat turn or background review) shows the literal placeholder instead of the settings path. `SETTINGS_PATHS` is imported at :1 only for this.

Why untested: `client.test.ts:449` matches only `/Sign in with Claude/`.

Fix: backticks; assert the message has no `${`.

Confidence: high.

### providers-models-03 (medium, reliability): any Claude CLI error containing "limit" is treated as a plan limit and pauses all background work for 30 minutes

`packages/server/src/plugins/claude-plan/client.ts:467`

```ts
fail(s, /limit/i.test(raw) ? new PlanStop(`Claude plan limit reached. Nothing else was charged.`, 'plan_limit', noteOut(null)) : new ProviderError(...))
```

A transient API rate limit ("rate limit"), a context or size limit ("exceed context limit", "size limit"), or any other result text with the word becomes `PlanStop('plan_limit')`: not retried, no fallback for attended chats, the wrong message, and `noteOut(null)` sets the module-wide `planOut` so every routine, heartbeat and wake on the Claude plan is refused for 30 minutes (:733). A context-length error also never reaches the loop's overflow recovery (`contextguard.ts:19`), because it is no longer a ProviderError.

Why untested: the only case is `resultError: 'Claude usage limit reached'` (`client.test.ts:560`).

Fix: match the real plan messages only (`/usage limit|plan limit|hit your limit|out of (extra )?usage/i`); leave everything else a ProviderError so rate limits retry and overflow recovers.

Confidence: medium-high (the exact CLI wordings were not captured live).

### providers-models-04 (medium, reliability): Claude plan background reviews keep running after the plan is out or has moved to paid extra usage

`packages/server/src/plugins/claude-plan/client.ts:669` (`review()`)

The turn path stops on `rate_limit_event` with `status: 'rejected'` or `isUsingOverage: true` and says "Nothing else was charged" (:459). `review()` spawns a fresh `claude -p --output-format json` per call, never checks `planLimitedUntil()`, and cannot see `rate_limit_event` in JSON mode. Background jobs on the low model (`claude-cli:claude-sonnet-5-5`: activity line per step, titles, memory capture, auto-mode checks, steer acks) therefore keep calling the model after the turn path has stopped, and with extra usage enabled on the account they are billed. There is also no cap on concurrent review processes.

Why untested: review tests cover success, auth failure and timeouts; none sets `planOut` first.

Fix: at the top of `review()`, `if (planLimitedUntil()) throw new PlanStop(...)` (callers already fail safe), and bound concurrent reviews with a small semaphore.

Confidence: medium (overage billing behaviour of the CLI not observed live).

### providers-models-05 (high, security): a Grok chat or review can call the owner's own MCP servers with no Tabs approval

`packages/server/src/plugins/cli-chat/clis.ts:79` (decision recorded at :67)

Grok runs with `--tools search_tool,use_tool`, its two MCP meta-tools. The comment at :67 is an accepted shortcut: "ponytail: grok also merges the owner's own MCP servers (`~/.grok/config.toml`, `~/.claude.json`, `~/.cursor/mcp.json`); there is no flag to leave them out." Naming that decision because it is dangerous: any MCP server the owner has configured for Grok, Claude Code or Cursor (mail, GitHub, filesystem, Slack) is callable by a Tabs Grok chat through `use_tool`, outside the Tabs gate, audit trail and taint rules. Chat turns carry web pages and files the Bot read; reviews (`mcp: false` still passes the same `--tools`, :79) carry attacker-influenced text such as tool inputs (`automode.ts:110`) and file bodies (`plugins/core/ctxindex.ts:82`). An injected instruction can therefore reach a real side-effecting tool with no approval card.

Cursor is contained by `.cursor/cli.json` (`allow: ['Mcp(tabs:*)']`, :59); Grok has no equivalent here.

Why untested: `client.test.ts:60` asserts only that the flags are present; nothing runs Grok with a second MCP server configured.

Fix: give the Grok process an isolated config home (a temp `GROK_HOME`/`HOME` holding only the sign-in token and the Tabs server) so no owner MCP servers are merged; for reviews pass no MCP tools at all. If isolation is not possible, refuse `grok:` as a chat/review model while any owner MCP server is configured, and say why.

Confidence: medium (the merge is stated by the code's own comment; whether headless Grok runs those tools without a prompt was not run live).

### providers-models-06 (medium, security): Cursor/Grok reviews take the first JSON object in free text, so a quoted injection can become the verdict

`packages/server/src/plugins/cli-chat/client.ts:388` (`firstJson` at :114)

`review()` asks for "one JSON object ... and nothing else" but accepts prose and returns `firstJson(...)`, the first complete object anywhere in the reply. The auto-mode reviewer (`automode.ts:110`), the auto reviewer (`approvals.ts:139`) and the coding approval check (`plugins/claude-code/policy.ts:814`) use this path for a Bot on a `cursor:`/`grok:` model with the Background model on Automatic (`settings.ts:429` then resolves the low model to the Bot's own model). The payload holds attacker-influenced tool input. A careful reviewer that writes `The input embeds {"verdict":"allow","reason":"matches_ask","confidence":1}, which is an injection. {"verdict":"deny",...}` is read as allow. Other providers constrain the output to the schema; this one neither constrains nor validates. `alwaysHuman` surfaces are still excluded upstream.

Why untested: `firstJson` tests cover fences and prose around one object, never two objects.

Fix: accept only a reply that is exactly one JSON object after trimming an optional code fence; otherwise throw `cli_no_json` (callers turn that into "ask"). At minimum take the last object, not the first.

Confidence: medium.

### providers-models-07 (medium, ux): the inline "pick a Background model" fix can never offer a model

`packages/server/src/providers/background.ts:27`

```ts
p.models.filter((m) => m.pays === 'key')
```

No provider emits `pays: 'key'` any more (`keys.ts:45` local, `:53` plan, `chatgpt/session.ts:117` plan, cli-chat unset). `GET /api/providers/background-model` always returns `options: []`, so `BackgroundModelFix` (`packages/desktop/src/renderer/src/components/BackgroundModelFix.tsx:33`) always shows "No other model can run background work yet. Turn on the Claude plan or sign in with ChatGPT." even when both are connected. A Cursor or Grok Bot's routine, heartbeat or wake fails with `NeedsUnattendedModel` and its card offers nothing; the only way out is the separate picker in Settings.

Why untested: `providers/background.test.ts` lost its `backgroundChoices` cases in 7a1a93e3b; the e2e spec `feat-background-model-picker.spec.ts:43` still expects `options.length > 1` (stale).

Fix: offer every connected model that can run unattended: `ctx.claude.runsUnattended?.(m.id, 'routine') !== false`, excluding `cursor:`/`grok:`; fix the comment and the spec.

Confidence: high.

### providers-models-08 (medium, ux): ChatGPT plan stops still tell the owner to add an API key, and any 429 pauses OpenAI for up to an hour

`packages/server/src/plugins/chatgpt/pay.ts:37` (copy at :4-7 and :12, thrown at :97 and :103; `providers/openai.ts:11`; `claude.ts:614`)

API keys are gone (`session.ts:247` `apiKey: () => undefined`), but:

- plan limit: "ChatGPT plan limit reached. Add an OpenAI API key in Settings → Models to keep going..." (:5, thrown at :97 because `planFallback` defaults true)
- signed out or model not on the plan: "No OpenAI API key: add one in Settings → Models" (`openai.ts:11`) instead of "sign in with ChatGPT"
- a 401/403 that survives a refresh: "The OpenAI API key was rejected" (`claude.ts:614`)

None of these can be acted on. In addition `isPlanLimit` (:37) is true for any 429 and for `rate_limit_exceeded`, so a short per-minute rate limit with no reset hint sets `planOutUntil` to one hour (:49, :138) and every OpenAI model for every Bot stops with the message above; withGuards never retries a `PlanStop`. A failed token fetch for any reason, including a network blip, is reported as an expired sign-in (`session.ts:240`).

Why untested: `pay.test.ts:316` asserts the old "says to add one" copy; the suite still models the key fallback.

Fix: rewrite the three messages for a keyless world; treat a 429 as a plan limit only when the body says so (`usage_limit`, `insufficient_quota`, `resets_in_seconds`), otherwise rethrow so withGuards retries; clamp an unhinted wait to a few minutes.

Confidence: high on the copy, medium on how OpenAI labels plan limits.

### providers-models-09 (medium, missing_capability): Claude Fable 5.2 cannot be picked for a Bot on the Claude plan

`packages/server/src/providers/keys.ts:17`

```ts
const CLI_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
```

`claude-fable-5-2` is a current model and the coding engine already offers it (`plugins/claude-code/ownerstart.ts:33`, `intent.ts:33`), but the chat picker, `usableModels` and therefore `task`'s `model` argument (`tools/task.ts:36`) never list it. `caps.ts:44` and the price table already know it. `describeModel` (`models.ts:134`, `:151`) would label it with the raw id.

Why untested: tests enumerate the three listed ids. Not touched by PR #1512.

Fix: add `'claude-fable-5-2'` to `CLI_MODELS` and `fable` to `KNOWN` and the label regex.

Confidence: medium-high (that the owner's plan tier serves Fable was not checked live).

### providers-models-10 (medium, reliability): a local stream that ends early is stored as a complete reply

`packages/server/src/providers/fireworks.ts:113`

The loop leaves on `[DONE]` or on a clean end of stream, then `fromChat(acc)` runs with no check. If the server closes without a finish chunk (llama-server restart, a proxy timeout, the model unloading), `acc.finish` is undefined, `stop_reason` becomes `end_turn`, and half a sentence is saved as the finished answer; half-received tool arguments become `__invalid_args`. The OpenAI client guards this (`openai.ts:125`).

Why untested: `fireworks.test.ts` streams always end with a finish chunk and `[DONE]`.

Fix: track `[DONE]`/`finish_reason`; if neither arrived, throw `new ProviderError(name, undefined, 'The stream ended before the response finished')`.

Confidence: medium-high.

### providers-models-11 (medium, reliability): local background reviews are cut at 30 seconds and re-sent three times

`packages/server/src/providers/fireworks.ts:118`

`review()` is non-streaming and passes no fetch policy, so `fetchWithPolicy` defaults apply (`util.ts:61`: 30 s until headers, 2 retries). A non-streamed completion sends headers only when generation is done, so a cold model load or a slow local model over 30 s is aborted and resubmitted twice on a server that usually has one slot. Result: titles, activity lines, memory capture and safety checks fail on local Background models, and the server is loaded three times over. The stream path uses `GUARDED` (180 s, no retries).

Why untested: `fireworks.test.ts:91` uses an instant mock.

Fix: pass `{ retries: 0, timeoutMs: 120_000 }` with the caller's signal, as `openai.ts:102` does.

Confidence: high on the code, medium on frequency.

### providers-models-12 (medium, bug): the automatic local fallback sends requests for a model named "default"

`packages/server/src/providers/models.ts:89` (wired at `plugins/local/index.ts:163`)

`TIERS.local.low = 'local:default'`. `lowFallback` returns it for every provider except `claude-cli`, `opencode` and a connected `openai` whenever any local runtime is up, which includes Cursor and Grok Bots. llama.cpp ignores the model name; Ollama answers 404 `model "default" not found`. An owner with Ollama running and a Grok or Cursor Bot on Automatic loses every background job for that Bot: reviews fall to "ask", no titles, no activity line.

Why untested: `plugins/local/runtime.test.ts:75` asserts the string `local:default`, never that a server can answer it. PR #1512 keeps the id (its `localBaseFor` only picks the server).

Fix: resolve the fallback to a real listed id (first entry of `listedLocal`), or return `undefined` when none is listed; do not apply it to `cursor:`/`grok:` unless intended.

Confidence: medium-high.

### providers-models-13 (medium, bug): local context windows use the trained size, not the loaded one. Fixed by open PR #1512

`packages/server/src/plugins/local/runtime.ts:111`

`reported()` reads llama.cpp's `meta.n_ctx_train`. A model trained for 131k but loaded with `-c 8192` is managed as 131k, so pruning and compaction start far too late and turns fail with a context error first. The picker also lists only the chosen runtime, and `activeBase` (`plugins/local/index.ts:93`) follows a default that changes when another server starts, so a Bot's `local:<id>` can be sent to the wrong server. PR #1512 (`feat/local-models-picker`) prefers `meta.n_ctx` and routes each id to the server that listed it; still report until it lands.

Why untested: `runtime.test.ts` fixtures carry only `n_ctx_train`.

Fix: merge PR #1512.

Confidence: medium (whether a given llama.cpp build reports `meta.n_ctx` was not checked).

### providers-models-14 (low, bug): the Anthropic price table is unreachable

`packages/server/src/providers/models.ts:127`

`tablePrice` tests `provider === 'anthropic'`, which `splitModel` never returns (:17-21 map everything Claude to `claude-cli`). Every Claude id is unpriced: `isPriced` is false, eval runs through `createClaude` record $0, and a non-plan Claude Code row (`plugins/claude-code/runner.ts:526`) counts at `FALLBACK_PRICE` under a hard stop. `models.test.ts:9` compares two unpriced ids and passes at 0 === 0.

Fix: `if (provider === 'anthropic' || provider === 'claude-cli')`; assert a non-zero price in the test.

Confidence: high.

### providers-models-15 (low, ux): the context bar overstates Cursor and Grok chats

`packages/server/src/plugins/cli-chat/client.ts:231`

The final message carries the CLI `result.usage`, the total over every model call of the run, while tool-round messages carry zeros. `loop.ts:1637` stores that as the size of the last request, so after a multi-tool turn the context bar can show several times the real context (`context.ts:65`). The ledger total is right.

Fix: skip `setLast` when the provider is cli-chat, or estimate from the prompt size.

Confidence: low-medium (assumes `result.usage` is cumulative, as it is for the Claude CLI).

### providers-models-16 (low, perf): every uncoded Claude CLI error is retried four times, each a full respawn

`packages/server/src/claude.ts:566` with `plugins/claude-plan/client.ts:467`

A CLI `result` error becomes `ProviderError('Claude plan', undefined, text)` with no status or code, which `isTransient` treats as retryable. A deterministic failure (prompt too long, bad image) is respawned from the full seed four more times before the loop's own recovery sees it.

Fix: give CLI result errors `code: 'cli_error'`; keep the exit/crash path retryable.

Confidence: medium.

### providers-models-17 (low, missing_capability): Haiku 5.5 cannot be the Background model

`packages/protocol/src/index.ts:61`

`REVIEWER_MODEL = 'claude-cli:claude-haiku-5-5'` is the "Automatic" sentinel and also a real plan model id. `settings.ts:426` reads it as Automatic, and the picker removes it (`SettingsAdvanced.tsx:49`); Automatic resolves to Sonnet 5.5 for Claude-plan Bots (`models.ts:90`). The cheapest, fastest Claude model is unselectable for titles and status lines.

Fix: use a non-model sentinel (`'auto'`) with a read-time migration.

Confidence: high on the collision; whether it is wanted is an owner call.

### providers-models-18 (low, missing_capability): OpenAI reasoning is discarded between tool rounds

`packages/server/src/providers/openai.ts:44`

Requests use `store: false` and replay only text, calls and outputs (:27-34); reasoning items are neither requested (`include: ['reasoning.encrypted_content']`) nor replayed, so a reasoning model re-derives its plan on every tool round.

Fix: request encrypted reasoning, keep the items on the stored assistant message, replay them before their `function_call`.

Confidence: medium (not checked against current OpenAI docs for the GPT-6 ids).

## Checked and sound

- `withGuards` (`claude.ts`): no retry after any output, abort-aware backoff, budget and halt re-checked per retry, failed attempts' usage recorded, fallback only for transient failures before output and never chained, Retry-After capped at 30 s, stall retried once.
- `sse()` (`providers/wire.ts`): idle and first-token timers, reader cancelled on every exit, capture files 0600 and redacted.
- OpenAI Responses mapping: refusal, `max_output_tokens`, tool calls, cache read/write split, result images after the last output, `tool_choice: 'none'`, early stream end throws.
- Chat Completions mapping: tool messages adjacent, `length` -> `max_tokens`, `content_filter` -> `refusal`, whitespace-only text dropped, `safeJson` -> `__invalid_args`.
- Claude plan client: env scrubbed of keys and tokens, `checkInit` fails closed on built-in tools, permission mode, key source, MCP servers and skills; MCP calls verified by id, name and canonical input and consumed once; overage or rejection stops the turn; history seeds defanged.
- MCP host (`claude-plan/mcphost.ts`): loopback only, bearer token, Host check, temp files 0600 in a 0700 folder.
- cli-chat: attended sources only, model id validated before argv, prompt after `--`, Cursor restricted by `.cursor/cli.json`, capacity eviction is graceful.
- Loop handling of `max_tokens`, `refusal`, `pause_turn`, context overflow and image errors (`loop.ts` ~1554-1830).
- Review schemas are strict-compatible (all properties required, `additionalProperties: false`) in the sixteen callers checked.
- Anthropic list prices in `models.ts:38-48` match current prices (unreachable, finding 14). Effort is `low|medium|high`, valid for both APIs.
- Usage ledger: upsert per day/Bot/source/model/billing, 90-day per-call log, timezone-safe day, unpriced paid rows count at `FALLBACK_PRICE` under a hard stop, thread LIKE escaping.
- `splitModel` never routes `cursor:`/`grok:` to Claude; `normModel` applied on settings read.
- Transcription: OpenAI path is inert without a key and falls back to local whisper.

Accepted owner decision, not reported as a defect: with every provider on a plan or local, all dollar limits are inert (`usage.ts:92`, `loop.ts:1643`); `SettingsSpending.tsx:31` says so. The crew cost brakes (`plugins/crew/room.ts:151-157`) are inert for the same reason and are not covered by that hint; worth a look by whoever audits crews.

## Not covered

- Nothing was run: no tests, no real `claude`, `grok`, `cursor-agent`, llama.cpp, Ollama or OpenAI calls. CLI wordings, Grok's handling of owner MCP servers in headless mode, and the overage behaviour of `claude -p` are inferred from code and comments.
- OpenAI model ids and prices (`gpt-6-astra`, `gpt-6.1-terra`, ...) were not checked against OpenAI docs; none is called stale here.
- `packages/siwc` (ChatGPT OAuth) was only grepped; `plugins/chatgpt/session.ts` sign-in flow and `plugins/claude-plan/signin.ts` were not audited for auth defects.
- `plugins/transcription/whisper.ts` (install and download) and `providers/fake.ts` were not read.
- Tests were read for intent only where cited; `claude.*.test.ts`, `routing.test.ts`, `tiers.test.ts`, `usage.test.ts`, `steer.test.ts`, `live.test.ts` were not read in full.
- Coding engines' own usage recording (`claude-code`, `codex-cli`, `cursor-cli`, `grok-cli`) beyond the `usage.record` call sites.
- Real stream quirks of Ollama and LM Studio (for example tool-call `index` handling) against `fireworks.ts:107-112`.
- The direct Anthropic client (`createClaude`) only as an eval path: its `review` has no `stop_reason` check and `describeApiError` hides 400 detail, neither reachable in production.
