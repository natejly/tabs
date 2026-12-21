# Memory and usage accounting audit, round two (wt-graph fcaede318, read-only, nothing run: no node_modules in the checkout)

Round-one ids touched: providers-models-14 (every Claude id unpriced), context-memory-04/05/06/V1 (taint labelling), context-memory-08 (keyword OR). Not repeated.

## Findings
| id | sev | kind | where | one line |
|---|---|---|---|---|
| memory-usage-01 | medium | wrong-cost / dead price | plugins/codex-cli/query.ts:237 (+ providers/models.ts:17-21,127) | Codex API-key spend is recorded at $0: the model is a bare id, `splitModel` sends bare ids to claude-cli, `tablePrice` has no row. |
| memory-usage-02 | medium | data loss | plugins/memory/decide.ts:81,102 | A clean note equal to an untrusted (hidden) note is NOOPed against it: the owner's fact is never stored where Bots can see it. |
| memory-usage-03 | medium | wrong UI | plugins/usage/range.ts:65 | Paid-with route `included` is forced true for claude_code and decided by the first row for codex: API-key spend shows as "Included". |
| memory-usage-04 | medium | stale state | usage.ts:216-231, scheduler.ts:82, watches/engine.ts:232, routines/triggers.ts:258 | A budget pause lasts until midnight even after the owner raises the cap or turns Stop-at-limit off. |
| memory-usage-05 | medium | dead feature + false copy | plugins/retrieval/index.ts:32,173-174 | Search engine options OpenAI and Fireworks never embed anything (resolve() maps both to local) yet say "sends file text to OpenAI/Fireworks"; docs/llm-calls.md:298 lists their ledger rows. |
| memory-usage-06 | low | dead UI | desktop plugins/memory/SettingsMemory.tsx, lib/memoryView.ts:119, server plugins/memory/index.ts:175 | The Dev-mode memory Summaries panel can never show: GET /api/memories returns a bare array, treeFromBody needs `tree`/`nodes`. |
| memory-usage-07 | low | false copy | desktop pages/Usage.tsx:194 | "daily caps only count models with a known price" is the opposite of A10: with Stop-at-limit on, unpriced api_key rows count at FALLBACK_PRICE. |
| memory-usage-08 | low | wrong UI | desktop pages/Usage.tsx:89 + lib/usageView.ts:8 | Details table for "This month" loads the last 31 days, not the month so far: it disagrees with the headline total. |
| memory-usage-09 | low | non-atomic | plugins/memory/index.ts:228-247 (import), 200-206 (restore) | Import validates secrets only: a >280-byte or multi-line line fails midway after earlier (sorted) lines were written; error line numbers refer to the sorted list; re-import duplicates; imported and restored lines are not indexed until the hourly sweep. |
| memory-usage-10 | low | wrong attribution | plugins/core/ctxindex.ts:82 + claude.ts:459 | Context-index summaries carry no `source`, so review() books them as `reviewer`: they show as "Approval checks" and are not memory. |
| memory-usage-11 | low | wrong value | loop.ts:1637 vs :1641 | Context bar (`setLast`) stores `modelFor(agent)` instead of the model that answered (fallback, `o.model`), so the window % is computed against the wrong model. |
| memory-usage-12 | low | cosmetic | desktop pages/Usage.tsx:21, lib/usageView.ts:18 | No label for the `grok` payer: the Usage page prints raw "grok". |
| memory-usage-13 | low | leak | usage.ts:69 | The 90-day prune of usage_calls runs only in the constructor; a server that stays up for months never prunes (ledger and the Usage queries grow). |

## Detail

### memory-usage-01 Codex API-key spend costs $0 (medium, confidence high)
`ledger()` records `model: curModel`, which is `rec.model ?? 'codex'` or a Codex-listed id such as `gpt-5.4`, with `billing` = api_key whenever the account is not ChatGPT (query.ts:102, 349). `Usage.record` prices through `priceOf`. `splitModel('gpt-5.4')`: no colon, so the "old rows" branch returns provider claude-cli, id claude-opus-5-5. `tablePrice` handles only anthropic, openai, fireworks, so the price is undefined and `usd` is 0. The row shows "—", `payerOf` calls it `codex`, and the code comment "an API key is metered" is false. Under Stop-at-limit the same row is charged FALLBACK_PRICE ($5/$25 per M) for caps only, so the Usage page shows $0 while the cap trips on a made-up price. Fixing providers-models-14 (`provider === 'claude-cli'` priced from the id) would make this worse: `gpt-5.4` is rewritten to claude-opus-5-5 and priced as Opus.
Fix: record Codex rows as `openai:${id}` (and cursor/grok as their own prefix), skip the placeholder 'codex' model, and add a `codex` price for ids missing from OPENAI_MODELS or leave them explicitly unpriced.
Repro: ctx with codex fake and account type apiKey, model gpt-5.4, one turn with input 1e6; assert `usage_calls.usd > 0` and `priceOf('openai:gpt-5.4')`-based cost. Fails today (usd = 0). Also: `norm()` in codex-cli/usage.ts:8 adds `reasoningOutputTokens` to output; OpenAI's output_tokens already includes reasoning (openai.ts:71 uses output_tokens alone), so output is probably double counted (uncertain; needs Codex's field docs).

