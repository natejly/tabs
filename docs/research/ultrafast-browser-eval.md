# Ultrafast browser engine: eval

Engine: `packages/server/src/plugins/chromectl/ultrafast-browser.ts` (agent setting `openai-ultrafast`), built on OpenAI `/v1/decisions` (gpt-6-luna).

## How it works

Each step: `read_page` and `get_page_text` run at the same time into an indexed element table (index, role, name, value, checked, href; max 250, interactive roles win the cap) plus a 1500-character page text excerpt, then ONE `/v1/decisions` request with an `operation` choice question (CLICK, TYPE_TEXT, SELECT, NAVIGATE, SCROLL_UP, SCROLL_DOWN, WAIT, DONE, BLOCKED) plus a speculative target question per target-taking operation over compatible elements only. Only the target head of the chosen operation runs. TYPE_TEXT, SELECT and NAVIGATE make one small Responses call (strict `json_schema` `{text}`, reasoning effort `low`, `service_tier` from `OPENAI_ULTRAFAST_SERVICE_TIER`, default `priority`; `default` or empty omits it). If a text model rejects those parameters with a 400, the call is retried once without them and they stay off for that run. Limits: 60 actions, 120 decision requests. Request shape, found by probing the live API: choice questions take `choices: [{value, description}]` (not `options`), and answers return `choice`, `probabilities: [{value, probability}]` and `confidence`. `pick()` accepts the older `option` plus map shape too. (`packages/server/src/decisions.ts` still sends `options` for choice questions, which the live API rejects with `missing_required_parameter: questions[0].choices`; only its yes/no predicates are known to work. Not changed here.) Decisions allows 2-255 choices per choice question and 1-400 questions per request (docs/research/openai-decisions-browser.md), so 250 candidates fit one question per head; a head with one candidate gets a `none` option. DONE returns the final URL, title and page text from the read the model judged. With no tab in the Boathouse group, the step sees an empty `about:blank` table so the model can pick NAVIGATE.

Every action runs through `runCall` in `decisions-browser.ts` (prepareChrome, approvals.gate with the same force/skip rule, act with the redirect check and guard). Nothing was loosened. NAVIGATE uses that same path, and its URL prompt holds only the task, the current URL and URLs this run already opened: never page text, title or element names, because those are web-controlled.

Fallback to the Responses loop (`runBrowse`, with the task plus a note of what ultrafast did): Decisions 401/403/404/model_not_found, no API key, model chose BLOCKED, operation or target probability below 0.3 three times, the same step on the same page 3 times, 3 consecutive action failures, 2 consecutive Decisions failures (4 s timeout per request), or a bound reached. A denied approval stops the run and is not retried or handed to the fallback.

