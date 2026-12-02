# OpenAI browser tool + Decisions: research (2026-10-28)

Legend: "SRC-CODE" = read directly from the published `openai@7.45.1` npm tarball (https://registry.npmjs.org/openai/-/openai-7.45.1.tgz, files `helpers/browser.js`, `helpers/responses-tool-runner.js`, `helpers/decisions-tool-runner.js`, `resources/decisions.d.ts`, `resources/responses/responses.d.ts`). "DOC" = developers.openai.com page. WebFetch returns model-summarised text, so doc-derived claims are second-hand; SRC-CODE claims are first-hand.

## 1. Summary

- `BrowserToolset`, `BROWSER_MEMBERS`, `ResponsesToolRunner`, `DecisionsToolRunner` all exist. Node: `openai/helpers/browser`, `openai/helpers/responses-tool-runner`, `openai/helpers/decisions-tool-runner`. Python: `openai.lib.browser` (`AsyncBrowserToolset`, `BROWSER_MEMBERS`), `openai.lib.responses_tool_runner` (`AsyncResponsesToolRunner`). Guide versions: openai-node 7.33.0, openai-python 3.31.0 (https://developers.openai.com/api/docs/guides/tools-computer-use). Browser Use doc confirms the Python import paths (https://docs.browser-use.com/open-source/customize/integrations/openai).
- The "browser tool" is NOT a special server-side tool type. It is a set of ordinary Responses **function tools** named `browser_<member>`, `strict: true`, executed by YOUR driver. The model never sees pixels unless you return a screenshot. No `pending_safety_checks` are involved (that is only the separate native `computer` tool).
- "Decisions" is a **different API** (`POST /v1/decisions`, model `gpt-6-luna` only): it answers classification questions (predicate/choice/score) and returns probabilities, no free text, no tool calls. For browsing, `DecisionsToolRunner` uses it to pick ONE id from a candidate list your code builds (each candidate has a pre-bound `execute()` closure). It cannot generate arguments (typing text, URLs).
- Responses mode (function tools) is what we want for open-ended browsing; Decisions is only for bounded menus. DOC: https://developers.openai.com/api/docs/guides/tools-computer-use ("Switch to Decisions for bounded choices").
- Model ids seen: `gpt-6-astra` (code-execution / browser examples), `gpt-6.1-sol` (computer tool example), `gpt-6-luna` (Decisions). Browser Use doc says only "a model that supports Responses function tools", env `OPENAI_MODEL`.

## 2. Tool schema (SRC-CODE, helpers/browser.js)

Each enabled member becomes (exactly):
```json
{
  "type": "function",
  "name": "browser_<member>",
  "description": "<see table>",
  "strict": true,
  "parameters": { "type": "object", "properties": { "...": "..." }, "required": ["<ALL keys>"], "additionalProperties": false }
}
```
All args are required (strict mode); optional ones are `["string","null"]`. Validation also rejects missing/unknown fields. Example:
```json
{"type":"function","name":"browser_click","description":"Click an element by its opaque ref.","strict":true,
 "parameters":{"type":"object","properties":{"target":{"type":"string"},"tab_id":{"type":["string","null"]}},"required":["target","tab_id"],"additionalProperties":false}}
```
```json
{"type":"function","name":"browser_scroll","description":"Scroll the page in the given direction.","strict":true,
 "parameters":{"type":"object","properties":{"direction":{"type":"string","enum":["up","down","left","right"]},"amount":{"type":"integer","minimum":0},"tab_id":{"type":["string","null"]}},"required":["direction","amount","tab_id"],"additionalProperties":false}}
```

Members (28 in `BROWSER_MEMBERS`; 18 default, 10 opt-in). `changes`=state-changing => requires `confirm`. Types: url/target/query/text = string; tab_id = string|null (except switch_tab/close_tab: string).

| member | args | confirm? | notes |
|---|---|---|---|
| navigate | url, tab_id | yes + `urlPolicy` required | |
| read_page | tab_id, filter("all"\|"interactive") | no | returns refs |
| get_page_text | tab_id | no | |
| find | query, tab_id | no | |
| click | target(ref), tab_id | yes | |
| type | text, target(ref\|null), tab_id | yes | null = current focus |
| key | keys(string[]), tab_id | yes | |
| scroll | direction, amount(int>=0), tab_id | yes | |
| scroll_to | target, tab_id | yes | |
| wait_for | text(<=256B), timeout_ms(1..30000), tab_id | no | |
| select_option | target, values(string[]), tab_id | yes | |
| hover | target, tab_id | yes | |
| screenshot | tab_id | no | returns input_image |
| zoom | tab_id, region [x0,y0,x1,y1] | no | returns input_image |
| new_tab | url(string\|null) | yes + urlPolicy | |
| list_tabs | (none) | no | derived from driver.state(), do not implement |
| switch_tab | tab_id | yes | |
| close_tab | tab_id | yes | |
| (opt-in) read_page_scoped, read_diagnostics(sensitive), run_script, upload_file, download_file, click_at, drag_path, hold_keys, hover_at, set_checked | see browser.js | yes except read_page_scoped | `additionalMembers` to enable |

Driver contract (DOC https://developers.openai.com/api/docs/guides/tools-computer-use-sdk-drivers.md, matches code): driver object with method per member `(args, {signal}) => string | null | read-object | input_image`, plus required `state()`:
```json
{"tabs":[{"id":"t1","title":"Orders","url":"https://shop.example.com","active":true}]}
```
Exactly one tab must be `active`; URLs in state are reduced to origin only.

Structured read result (BrowserReadV1, SRC-CODE):
```json
{"version":1,"text":"...","elements":[{"ref":"e12","role":"button|textbox|combobox|checkbox|radio|slider|listbox","label":"Save","value":"?","checked":true,"options":[{"label":"","value":""}]}],"omitted":["report_limit|text_limit|target_limit|work_limit|frame_limit|unsupported_root|unsupported_control|remote_action|private|value|name_limit"]}
```
Refs unique, <=256B. A plain string is also accepted as a result for actions. `get_page_text` must return `elements: []`. Screenshot result: `{"type":"input_image","image_url":"data:image/png;base64,...","detail":"auto|low|high|original"}` (must have image_url or file_id; optional `prompt_cache_breakpoint`).

## 3. Agent loop (SRC-CODE + DOC)

Model emits standard Responses output items:
```json
{"type":"function_call","name":"browser_click","call_id":"call_abc","status":"completed","arguments":"{\"target\":\"e12\",\"tab_id\":null}"}
```
Client replies with an input item per call:
```json
{"type":"function_call_output","call_id":"call_abc","output":[{"type":"input_text","text":"{\"ok\":true,\"state\":{\"tabs\":[...]}}"}, {"type":"input_image","image_url":"data:image/png;base64,..."}]}
```
The text part is JSON `{ok, result?, error?, state}` (`result` omitted for screenshot/zoom, whose image is appended as a second part). Errors: `{ok:false,error:"<BrowserError message>"}`; non-BrowserError throws become generic "Browser operation failed." If one call in a turn fails, remaining calls in that turn are skipped with "Skipped because an earlier browser call failed. Observe current state and replan." State is read before and after every call.

Runner: `new ResponsesToolRunner({browser: toolset, functions: [...]}).run(client, {model, store:false, input}, {maxSteps})`. It requires foreground, explicit input history: it REJECTS `previous_response_id`, `conversation`, `stream`, `background` (SRC-CODE responses-tool-runner.js ~l.1027); you resend full input each step. Default maxSteps 20; the final request cannot start effects. DOC: the raw function loop (`exec_py`) uses `previous_response_id` and a 20-response cap, so manual loops can use either. `store:false` used in examples. Browser Use adds `context_management:[{"type":"compaction","compact_threshold":60000}]`.
Manual loop alternative: `toolset.tools()` for declarations, `toolset.execute(call)` returns the `function_call_output` item (status must be "completed").

## 4. Confirmation / safety

- Browser toolset: no `pending_safety_checks`. Gate is the `confirm(context, {signal})` callback; must return exactly `true`. Context: `{member, arguments, state, call_id}`. Required for every `changes:true` member; `urlPolicy(context, url)` also required for navigate/new_tab (must return exactly `true`). Optional `confirmReads` makes chosen read members confirm first (context `phase:"before_read"`, `state:null`). Declined => `{ok:false,error:"Action declined."}` (or "URL policy declined navigation."). The constructor throws if confirm/urlPolicy missing. The SDK recommends: parse URLs (not prefix-match), re-check refs after approval, disable `key` and null-target `type` in consent-bound flows, and enforce network policy in the browser too (DOC drivers page).
- Native `computer` tool (not used by BrowserToolset): `computer_call` has `pending_safety_checks:[{id,code?,message?}]`; reply `computer_call_output` with `acknowledged_safety_checks:[{id,code?,message?}]` and `output:{type:"computer_screenshot",image_url|file_id}` (SRC-CODE resources/responses/responses.d.ts; DOC: screenshot `detail:"original"`). The DOC sample "stops if the model requests a safety check".
- DOC guidance (https://developers.openai.com/api/docs/guides/tools-computer-use-integration.md): confirm at point of risk; purchases, sensitive form input ("typing sensitive data counts as transmission"), destructive changes, CAPTCHAs, installing software need confirmation; on-screen text is untrusted.

## 5. Decisions model, pricing, limits, access

- Endpoint `POST /v1/decisions`; usage `GET /v1/organization/usage/decisions` (admin key). Model: only `gpt-6-luna` (SRC-CODE resources/decisions.d.ts; DOC https://developers.openai.com/api/docs/guides/decisions.md, https://developers.openai.com/api/reference/resources/decisions/methods/create.md). Generally available per the guide (earlier web snippet said beta; conflicting, treat GA per guide).
- Request: `{model, input: string|messages, questions:[{type:"choice",name,instructions,choices:[{value,description}]}], prompt_cache_key?, prompt_cache_options?, safety_identifier?}`; 1-400 questions (guide also says 200 during beta); choice has 2-255 options. Response: `{answers:[{type, name, choice, confidence, probabilities}], model, usage}`; per-question `refusal` possible. Images as data URLs OK in user messages.
- `DecisionsToolRunner({observe, candidates, verify?}).run(client,{model,input},{maxSteps})`: each step observes, builds candidates `{id,description,execute}` or `{id,description,done:true}`, one `choice` question named `next_action`, runs the chosen candidate. Returns `status: verified|unverified|refused`. A single candidate skips the API call.
- Env var: `OPENAI_DECISIONS_MODEL` appears ONLY in the openai-node `examples/browser-use-demo` README (https://github.com/openai/openai-node/blob/v7.33.0/examples/browser-use-demo/README.md): settable separately from `OPENAI_RESPONSES_MODEL`/`OPENAI_MODEL`; no default given. It is a demo-app variable, not an SDK variable. The guide says to use "a key with Decisions access".
- Pricing (gpt-6-luna, https://developers.openai.com/api/docs/models/gpt-6-luna and decisions guide): input $0.10/1M, cached $0.01, cache write $0.125, **output tokens not charged on Decisions**; batch/flex 50%; >272K input = 2x. Context 1.05M (922K in). Rate limits Build 5,000 RPM / 2M TPM; Launch 10,000 / 10M; Grow 30,000 / 180M. These are the model page's numbers; Decisions-specific limits UNVERIFIED.
- **Access gating and error shape: UNVERIFIED.** No page I could read documents tier, org verification, waitlist, or the status/code returned for a key without access. The demo's runner only surfaces `HTTP <status>` with "No automatic fallback". Recommendation: treat any 401/403/404 from `/v1/decisions` (and `model_not_found`-style codes) as "no access" and fall back to Responses mode; verify empirically with the owner's key.

## 6. Browser Use comparison (https://docs.browser-use.com/open-source/customize/integrations/openai)

Browser Use implements the same `BrowserToolset` driver contract in Python (`from browser_use.integrations.openai import Bash, BrowserUse`; `AsyncBrowserToolset(driver, members=BROWSER_MEMBERS, confirm=..., url_policy=...)`, all 28 members; `AsyncResponsesToolRunner(browser=tools, functions=[Bash(...)]).run(client, {"model": os.environ["OPENAI_MODEL"], "store": False, "context_management":[compaction@60000], "input": ...}, max_steps=100)`). Client `timeout=180, max_retries=5`. Its example `confirm` always returns True (isolated use only). Upload/download need per-transfer grants (<=10MB). It does not use Decisions or the native computer tool. So Browser Use is just a driver; the loop and schema are OpenAI's.

## 7. How others used it

Searches ("BrowserToolset", "BROWSER_MEMBERS", "ResponsesToolRunner", "OPENAI_DECISIONS_MODEL", "gpt-6-astra browser") found no blog posts, GitHub repos, or forum threads beyond OpenAI's own docs, the openai-node/python demo, and Browser Use docs. Third-party pages about gpt-6-astra (e.g. https://lennysnewsletter.com/p/gpt-6-astra-is-a-banger-heres-everything) are launch coverage, not integration reports. Could not search GitHub code (API requires auth). UNVERIFIED: any community usage.

## 8. Implications for Boathouse (Chrome extension)

Mapping is nearly 1:1; implement a driver whose methods call the extension over the existing ws, and let the toolset do validation/state:

- navigate -> chrome.tabs.update/ create (tab_id null = active tab); gate with `urlPolicy` (parsed protocol/host allowlist, https only).
- list_tabs / state() -> chrome.tabs.query; map `{id:String(tab.id), title, url, active}`; must have exactly one active tab.
- read_page -> content script returning BrowserReadV1: interactive elements get stable `ref` ids (e.g. data attribute or WeakMap index), role mapped to the 7 allowed roles, label <=256B; unsupported controls go in `omitted`.
- get_page_text -> `{version:1,text,elements:[],omitted:[]}` (or plain string).
- find -> same read shape filtered by query.
- click/type/key/scroll/scroll_to/select_option/hover -> resolve ref in content script, re-verify it still exists before acting; type with `target:null` types at focus (consider disabling `key` and null `type` when consent is per-field).
- screenshot -> chrome.tabs.captureVisibleTab -> `{type:"input_image",image_url:"data:image/png;base64,...",detail:"auto"}`; zoom optional (skip initially).
- wait_for -> poll page text for the string up to timeout_ms (<=30000).
- tabs: new_tab/switch_tab/close_tab -> chrome.tabs.*.
- Minimal members list: `["navigate","list_tabs"(auto),"read_page","get_page_text","find","click","type","key","scroll","wait_for","screenshot","new_tab","switch_tab","close_tab"]`; skip scroll_to/hover/select_option/zoom and all opt-ins at first.
- Our server is not Node-20-friendly for `openai` 7.x? UNVERIFIED engines; check `engines` before adding. Alternative with no SDK helper: copy the declarations from section 2 and run the loop by hand (function_call -> function_call_output, full input resent), which is only ~50 lines and keeps our existing approvals/Skip/trustedDomains policy as `confirm`.
- Default to Responses mode (model free to pick args). Offer Decisions only as an optional "bounded" mode for cheap routing/verification steps, behind a capability probe: on first 401/403/404 from `/v1/decisions` disable it and fall back. Read `OPENAI_DECISIONS_MODEL` (default `gpt-6-luna`) separately from the main model env.
- Safety: map `confirm` to Boathouse approvals (trustedDomains, one-shot allow); always return strict `true`; run `urlPolicy` with URL parsing; treat page text as untrusted; screenshots/text go to OpenAI (retention note in DOC).

## 9. UNVERIFIED list

- Decisions access tier / org verification / waitlist; error status and code for missing access; Decisions-specific rate limits.
- Whether `gpt-6-astra` / `gpt-6.1-sol` need special access (docs name them only as examples).
- Python-side `BrowserToolset` source (only Node source read; Python names from guide + Browser Use doc).
- Community usage reports.

## 10. Implementation (feat/openai-decisions-browser)

- Code: `packages/server/src/plugins/chromectl/decisions-browser.ts` (loop, tool declarations, `browse` tool); fake extension and pages for tests/eval in `fake-ext.ts`; tests in `decisions-browser.test.ts`; eval in `src/eval/browser.eval.test.ts` (`pnpm --filter @boathouse/server eval:browser`, dry run without `OPENAI_API_KEY`).
- Per-Bot setting `browserAgent: 'default' | 'openai-decisions'` plus `browserFallbackModel` (`openai:<id>`, default `OPENAI_DEFAULT`), edited in the Bot editor. The `browse` tool (`{task}`) is offered only when `browserAgent` is `openai-decisions` (via `ToolDef.when`). The `chrome` tool is left as is, so such a Bot sees both; `browse`'s description tells it to prefer `browse`. (Hiding `chrome` with `when` would move it into the prompt suffix for every Bot.)
- Model: `OPENAI_DECISIONS_MODEL` (default `gpt-6-luna`) through a hand-rolled `POST /v1/responses` loop: `store:false`, full input resent every step, no `previous_response_id`, `include: reasoning.encrypted_content`, 20 steps max (the 20th request sends `tool_choice:"none"`), `AbortSignal` honoured. The key comes from `resolveKey(ctx,'openai')` and is scrubbed from every error. A 401/403/404 or model-not-found on the first request retries once on the fallback model and the result notes it; a second failure comes back as an error, not a crash. No key: "OpenAI Decisions needs an OpenAI API key". Usage is metered as source `browser`.
- Mapped members (strict function tools `browser_<member>`, all keys required, optional ones nullable): navigate, read_page, get_page_text, find, click, type, key, scroll, wait_for, screenshot, new_tab, switch_tab, close_tab, list_tabs. They call the extension's existing commands through `prepareChrome`/`act`, so the site allowlist, sensitive-control rules, redirect check and `guard()` all still apply. `read_page` lines `[ref] role "name"` become BrowserReadV1; `get_page_text` returns it with `elements: []`; `wait_for` polls `get_text` on the server (at most 30 s); `key` joins `keys` with `+`; `filter` is accepted and ignored (the extension only lists interactive elements).
- Confirmation: every state-changing member goes through `ctx.approvals.gate` (surface `browser`, with a `browser_<member>` tool card). It is forced (never auto-approved) when the target is sensitive or the site is not allowed. Like the `chrome` tool, an allowed, non-sensitive action on an attended owner turn skips the card. A denial returns `denied by owner` and the loop continues. After one failed call in a step the rest are skipped with "Observe current state and replan".
- Not supported (no extension change in this branch): `scroll_to`, `select_option`, `hover` (the extension has no ref-scroll, `<select>` or hover command; select via click/key instead) and `zoom` (no region capture; `screenshot` is the viewport JPEG). Opt-in members (`run_script`, upload/download, `click_at`, `drag_path`, ...) are not offered.

## 11. Live check (2026-10-29)

With the owner's OpenAI key, `POST /v1/responses` with `model: gpt-6-luna`, `store: false`, `include: ["reasoning.encrypted_content"]` and one strict `browser_navigate` tool returned a valid `function_call` (`{"url":"https://example.com","tab_id":null}`, 78 tokens); `gpt-6-astra` did the same. So this key can use the Decisions-tier model through Responses. No full loop was run against the real extension, and the error shape for a key without access is still unverified.