### memory-usage-02 A clean fact is dropped when an untrusted twin exists (medium, confidence high)
`decideMemory` first does `rows.find(norm(l.text) === norm(text))` with no look at `l.source`, and the model path lets NOOP through even when the target is untrusted (the guard at :102 excludes NOOP). Scenario: a tainted turn notes "Owner uses metric units" (source web, hidden from wake, autorecall and summaries). Later the owner states it in a clean chat; capture or memory_note returns "Already remembered as bot:7". The line the Bot can see is never written; the wake says only "1 noted after reading outside content".
Fix: NOOP only when the target is clean (`clean(target.source)`) or the new line is also untrusted; otherwise ADD (or UPDATE the target to clean).
Repro (memory test): note "X" with source 'web', then rememberLine "X" with source 'owner'; expect two lines or the web line superseded; today returns Already remembered and `list()` has one hidden line.

### memory-usage-03 "Paid with" says Included for paid routes (medium, confidence high)
range.ts:65 builds the route row once, from the first ledger row: `included: isPlan(r.billing) || route === 'claude_code'`. `payerOf` maps source claude-code to `claude_code` whatever the billing, so Claude Code run on an API key (docs/llm-calls.md: "priced under an API key") is shown as "Included" with no dollars. Codex is `codex` for both ChatGPT and API key; the route is Included or priced depending on which row SQL returns first. Fix: compute `included` as all rows plan, and key the route by `payer:billing` or split the row.
Repro: foldRows with two codex rows (subscription 0, api_key 2.5, either order): expect included false and usd 2.5 shown; and a claude-code api_key row with usd 3: expect included false.