Page text: the excerpt is passed in `input` because without it a page with no interactive elements (an article, a result) made the model answer BLOCKED or scroll forever. The extension already reports `value "..."` and `(checked)` on its `read_page` lines, so the extension was not changed. It does not expose `<select>` options, so SELECT types the helper-chosen value into the control (works when option rows are in the table, or via the browser's select typeahead; unverified in a real Chrome).

## Latency investigation (2026-11-04)

Reported symptom: Ultrafast feels slow. All numbers are live against OpenAI from one machine with one key, with a warm connection unless noted, and are the shipped configuration unless the row says otherwise. Sample sizes are small; treat differences under about 15% as noise. The extension was the fake one, so page read, click and page-load time are NOT in any number here.

### Root cause

The engine had no way to navigate. Every eval task started on its target page, so the eval could not see it. Measured with the same fake extension, real model calls:

| start state (5 scenarios) | before: success, engine | before: median ms (range), n=3 | after: success, engine | after: median ms (range), n=5 | calls before -> after |
| --- | --- | ---: | --- | ---: | --- |
| on target page | 3/3 ultrafast | 412 (141-486) | 5/5 ultrafast | 275 (162-373) | 1D -> 1D |
| no Boathouse tab, URL in task | **0/3, hard error** | 0 (0-3) | 5/5 ultrafast | 1475 (1196-1536) | none -> 2D+1T |
| wrong tab, URL in task | 3/3 **fell back** | 5264 (5202-7943) | 5/5 ultrafast | 1555 (1188-2043) | 4D+4-5R -> 2D+1T |
| wrong tab, site named | 3/3 **fell back** | 7305 (6986-12852) | 5/5 ultrafast | 1306 (1182-2600) | 1D+6R -> 2D+1T |
| 200-link page | 3/3 ultrafast | 702 (452-913) | 5/5 ultrafast | 390 (283-987) | 2D -> 2D |

With no tab the extension refused `read_page` and the run ended in an error. On the wrong tab the model answered BLOCKED or gave low-confidence targets, then the Responses loop ran at about 1 s per round.

### Per-call latency

TTFT is time to the first `output_text` delta on a streaming request; the engine does not stream, so total is what it waits for. Decisions has no TTFT (not streamed).

| call | model | effort | tier sent (returned) | n | TTFT med | total med | total p90 | note |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| Decisions, 6 elements | gpt-6-luna | n/a | default | 8 | - | 191 | 258 | 1437 input tokens |
| Decisions, 200 elements | gpt-6-luna | n/a | default | 8 | - | 513 | 547 | 9391 input tokens; one transient 500 in a 5-sample batch |
| text helper, before | gpt-6-luna | medium (API default) | default (default) | 12 | 1129 | 1333 | 1792 | |
| **text helper, shipped** | gpt-6-luna | low | priority (fast) | 12 | 674 | **761** | 1083 | |
| text helper | gpt-6-luna | none | default (default) | 8 | - | 854 | 998 | breaks on inferred values, below |
| text helper | gpt-6-luna | none | priority (fast) | 8 | 542 | 685 | 802 | breaks on inferred values, below |
| text helper | gpt-6-luna | low | default (default) | 8 | - | 1059 | 1119 | |
| text helper | gpt-6-luna | medium | priority (fast) | 8 | - | 844 | 872 | |
| text helper | gpt-5.4-nano | none (its default) | default (default) | 8 | - | 629 | 679 | not adopted; output quality not tested |
| text helper | gpt-5-nano | medium (its default) | default (default) | 8 | - | 4399 | 4895 | 256 reasoning tokens for a one-word answer |
| Responses loop round | gpt-6-luna | medium (API default) | default (default) | 8 | 880 | 1031 | 1958 | unchanged |
| Responses loop round | gpt-6-luna | none | priority (fast) | 8 | - | 860 | 1279 | within noise, not adopted |

`/v1/decisions` rejects both `service_tier` and `reasoning` as unknown parameters, so neither can speed it up. `minimal` effort is rejected on gpt-6-luna. Asking `RULES` once instead of per question cut 354 input tokens with no measurable latency change, so it was not adopted.

The first eval pass used effort `none`, the fastest row above, and it was wrong. On a prompt where the value has to be inferred, gpt-6-luna emitted a second message after the JSON (sometimes with garbage in it), so 25 of 25 calls could not be parsed; `low` and `medium` were 0 of 25. The eval caught it: "search + open result" fell back in 2 of 3 runs and took 14-17 s. So effort is `low`, not `none`. An earlier batch of 8 calls on the same prompt at `none` hit this at least once and otherwise returned the right value, so the rate varies, but the failure is real.

The doc previously assumed 180 ms per Decisions call and 450 ms per text call, figures taken from another system's published numbers. Measured gpt-6-luna is about 190-510 ms and 760 ms. `SIM_MS` in the eval now uses measured values.

### Live eval, before and after

`BOATHOUSE_EVAL_BROWSER=1 npx tsx --test src/eval/browser.eval.test.ts`, 3 runs. Median ms per task for `openai-ultrafast`:

| task | before: success, calls | before ms (range) | after: success, calls | after ms (range) |
| --- | --- | ---: | --- | ---: |
| search + open result | 3/3, 3D+1T | 2590 (2243-2654) | 3/3, 3D+1T | 1903 (1605-2508) |
| fill form (approval) | 3/3, 3D+1T | 2300 (1821-2758) | 3/3, 3D+1T | 1417 (1395-1809) |
| read text answer | 3/3, 1D | 206 (159-508) | 3/3, 1D | 137 (134-442) |
| form + select + send | 3/3, 4D+2T | 4841 (3275-4910) | 3/3, 4D+2T | 3103 (2591-4258) |
| scroll to a link | 3/3, 3D | 785 (583-912) | 3/3, 4D | 1104 (1046-1609) |
| pay (sensitive gate) | 3/3, 2D | 671 (624-1354) | 3/3, 2D | 511 (493-751) |
| no tab, URL in task (new) | not in eval | - | 3/3, 2D+1T | 1376 (1200-3199) |
| wrong tab, site named (new) | not in eval | - | 3/3, 2D+1T | 1322 (1213-1912) |
| 200-link page (new) | not in eval | - | 3/3, 2D | 580 (441-652) |

Ultrafast: 18/18 before, 27/27 after, 0 fallbacks in both. Responses loop in the same after runs: 18/27, median 8398 ms. "scroll to a link" got slower: the model took one more action in all 3 after runs (3 approvals, not 2) and still passed. Approvals still reach the gate on every sensitive click.

## Method

Six original tasks plus three added 2026-11-04 on a fake extension (`FakeWeb`): search and open, fill form (approval), read text, form with a select and Send, scroll to a link, pay (sensitive gate), no tab with a URL in the task, wrong tab with a site named, and a 200-link page. Rows: the scripted `chrome` reference, `openai-decisions` (Responses loop) and `openai-ultrafast`. Approvals are auto-granted and counted. Steps = executed actions plus the final answer round. Calls: D = `/v1/decisions`, T = text helper, R = Responses loop round.

Simulated latency (dry run only), added per call to the measured time; measured live on 2026-11-04 (above):

| Call | ms |
| --- | ---: |
| Decisions | 300 |
| Text helper | 700 |
| Responses loop round | 1050 |

## Results (dry run, scripted models, simulated latency)

| task | agent | success | steps | calls | approvals | measured ms | simulated ms |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: |
| search + open result | chrome (reference) | yes | 4 | - | 1 | 4 | - |
| | openai-decisions | yes | 4 | 4R | 1 | 124 | 4324 |
| | openai-ultrafast | yes | 2 | 2D | 1 | 42 | 642 |
| fill form (approval) | chrome (reference) | yes | 4 | - | 2 | 1 | - |
| | openai-decisions | yes | 4 | 4R | 2 | 17 | 4217 |
| | openai-ultrafast | yes | 3 | 3D+1T | 2 | 16 | 1616 |
| read text answer | chrome (reference) | yes | 2 | - | 0 | 0 | - |
| | openai-decisions | yes | 2 | 2R | 0 | 2 | 2102 |
| | openai-ultrafast | yes | 1 | 1D | 0 | 14 | 314 |
| form + select + send | chrome (reference) | yes | 5 | - | 3 | 1 | - |
| | openai-decisions | yes | 5 | 5R | 3 | 19 | 5269 |
| | openai-ultrafast | yes | 4 | 4D+2T | 3 | 13 | 2613 |
| scroll to a link | chrome (reference) | yes | 6 | - | 2 | 2 | - |
| | openai-decisions | yes | 6 | 6R | 2 | 9 | 6309 |
| | openai-ultrafast | yes | 3 | 3D | 2 | 7 | 907 |
| pay (sensitive gate) | chrome (reference) | yes | 3 | - | 1 | 0 | - |
| | openai-decisions | yes | 3 | 3R | 1 | 3 | 3153 |
| | openai-ultrafast | yes | 2 | 2D | 1 | 3 | 603 |
| no tab, URL in task | chrome (reference) | yes | 3 | - | 1 | 99 | - |
| | openai-decisions | yes | 3 | 3R | 1 | 22 | 3172 |
| | openai-ultrafast | yes | 2 | 2D+1T | 1 | 4 | 1304 |
| wrong tab, site named | chrome (reference) | yes | 4 | - | 1 | 0 | - |
| | openai-decisions | yes | 4 | 4R | 1 | 7 | 4207 |
| | openai-ultrafast | yes | 2 | 2D+1T | 1 | 5 | 1305 |
| 200-link page | chrome (reference) | yes | 4 | - | 1 | 2 | - |
| | openai-decisions | yes | 4 | 4R | 1 | 16 | 4216 |
| | openai-ultrafast | yes | 2 | 2D | 1 | 6 | 606 |
| **total** | openai-decisions | 9/9 | | | | | 36969 |
| **total** | openai-ultrafast | 9/9 | | | | | 9909 |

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

- Dry-run table: both models are scripted. It proves the plumbing (gate, bounds, fallback, parsing), not model quality. Measured wall time is milliseconds of local work; the "simulated ms" column adds per-call latencies (table above) and is NOT a measurement.
- Live tables: small samples (no confidence interval), by one model, with one key's latency. Fake pages have no overlays, popups, iframes, shadow DOM or autocomplete. Real sites will cause stale refs, wrong targets and no-progress fallbacks that this eval cannot show; the fallback to the Responses loop is the safety net.
- Not measured: time inside the real extension. Each command runs several `executeScript` calls, and the extension sleeps after actions (click 400 ms, scroll 300 ms, key 200 ms) and on navigate waits for the page to load (up to about 15 s). On real pages those can outweigh the model calls. The parallel read and the skipped re-observe on DONE remove extension round trips, but their real-world gain is unmeasured here.
- `service_tier: priority` may cost more than the standard tier, and `meter()` records it at the standard rate, so spend is under-reported by any premium. Set `OPENAI_ULTRAFAST_SERVICE_TIER=default` to opt out.
- NAVIGATE URLs are chosen by the model from the task. A wrong guess costs a navigation; on a site the owner has not allowed it asks first, like any navigate.
- The eval tasks were used to find the engine bugs above, so the live numbers are not held-out. The fixes are general (API shape, page-text context, navigation), not task-specific.

## Default decision

Rule: ultrafast becomes the implicit default if its live success is at least the loop's in aggregate and its median wall time is lower. Live 2026-11-01: 18/18 vs 11/18 success (equal or better in every run) and median wall 1330 ms vs 8349 ms. So the implicit default (agent `browserAgent` unset, OpenAI key present) is now Ultrafast, which falls back to the Responses loop on any trigger above; `openai-decisions` selects the loop directly and `model` keeps the Bot's own model via `chrome`. The 2026-11-04 runs support the same call: 27/27 vs 18/27, median 1322 ms vs 8398 ms. The caveats above still apply, so this should be watched on real sites before being treated as settled.
