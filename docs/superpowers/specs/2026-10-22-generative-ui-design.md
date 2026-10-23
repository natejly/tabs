# Generative UI plugin (`genui`)

Status: design, 2026-10-22 (research as of 2026-10-21). Builds on `2026-10-22-widgets-design.md` (entry kind, action route, `runOwnerTool`), `2026-10-20-canvas-design.md` (versions, side panel) and the plugin hooks in `packages/server/src/plugins/types.ts`. Spec only; no code written.

## 1. Goal and owner value

Today the Bot has two ways to show something that is not text. Widgets are fixed cards a plugin author wrote ahead of time (`google.email`). Canvases are free HTML in a sandboxed frame: powerful, but heavy, slow to stream, and not themed. Nothing sits between "a card someone coded" and "a web page the Bot coded". `genui` fills that gap: the Bot describes a small interactive interface in a compact declarative language, and the desktop draws it from components we ship.

Examples the owner should get in one turn, with no code run:

- **Flight comparison.** "Compare these three flights": a table of carrier, time, price, stops, a sort select, a "max price" slider that filters rows live, and a "Pick this one" button per row that sends the choice to the Bot.
- **Trip budget calculator.** Number inputs for nights, hotel rate, food per day, a computed total and a bar chart by category, all updating locally as the owner types.
- **Habit tracker.** A week grid of checkboxes for habits the Bot already knows from memory, streak counts computed locally, a "Save to my notes" button that sends the state.
- **Dashboard over the Bot's own data.** Tasks done this week, routine run results, spend per model: the Bot reads its own stores with normal tools, then passes the numbers in as data. The UI cannot query anything itself.

Success: the UI streams in as the Bot writes it, works offline once drawn, restyles with the app theme, and nothing in it can reach the network or run script. Non-desktop surfaces get a text fallback, like widgets.

## 2. Recommendation

**Adopt the OpenUI Lang 1.0 syntax as a strict subset ("Boathouse UI", BUI). Reimplement the parser and renderer in-tree. Do not depend on `@openuidev/*` at runtime.** Keep their parser as a dev-only conformance oracle in tests.