### memory-usage-04 Budget pause survives a raised cap (medium, confidence high)
`before()` calls `usage.pause()` at a total or Bot cap; `isPaused` is true for the whole day. The only clears are POST /api/resume and a Bot-computer resume (`botcomputer/routes.ts:52`, which also clears every other Bot's pause). Settings changes to `budget` do nothing. Heartbeats (scheduler.ts:82) and watches (engine.ts:232) read `isPaused` alone; routines check `isPaused || check()`, so a routine is dropped on the stale flag too (triggers.ts:258). Scenario: $5 per-Bot cap hit at 10:00, owner raises it to $25 or switches Stop-at-limit off; chat works, heartbeats, watches and routines stay silent until midnight, with no message saying why.
Fix: `isPaused` re-evaluates `check(agentId)` (clear the flag when it returns nothing), or settings.put clears pauses on any budget change.
Repro: record spend over cap, call a refused `before`, raise the cap via settings, expect `isPaused(bot) === false`; true today.

### memory-usage-05 OpenAI and Fireworks embedding engines are dead options (medium, confidence medium: whether the picker hides them is unchecked)
`resolve()` returns 'local' for both unconditionally (the key check was removed), `embedderFor` builds only the local embedder, and openai.ts/fireworks.ts in retrieval are unreachable. The provisions still say "sends file text to OpenAI/Fireworks for embedding" and report status ready (status() of the chosen id). The owner who picks OpenAI to avoid a local model gets the local one, and one who avoids OpenAI for privacy is told wrongly. docs/llm-calls.md:298 describes `openai:text-embedding-3-small` and `fireworks:qwen3-embedding` ledger rows that cannot occur; `AUX` embedding prices are unreachable too.
Fix: delete the two provisions (and the dead clients and docs rows) or restore the key route.
Repro: choose 'openai' in the retrieval slot, index a file; assert a request to api.openai.com or an `embeddings` ledger row with an `openai:` model; neither happens.

### memory-usage-06 Memory Summaries panel is permanently empty (low, confidence high)
`MemoryTuning` loads `api.memoryBody()` = GET /api/memories, a bare array of lines. `treeFromBody` returns null for arrays, so `Summaries` hits `own === null && shared === null` and renders nothing. No route exposes mem_tree. `MemoryPage` also keeps unused `ownTree`/`sharedTree` and imports `visibleConflicts` that can never fire (list() omits superseded lines and the server sends no supersededBy). A registered setting (`memory.summaries`) points at a section that never appears.
Fix: add `GET /api/memories/tree?agentId&scope` returning `{tree:[{lo,hi,text}]}` and fetch it, or remove the panel.
Repro: render MemoryTuning with the real list response; expect a "Summaries" section.

### memory-usage-07 Wrong cap copy on the Usage page (low, confidence high)
usage.ts:131 (spentToday with hardStop) prices unpriced api_key models at FALLBACK_PRICE for caps; Usage.tsx:194 says caps only count known prices. Fix the sentence: "with Stop at the limit on, models with no known price count at a frontier-class estimate against daily limits".

### memory-usage-08 This month Details table covers 31 days (low, confidence high)
`RANGE_DAYS.month = 31` feeds `api.usage(31)`, and `report(days)` goes back 30 days from now, so on the 5th the table includes the previous month, while the headline, charts and routes use the month so far. Fix: pass `from` (rep.from) instead of a day count, or compute days since the 1st.

### memory-usage-09 Memory import and restore (low, confidence high)
Import runs `refuseSecret` over all rows, then writes each with `m.note`, which calls `oneLine` (280 bytes, no newline) only inside `append`. A bad line fails with 400 after earlier rows were stored; rows are sorted by createdAt so "Line N" in the message is the sorted position, not the file's. Importing the same file twice appends every line again (no duplicate check). Neither import nor restore calls `retrieval.upsert` (POST /api/memories does), so autorecall and recallHybrid miss them until the hourly sweep. An imported `scope:'bot'` row with an unknown agentId creates a log for a nonexistent Bot (and `agentId:'owner'` writes into the shared log). Fix: validate `check()` for all rows first, report file line numbers, skip lines already present, upsert after each write, require an existing agent id.

### memory-usage-10 Context-index summaries book as approval checks (low, confidence high)
The review in `queue()` passes no `source`; `withGuards.review` defaults it to `reviewer`, which `featureGroup` maps to `checks` and `isBackground` counts as background. Usage "Where it goes" mislabels the spend; a per-feature cap on background also mixes them with reviewer calls. Fix: `source: 'ctxindex'` and map it to memory.

### memory-usage-11 Context bar uses the wrong model (low, confidence medium)
loop.ts:1637 stores `ctx.settings.modelFor(agent, session)` while the answering model (`answeredBy ?? o.model ?? modelFor`) is computed four lines later. After a fallback answer or an `o.model` run the % and "used" are for another model's window. Move the model lookup first and use it.

### memory-usage-12 / 13
`PAYERS` (Usage.tsx:21) and `ROUTE_NAMES` (usageView.ts:18) have no `grok`; `payerOf` returns it for source grok. Two parallel tables also drift. usage_calls prune (usage.ts:69) runs once per start.

## Checked and found sound
- Claude Code Stop (live pty) path: `transcriptTokens` (runner.ts:487) returns tokens only, never calls `ctx.usage.record`; the only record site is `accrue` for SDK results, with `billing: subscription` for CLI login and a baseline for resumed sessions. The rule holds.
- Failed-attempt and fallback recording in `withGuards.stream`: tokens seen are recorded once and cleared, fallback failure records its own spend, retries re-check budget and halt. `review()` records via onUsage once per CLI result.
- estimateUsd long-context tier, serverTools, cache multipliers, FALLBACK only on the capped path; `rowPriced` handles history. Plan billing is always cost 0 in `record`.
- Budget alerts: per-day key with cap and pct, lower steps folded, kv pruned to the day.
- Day bucketing: `dayOf` with timezone fallback; rangeDays/addDays are UTC string math (no DST drift); prev-period windows correct including month.
- Memory write gate, owner PATCH/DELETE/restore/import use denyNonOwner; `refuseSecret` covers shapes, vault values, Luhn cards; `serial` chains per scope; optmem append/supersede/tombstone are transactional and drop covering summaries; wake pin is version-keyed.
- autorecall: skips untrusted sources and non-strong hits, caps lines and chars, keyword retry on timeout.
- ctxpanel: scrubText on every view, 16-chat cap, request copied without the signal, scope schema strict.
- ctx_search / conversation_read: taint on untrusted hits (the source-less gap is context-memory-05/06).

## Not covered
Real provider usage payloads (OpenAI cached/cache-write splits, Fireworks cached tokens, Grok/Cursor usage shape and whether input includes cache reads); Codex `reasoningOutputTokens` semantics; price table values (can't verify future list prices); the budget-alert wake turn at 100% (the hidden task turn goes through the same cap; whether its refusal shows in chat was not traced); retrieval store.ts ranking and chunking beyond round one; heartbeat/missions accounting of child agent ids against per-Bot caps; iOS Usage screens; Settings registry copy for Memory.
