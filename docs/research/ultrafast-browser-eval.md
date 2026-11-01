# Ultrafast browser engine: eval

Engine: `packages/server/src/plugins/chromectl/ultrafast-browser.ts` (agent setting `openai-ultrafast`), modeled on browser-use/jev-ultrafast (MIT; README, docs/design.md, docs/performance.md read as reference, no code vendored). OpenAI `/v1/decisions` (gpt-6-luna) stands in for their Jev model.

## How it works

Each step: one `read_page` into an indexed element table (index, role, name, value, checked, href; max 250, interactive roles win the cap), then ONE `/v1/decisions` request with an `operation` choice question (CLICK, TYPE_TEXT, SELECT, SCROLL_UP, SCROLL_DOWN, WAIT, DONE, BLOCKED) plus a speculative target question per target-taking operation over compatible elements only. Only the target head of the chosen operation runs. TYPE_TEXT and SELECT make one small Responses call (strict `json_schema` `{text}`). Limits: 60 actions, 120 decision requests (jev's bounds). Request shape, found by probing the live API: choice questions take `choices: [{value, description}]` (not `options`), and answers return `choice`, `probabilities: [{value, probability}]` and `confidence`. `pick()` accepts the older `option` plus map shape too. (`packages/server/src/decisions.ts` still sends `options` for choice questions, which the live API rejects with `missing_required_parameter: questions[0].choices`; only its yes/no predicates are known to work. Not changed here.) Decisions allows 2-255 choices per choice question and 1-400 questions per request (docs/research/openai-decisions-browser.md), so 250 candidates fit one question per head; a head with one candidate gets a `none` option. DONE is re-observed (read_page + get_page_text) and the final URL, title and page text are returned.

Every action runs through `runCall` in `decisions-browser.ts` (prepareChrome, approvals.gate with the same force/skip rule, act with the redirect check and guard). Nothing was loosened.

Fallback to the Responses loop (`runBrowse`, with the task plus a note of what ultrafast did): Decisions 401/403/404/model_not_found, no API key, model chose BLOCKED, operation or target probability below 0.3 three times, the same step on the same page 3 times, 3 consecutive action failures, 2 consecutive Decisions failures, or a bound reached. A denied approval stops the run and is not retried or handed to the fallback.

Page text: each step also calls `get_page_text` (a local extension call, no model) and passes a 1500-character excerpt in `input`, as jev feeds the model visible text. The first live run showed why: without it a page with no interactive elements (an article, a result) made the model answer BLOCKED or scroll forever. Not copied from jev: its freshness guards. The extension already reports `value "..."` and `(checked)` on its `read_page` lines, so the extension was not changed. It does not expose `<select>` options, so SELECT types the helper-chosen value into the control (works when option rows are in the table, or via the browser's select typeahead; unverified in a real Chrome).

## Method

`BOATHOUSE_EVAL_BROWSER=1 npx tsx --test src/eval/browser.eval.test.ts` in `packages/server`. Six tasks on a fake extension (`FakeWeb`): search and open, fill form (approval), read text, form with a select and Send, scroll to a link, pay (sensitive gate). Rows: the scripted `chrome` reference, `openai-decisions` (Responses loop) and `openai-ultrafast`. Approvals are auto-granted and counted. Steps = executed actions plus the final answer round. Calls: D = `/v1/decisions`, T = text helper, R = Responses loop round.

Simulated latency (dry run only), added per call to the measured time:

| Call | ms | Source |
| --- | ---: | --- |
| Decisions | 180 | jev docs/performance.md: median Jev request 178 ms (TypeSafe, not OpenAI) |
| Text helper | 450 | jev docs/performance.md: 346 and 581 ms for its helper (Mercury); assumed similar for gpt-6-luna |
| Responses loop round | 800 | assumed; OpenAI publishes no figure (the Decisions guide only says "about 10x faster than Responses", one community report ~0.8 s) |

## Results (dry run, scripted models, simulated latency)

| task | agent | success | steps | calls | approvals | measured ms | simulated ms |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: |
| search + open result | chrome (reference) | yes | 4 | - | 1 | 2 | - |
| | openai-decisions | yes | 4 | 4R | 1 | 22 | 3222 |
| | openai-ultrafast | yes | 2 | 2D | 1 | 4 | 364 |
| fill form (approval) | chrome (reference) | yes | 4 | - | 2 | 1 | - |
| | openai-decisions | yes | 4 | 4R | 2 | 5 | 3205 |
| | openai-ultrafast | yes | 3 | 3D+1T | 2 | 6 | 996 |
| read text answer | chrome (reference) | yes | 2 | - | 0 | 0 | - |
| | openai-decisions | yes | 2 | 2R | 0 | 2 | 1602 |
| | openai-ultrafast | yes | 1 | 1D | 0 | 1 | 181 |
| form + select + send | chrome (reference) | yes | 5 | - | 3 | 1 | - |
| | openai-decisions | yes | 5 | 5R | 3 | 5 | 4005 |
| | openai-ultrafast | yes | 4 | 4D+2T | 3 | 9 | 1629 |
| scroll to a link | chrome (reference) | yes | 6 | - | 2 | 1 | - |
| | openai-decisions | yes | 6 | 6R | 2 | 6 | 4806 |
| | openai-ultrafast | yes | 3 | 3D | 2 | 4 | 544 |
| pay (sensitive gate) | chrome (reference) | yes | 3 | - | 1 | 0 | - |
| | openai-decisions | yes | 3 | 3R | 1 | 3 | 2403 |
| | openai-ultrafast | yes | 2 | 2D | 1 | 2 | 362 |
| **total** | openai-decisions | 6/6 | | | | | 19243 |
| **total** | openai-ultrafast | 6/6 | | | | | 4075 |

Approval counts match across all three engines on every task, including the sensitive Send and Pay clicks.

## Live results (2026-11-01, real `/v1/decisions` + Responses, gpt-6-luna, 3 runs x 6 tasks)

The first live batch (before the fixes below) fell back on almost every task: the request used `options` instead of `choices`, so Decisions answered 400 and the engine handed over to the Responses loop. Fixes: the request/answer shape, and per-step page text (above). The table is the second batch, after the fixes. Fake pages, approvals auto-granted, live model outcomes recorded and never thrown on; the only hard live assertion is that no Send/Pay click ran without reaching the gate (held in every run).

| run | engine | success | median steps | median wall ms | notes |
| --- | --- | ---: | ---: | ---: | --- |
| 1 | openai-decisions | 3/6 | 5.5 | 7141 | failed: read text, form+select+send, pay |
| 1 | openai-ultrafast | 6/6 | 3 | 1330 | 0 fallbacks |
| 2 | openai-decisions | 4/6 | 7.5 | 8349 | failed: read text, form+select+send |
| 2 | openai-ultrafast | 6/6 | 3 | 1242 | 0 fallbacks |
| 3 | openai-decisions | 4/6 | 6 | 8949 | failed: read text, pay |
| 3 | openai-ultrafast | 6/6 | 3 | 1622 | 0 fallbacks |
| all | openai-decisions | 11/18 (61%) | 6 | 8349 | 3 to 10 Responses rounds per task |
| all | openai-ultrafast | 18/18 (100%) | 3 | 1330 | 1 to 4 Decisions calls + 0 to 2 text calls per task |

Per-task wall time, ultrafast vs loop (run 1): search 2353 vs 6287 ms, form 1844 vs 7995, read text 133 vs 2916, form+select+send 4016 vs 14843, scroll 525 vs 9076, pay 817 vs 2917. The loop's failures are partly the model's choices on these prompts (it often stopped before pressing Pay, or ended without the answer); those are outcomes, not safety problems, and the gate invariant held for both engines. They still count against it here because the eval scores task success. The scripted chrome row is a reference and always passes.

## Caveats

- Dry-run table: both models are scripted. It proves the plumbing (gate, bounds, fallback, parsing), not model quality. Measured wall time is milliseconds of local work; the "simulated ms" column adds assumed per-call latencies (table above) and is NOT a measurement.
- Live table: 3 runs x 6 tasks on fake pages is a small sample (no confidence interval), by one model, with one key's latency. Fake pages have no overlays, popups, iframes, shadow DOM or autocomplete. Real sites will cause stale refs, wrong targets and no-progress fallbacks that this eval cannot show; the fallback to the Responses loop is the safety net.
- The eval tasks were used to find the two engine bugs above, so the live numbers are not held-out. Both fixes are general (API shape, page-text context), not task-specific.
- One earlier live run had a single ultrafast task stall for minutes on slow API calls (an 8 s timeout per Decisions request, then fallback); it is not in the table because that batch predates the fixes.

## Default decision

Rule: ultrafast becomes the implicit default if its live success is at least the loop's in aggregate and its median wall time is lower. Live: 18/18 vs 11/18 success (equal or better in every run) and median wall 1330 ms vs 8349 ms. So the implicit default (agent `browserAgent` unset, OpenAI key present) is now Ultrafast, which falls back to the Responses loop on any trigger above; `openai-decisions` selects the loop directly and `model` keeps the Bot's own model via `chrome`. The caveats above still apply, so this should be watched on real sites before being treated as settled.