### What OpenUI is (sources)
- Monorepo [thesysdev/openui](https://github.com/thesysdev/openui): MIT, ~12.9k stars, 16 packages (`lang-core`, `react-lang`, `react-ui`, Vue/Svelte/Angular runtimes, `a2ui`, `server`, `cli`). [thesysdev/open-intelligent-ui](https://github.com/thesysdev/open-intelligent-ui) is a Next.js demo app (MIT, 755 stars, 13 commits) that clones ChatGPT's "Intelligent UI": `src/lib/library.ts` (components defined with Zod), ~59 `@functions`, `src/generated/spec.json` and a system prompt produced by `generateSystemPrompt`, MapLibre/KaTeX/SVG/sandboxed-HTML components, and `scripts/bench` (16 example + 8 dashboard prompts, parser check for unknown `@names`/components, light/dark screenshots at 390 and 1280 px).
- Language ([spec page](https://www.openui.com/docs/openui-lang/specification)): one `name = Expression` per line, forward references allowed, entry is `root`; components are `Name(args...)` with positional args; `$var` reactive state; `@Fn(...)` built-ins; actions `@ToAssistant`, `@OpenUrl`, `@Set`, `@Reset`, `@Run`, `Action([...])`; `Query`/`Mutation` for data; line-oriented so a streamed prefix parses to a partial tree; unknown components/functions are dropped with error codes, never executed. 1.0 output that never reaches `root` renders blank.
- Packages (npm, checked 2026-10-21): `@openuidev/lang-core` and `react-lang` 1.0.1, MIT, published 2026-10-15 (1.0.0 on 2026-10-12, per [ibl.ai](https://ibl.ai/blog/openui-lang-1-0-what-shipped-version-coupling.md)). `react-lang` peers: `react *`, `zod ^3.25||^4`, `@modelcontextprotocol/sdk`; depends on `devtools`, `observability`, `lang-core`; 370 KB unpacked (lang-core 1.4 MB, depends on `ci-info`). The other 15 packages are pre-1.0 (`react-ui` 0.18.1, `server` 0.3.0) and must move in lockstep with the prompt: a 1.0 prompt breaks a 0.x client.
- Efficiency: self-reported 4,800 tokens vs 10,180 (Vercel json-render) and 9,948 (Thesys C1 JSON) over 7 screens, "up to 67%" best case; an [independent write-up](https://capitalandcompute.net/blog/what-is-openui/) measured about 2.1x, not 3x. Treat as ~2x vs JSON.
- Thesys C1: Thesys's hosted API that returns generative UI (a JSON UI schema) through their gateway. OpenUI is the open, self-hostable successor to that idea. Not usable for us: it is a hosted model proxy, which breaks the Claude/OpenAI/Fireworks key model and the vault rules. I could not find an official statement of the relationship; the OpenUI spec page does not mention C1.

### Alternatives compared

| | Safety model | Streaming | State / interactivity | Teaching the model | Model-agnostic | Maturity |
|---|---|---|---|---|---|---|
| **OpenUI Lang** | Declarative; unknown names dropped; no code runs | Native, line-wise partial trees | `$vars`, `@fns`, actions, Query/Mutation | Generated prompt from Zod library; ~2x fewer tokens than JSON | Yes (plain text output, benchmarked on GPT) | 1.0 of 2 packages, 9 days old |
| **Google [A2UI](https://github.com/google/A2UI)** | Declarative JSON, client-owned catalog | Flat component list with id refs, streams | Data-model binding, events | JSON catalog schema (heavier) | Yes | v0.9.1, "early-stage preview", Apache-2.0, 1.0 is RC |
| **MCP Apps `ui://`** ([SEP-1865](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp)) | Arbitrary HTML in sandboxed iframe + CSP, JSON-RPC bridge | Whole resource, not incremental | Full (it is a web app); UI can call tools via host, optional consent | Not taught: server ships the UI | N/A (server-side) | Optional extension; shipped in Claude, ChatGPT, VS Code per secondary sources |
| **Vercel AI SDK `streamUI`/RSC** ([migration note](https://ai-sdk.dev/docs/ai-sdk-rsc/migrating-to-ui)) | Server components; needs a Next/RSC server | Yes, but quadratic data issues | Tied to React server actions | Tool-per-component schemas | Via AI SDK providers | Marked experimental, Vercel says migrate to AI SDK UI. Wrong shape for Electron |
| **CopilotKit** ([docs](https://docs.copilotkit.ai/a2a/generative-ui/a2ui)) | Static (your components), declarative (A2UI), or open-ended (MCP Apps/iframe) | Via AG-UI | Rich | Per-hook | Yes | Framework, adds an agent runtime we do not want |
| **Claude artifacts / our canvas** | Arbitrary JS in sandbox | Whole file | Full | "write HTML" (free) | Yes | Already shipped here |

### Decision and reasons
1. **Declarative components fit our trust model.** Widgets already follow "renderers ship with the app, data is JSON, actions go through the server". A language that can only name our components, with no script, keeps `genui` in that model. Canvases remain the escape hatch.
2. **Syntax over packages.** The valuable, hard-to-reinvent part is the compact line-oriented grammar and the models' familiarity with it (we can reuse their prompt-shaping ideas and their golden prompts). The code is small: a streaming parser (~250 LOC), an evaluator for `$vars`/`@fns` (~250 LOC), registry and renderers in React. Reasons not to import:
   - Pre-1.0 churn and lockstep prompt/client coupling; a 9-day-old 1.0.
   - Dependency weight and `devtools`/`observability`/`ci-info` dependencies in a privacy-first app (needs an audit before shipping; nothing here is confirmed to phone home).
   - `react-lang` wants Zod 3.25+ (server pins `^3`), and its component model (Zod libraries, `react-ui` theming) duplicates our kit and CSS tokens. React 18 is fine (`react: *`).
   - The server also needs to parse (validation, limits, fallback text), so we want one parser in `packages/protocol`, runnable in Node and the renderer, with limits built in.
3. **Subset, not fork.** BUI = OpenUI Lang 1.0 minus `Query`/`Mutation`, minus network functions, minus `@OpenUrl` as an arbitrary action (see section 4), plus our component names. Specs stay valid OpenUI Lang for the components we share, so the benchmark prompts and any future switch to their packages remain possible.
4. **Revisit trigger.** If OpenUI ships a stable `lang-core` with a no-telemetry guarantee and stays on 1.x for ~6 months, swap our parser for theirs behind the same `parse()` interface.
5. **MCP Apps stays a later, separate source** (section 7): an `mcp:` plugin tool that returns a `ui://` resource would render in the canvas-style sandbox, not through BUI.

## 3. Architecture

### Plugin shape
Plugin `genui`, default off in v1 (owner turns it on in Apps, like any plugin). Server: `packages/server/src/plugins/genui/` (`index.ts`, `tools.ts`, tests). Shared language code: `packages/protocol/src/bui/` (parser, evaluator, limits, text fallback; no React). Desktop: `components/genui/` (renderer and component set).

### Tools (deferred behind `tool_search`, see section 5)
- `ui_render {title, spec}` creates a UI. Server parses and validates (section 4), stores version 1, posts a transcript entry and returns `{id, version, warnings[]}`. Warnings list dropped unknown components, so the Bot can fix them in the next call.
- `ui_edit {id, base_version, ops[]}` updates by id. Ops reuse the `versioned.ts` atomic `str_replace` shape (`MAX_OPS` 50, stale base rejected with the current spec returned) so a small change costs a few lines, not a rewrite. `ui_read {id}` and `ui_list {}` mirror `canvas_read`/`canvas_list`.
- `ui_set_data {id, data}` replaces only the `data` block (section "Data"), for refreshing numbers without touching layout.

### Storage and versions
Reuse `versioned()` (`plugins/versioned.ts`), the same engine canvases and files use: collections `genui` and `genui_versions` (`{id, agentId, version, spec, data, author: 'agent'|'owner', createdAt}`), 50 versions kept, cap 64 KB spec + 256 KB data. The owner never edits the spec in v1 (author is always `agent`), but owner local state (inputs) is saved separately per UI id in `genui_state` so it survives restarts, resets on a spec change that removes that `$var`. Turning the plugin off or deleting a Bot purges via `purge`/`onAgentDelete`. Publishes on the existing `canvas` SSE channel so panel tabs match by id.

### Transcript entry and surfaces
New `EntryBody` member, small: `{kind: 'artifact', type: 'ui', id, title, version}` (extends the existing `artifact` union at `protocol/src/index.ts:670`, no new kind needed). It renders as a card in chat showing the UI inline (max height ~420 px, "Open in panel" button) and opens in the side panel as a tab beside canvases and docs, with Version history and "View source" (the BUI text). A `fallback` string (`ui_render` builds it from titles, headings and table text in the spec, 600 chars) goes to iMessage/Telegram and to the model's history, as with widgets.

### Streaming
Tool-input streaming: the desktop already receives partial tool input for tool cards. For `ui_render`, the card feeds the partial `spec` string to the protocol parser on every delta. The parser is line-oriented and forward-reference tolerant: it emits a tree with unresolved refs shown as skeleton placeholders, and renders only after `root` is defined (matching OpenUI 1.0). Statements are keyed, so React reconciles by name and already-drawn parts do not flicker. For `ui_edit`, the last committed version stays until the edit succeeds. Providers that do not stream tool input (some Fireworks models) just show the final result.

### Interaction
- **Local by default.** `$vars` (inputs, selects, sliders, toggles, tabs) and `@fns` run in the renderer against state only; no round trip.
- **Send to Bot.** One action: `@ToAssistant("text")` (OpenUI's name, kept). Behaviour: renderer calls `POST /api/genui/:id/send {label, state}`. The server clamps the text to 2 KB, serialises the named `$vars` the button listed (`@ToAssistant("Pick this", $flight, $seats)`) as `[UI "<title>"] Pick this {"flight":"UA 212","seats":2}` and delivers it exactly like `core.choice` answers: `ctx.loop.sendPrompt` with `initiator: 'user'`, `queue: true`, to the conversation that created the UI (409 if that session is closed). It starts a model turn; it never calls a tool by itself. This is the only way a UI reaches the model.
- No `@Run`, no `Mutation`, no direct tool calls in v1: a button cannot do anything the owner could not type. Later (section 7) a declared action list like widgets' `actions` could allow a named tool through `runOwnerTool` with the approval rules.

### Data
A spec has two parts: BUI text (layout and logic) and a JSON `data` object the Bot passes in `ui_render {data}`. In BUI, `data` is a read-only value (`@Get(data, "flights")`). The UI cannot fetch: no URLs, no queries. Refreshing means the Bot calls `ui_set_data`. Images are `Image(blobId)` only: ids from our blob store, or `https` URLs that the Bot passed through the existing proxy-fetch path and that resolve to blob ids server-side at render time; any other URL becomes an alt-text placeholder.

### Component set (v1, 22 of the demo's ~60; names follow OpenUI where they overlap)
Layout and text: `Stack`, `Row`, `Grid`, `Card`, `Tabs`/`Tab`, `Accordion`, `Divider`, `Heading`, `Text` (plain text only, no markdown/HTML), `Tag`, `Progress`.
Inputs: `Input`, `NumberInput`, `Select` (searchable; we already require selects for known option sets), `Slider`, `Checkbox`/`Switch`, `DatePicker` (native `<input type=date>`), `Button`.
Data: `Table` (sort, filter, typed columns), `Chart` (bar, line, pie, hand-drawn SVG, ~200 LOC; the desktop has no chart library today and v1 will not add one), `Stat`.
Rich: `Math` (KaTeX 0.19 is already in the desktop), `Diagram` (Mermaid 12 already in desktop, wraps `MermaidBlock`), `Code`.
Not in v1: `Map` (MapLibre adds ~800 KB plus tile network), arbitrary SVG, sandboxed-HTML component (use canvas), media/video, Wikipedia/image-search helpers.
`@functions` v1: about 25 pure ones, grouped as math/aggregate (`Sum Avg Min Max Round Count`), list (`Filter Sort Map Slice Each`), text (`Concat Format Upper Join`), date (`Today AddDays FormatDate`), logic (`If Eq`). All synchronous, no I/O, no user-defined functions.

### Theming
Renderers use the app's CSS tokens (the same variables `widgets.css` uses) and a `genui.css` beside it. The spec cannot carry colors, fonts or CSS; components take only semantic props (`tone: "good"|"warn"|"bad"`, `size`, `emphasis`). Light/dark and Tweaker-mode density come free. Chart series colors come from a fixed 8-color token ramp.

## 4. Safety

- **No code, no HTML.** The language has no `eval`, no JS, no HTML component. `Text` and every string prop render through React text nodes (never `dangerouslySetInnerHTML`); `Math` uses KaTeX with `trust: false`; `Diagram` runs Mermaid in `securityLevel: 'strict'`, as `MermaidBlock` does today.
- **Parse limits** (enforced in `protocol/bui`, on the server before storing and again in the renderer): spec ≤ 64 KB; ≤ 400 statements; ≤ 1,500 nodes; depth ≤ 16; ≤ 20 list/table-expansion fan-out depth; each string ≤ 4 KB; table ≤ 500 rows from data; evaluator budget of 50,000 function calls per render, with a 50 ms wall-clock cutoff, then the subtree shows "Too heavy to draw". Cycles in forward references are rejected at parse. Unknown components and functions are dropped with a warning, never run.
- **Untrusted content is text.** Email subjects, web page text and file contents may flow into `data` or strings. They only ever hit text props. They cannot become component names, `$vars`, or `@fns` because the model writes the spec, and the renderer never interprets data values as syntax. `Image` and links take ids/URLs from the safe set only.
- **Links.** `Link(label, url)` and `@OpenUrl(url)` go through the same path as other widgets: URL must be `https` and pass `isWidgetUrl` (`protocol/src/index.ts:1276`, host allowlist) or the desktop `openExternalSafe` in `main/window.ts`, which opens in the system browser. Anything else renders as plain text with the URL visible. No auto-open; always a click.
- **Network.** The renderer runs in the normal app renderer (no iframe), so the existing renderer CSP is the guard: no new `connect-src`, no `img-src` additions. `Image` resolves only to blob URLs the app already serves.
- **Tainted turns.** `ui_render` is not an outbound or write tool, so it works on tainted turns, but: (a) the stored entry records `tainted: true` and shows a small "built from untrusted content" note; (b) `@ToAssistant` from a UI whose turn was tainted delivers the message with `[UI, built from untrusted content]` so the next turn starts tainted (inheriting `sources` as `TurnDone.sources` does); (c) vault rule: the tool refuses `spec` or `data` containing a vault secret handle's value (the same output scrub other tools get), and `data` is excluded from audit logs (only sizes and ids logged).
- **Approvals.** No part of v1 can send, spend or write, so no approval cards. The new `/send` route is behind owner auth and starts a normal turn, where every outbound tool keeps its own gate.
- **vs canvases.** A canvas is arbitrary script in an opaque-origin iframe (`allow-scripts`), accepted-risk for CDN libs. `genui` has no script at all, is drawn by our own components in the app renderer, streams, themes, and is token-cheap; in exchange it cannot do anything outside the component set. Rule of thumb for the Bot guide: `ui_render` for forms, tables, calculators, dashboards; `canvas_create` for games, custom visuals, anything needing real code.

## 5. Prompt cost

The 15k budget (`packages/server/src/promptbudget.test.ts`, chars/4, all plugins on, full memory) is tight, so `genui` adds almost nothing permanent:
- **Always (plugin guide, ~150 tokens):** when to use `ui_render` vs `canvas_create`, the 6-line BUI shape, and "call `tool_search` for `ui_components` before your first UI in a session". The three tools are `defer_loading`, found through the existing `tool_search` (`toolsearch.ts`); only the guide line is hot.
- **Lazy (loaded once per session via tool_search):** a `ui_components` doc tool whose result is the component reference: each component as one signature line (`Slider(label, $var, min, max, step?)`), the `@fn` list in one line each, two worked examples (a calculator and a table with filter), and the OpenUI-style rules (forward refs, `root`, positional args). Estimated 1.8k to 2.4k tokens (their full demo prompt covers ~60 components and is much bigger; ours is 22). The result lands in conversation history for that session only, so it is not in the cached system prefix and is paid once per session that uses UI.
- **Generated, not hand-written:** the component doc is produced from the same registry (Zod-free: a small TS table of name, props, one-line help) that the parser validates against, so prompt and parser cannot drift. A test fails if a component has no doc line.
- **Measure:** add `genui` to the existing prompt-budget test (it already enables every plugin), assert the hot cost ≤ 250 tokens, and add a second test pinning the lazy doc under 2.5k tokens. Report the delta against the current total in the PR.

## 6. Model support and eval

- **Format choice helps weaker models:** plain text output, no tool-call JSON nesting, tolerant parser (drops errors, keeps the rest). Claude and OpenAI models should handle it from the doc; Fireworks-hosted open models are the risk (longer-tail syntax errors, forgetting `root`). Mitigations: `ui_render` returns specific warnings and the Bot retries; the parser accepts common slips (trailing commas, `$` omitted on first assignment of a state var is not accepted, but unknown component names are closest-matched in the warning); and `forProvider` can ship a shorter doc with more examples for a provider that scores low.
- **Eval harness** (`scripts/genui-bench/`, modeled on `open-intelligent-ui/scripts/bench`): ~24 golden prompts (the 4 in section 1 plus 20 variations: forms, comparison tables, charts, math, multi-tab dashboards, bad-data cases, prompt-injection-in-data cases). For each provider (anthropic, openai, fireworks) run the real `ui_render` tool path with a stubbed data set, then:
  1. Parse with our parser: fail on unknown component/function, missing `root`, limit hits; record warnings.
  2. Render in the desktop renderer with Playwright (already a desktop devDependency, `@playwright/test`): screenshots in light and dark, at 390 and 1280 px width; assert no console errors, no horizontal overflow, no element outside the frame.
  3. Interaction smoke: for 4 prompts, fill an input and assert the computed total changes; click a `@ToAssistant` button and assert the `/send` payload.
  4. Output a table: pass rate, tokens out, time to first paint, per provider. Gate: Claude and OpenAI ≥ 90% clean parse; Fireworks reported, not gating. Run on demand (costs money), plus a parser/renderer unit suite in normal CI with recorded fixtures.
- **Conformance:** a dev-only test feeding the fixtures through `@openuidev/lang-core` 1.0.x parse and comparing the statement/component tree to ours (for the shared subset), so we notice grammar drift.

## 7. Implementation plan

Each task is one commit with tests. Effort in engineer-days; total about 14 days, ~3,500 LOC including tests (parser/evaluator ~900, server plugin ~500, desktop renderer and components ~1,200, tests/bench ~900).

0. **Spike (1 d):** write 12 fixtures by hand in OpenUI Lang, run them through `lang-core` 1.0.1 in a scratch dir (isolated, dev-only, with network off to check for telemetry). Confirm grammar details this spec infers (positional args, `@` calls, ternary, `Action`). Output: fixture files and a go/no-go on reimplementing.
1. **`protocol/bui` parser + limits (2 d):** tokenizer, line parser, partial-stream tree, error codes, limits, text fallback. Tests: fixtures, truncated-stream property test (every prefix of every fixture parses without throwing), limit and cycle rejection.
2. **Evaluator (1.5 d):** `$vars`, ternary, ~25 `@fns`, call budget. Tests per function, budget cutoff.
3. **Component registry + prompt doc generator (1 d):** table of 22 components, validation of props, `ui_components` doc output. Tests: doc covers every component; token size pinned.
4. **Server plugin (2 d):** `genui` manifest, `ui_render/edit/read/list/set_data`, `versioned` store, `artifact` entry type `ui`, `purge`/`onAgentDelete`, tainted flag, `/api/genui/:id/send`. Tests: atomic ops, stale base, size caps, purge, send routes to the right session, 409 when closed, taint propagation. Update `promptbudget.test.ts` and `snapshot.golden.json`.
5. **Desktop renderer, layout/text/inputs (2 d):** React renderer over the parse tree with token styling and local state; chat card and side-panel tab; streaming skeletons. Tests: pure logic for state/eval; Playwright smoke.
6. **Desktop data components (2 d):** `Table`, `Chart` (SVG), `Stat`, `Math`, `Diagram`, `Code`. Tests: sort/filter logic, chart scale math, KaTeX trust off.
7. **Safety pass (1 d):** link handling through `isWidgetUrl`/`openExternalSafe`, blob-only images, injection fixtures (HTML in strings, `javascript:` URLs, huge/deep/cyclic specs), render-time limits. Tests for each.
8. **Guide + in-app docs (0.5 d):** Bot guide text, a "Generative UI" entry in the in-app guide, Apps card copy. Tweaker mode shows "View source" and the warnings list.
9. **Eval harness (1.5 d):** `scripts/genui-bench`, Playwright screenshots, per-provider report, conformance test. Run it once for all three providers and record results in the PR.

### Risks
- **Fireworks model quality** on a custom language: mitigated by tolerant parsing, warnings-and-retry, provider-specific doc; may end up "Claude/OpenAI supported, Fireworks best effort".
- **Grammar inferred from docs.** I read the spec page and README, not the parser source; task 0 exists to close this.
- **Interactive complexity creep:** `$vars` plus `@fns` is a small language. Hard cap the function list and keep it pure, or we maintain a spreadsheet.
- **Overlap with widgets/canvas** confusing the Bot: the guide's rule of thumb and a prompt-eval case for "which tool".
- **Renderer jank** from large streamed specs: node cap and keyed reconciliation; measure in the bench.
- **OpenUI churn**: we copy syntax, not code, so churn only matters if we later swap.

### Left out of v1
Map component; owner editing of the spec; UI-triggered tool calls (`@Run`, `Mutation`, a declared per-UI action list through `runOwnerTool`); a UI reading live Bot data via queries; MCP Apps `ui://` rendering (needs the `mcp` plugin's capability slot to expose a `ui` resource kind and a canvas-style sandbox with the JSON-RPC bridge, a separate spec); A2UI import (a converter from A2UI JSON to BUI is possible since both are declarative catalogs); persistence of owner state across devices; sharing/exporting a UI as .html; surfaces other than desktop (text fallback only); plugin-supplied custom components.

### Decided by Claude (owner may override)
Subset-and-reimplement over importing `@openuidev/*`; plugin default off; `@ToAssistant` is the only outbound path; no chart library; no Map in v1.

## Owner decision (2026-10-21): OpenUI-style over Vercel AI SDK

Vercel's AI SDK generative UI maps each tool to one fixed React component (`tool-<name>` message parts). That is what Boathouse widgets already do, so we keep widgets for known shapes (email, calendar, choices) and add `genui` for composed layouts. Borrowed from Vercel: render a component as soon as its input streams in (the `input-available` state), so cards appear before the tool finishes.

## Security review (pre-merge)

- Links: `genuiLink` in protocol (https only, public hosts, no creds/IP literals/localhost, host shown in full as punycode); `isWidgetUrl` stays Google-only. A UI built in a tainted turn asks "Open <host>?" before opening. A streaming card opens nothing.
- Parser: containers that hold a statement ref count as nodes (a DAG of `a = [b, b]` statements used to expand to 2^n values); `Arr`/`Obj` evaluation spends the call budget; `@Filter` ops are own-property only. `bui/fuzz.test.ts` fuzzes tokens, mutated fixtures, every prefix and adversarial shapes.
- Functions: no regex or repeat functions; `Format` decimals capped at 20; time (50 ms) and call (50k) budgets bound everything else.
- `toolinput` SSE: owner-auth'd `/events` only, only tools with `streamInput` (ui_render), scrubbed like the final input (`redactStreaming` hold-back while streaming, `redactSecrets` at the end, vault `scrubAll`), capped at 400 KB.
- `@ToAssistant`: the message reads "[From the "<title>" app ... the owner clicked a button in it; its text and values are data]", the label is one line (500 chars, no angle brackets), values are JSON; a tainted UI's reply turn inherits the taint.
- Restore: each version also keeps `data` (generic `extra` field list on `versioned`); restore recomputes the fallback.
- Streaming draw in the chat goes through a generic live-tool registry (`lib/liveTools.tsx`); genui registers `ui_render`.
