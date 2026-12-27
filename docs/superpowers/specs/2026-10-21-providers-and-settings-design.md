# Providers, Models and a Simpler Settings

> Later change: all spending limits were removed (daily, per Bot, per provider and feature, crew cost and coding session budgets). What this page says about them is history.

Status: design, 2026-10-21. The UX model is Boathouse's: Settings has one "Model" row ("Choose which AI model Boathouse thinks with"), the server fills its choices, and Usage lives inside Settings (see `docs/reverse-engineering/boathouse/findings/renderer.md` §Settings and §3 Models).

## Why

The owner wants three things:

- **A cleaner app.** Usage and Activity move into Settings. Tasks and Routines show only in an **Advanced mode**.
- **More than one model provider.** Anthropic, OpenAI and Fireworks. If a key is valid, the owner can pick its models, but only in Advanced mode.
- **Simplicity.** "The user not having to worry about it." The default experience never mentions providers or models.

## Goals

- **Settings sections** in this order:
  - **General:** theme, notifications, Show avatars, and the Advanced mode switch.
  - **Usage**, which moves in from the rail.
  - **Activity**, which moves in from the rail.
  - **Server**, the Local/Remote setting that already exists.
  - **Advanced only:**
    - **Model:** a single dropdown with a one-line hint.
    - **Providers:** a key field per provider.
    - Today's approvals and auto-review rows, unchanged.
- **Advanced mode switch** (desktop local setting, default off).
  - **Off:** the rail shows the bots, the "+" tile, Library and Settings.
  - **On:** Tasks and Routines appear in the rail, and Settings shows the Advanced sections.
  - Turning it off hides those things but changes nothing on the server.
- **Providers** are `anthropic` (today's), `openai` and `fireworks`.
  - The owner pastes a key and the server checks it right away by listing models. The result is shown as ✓ "Connected · N models" or ✗ with Google-quality plain errors.
  - Keys are stored encrypted with the server's `secrets.key`, the same scheme as the Google tokens. They never reach the renderer after saving; only "•••• last4" is shown.
  - The `.env` `ANTHROPIC_API_KEY` still works and shows as "From server .env".
- **Model choice.**
  - **Global default model.** The `Settings.model` dropdown lists models from every connected provider, grouped by provider. Each entry has a short label and a one-word capability hint ("Best", "Fast", "Cheapest") where it is known.
  - **Per-Bot override**, an Advanced-only field in the Bot editor. It defaults to "Use default".
  - The existing "reviewer model" setting follows the same pattern, as an Advanced-only row.
- **Graceful features.** If the chosen model's provider can't do something, the app quietly uses a fallback or drops the feature. It never shows an error. Details are under "Provider layer".

## Non-goals

- Billing, plans, and per-provider usage limits. Usage keeps showing tokens and cost estimates per model where prices are known, and "—" otherwise.
- Local models (Ollama), Azure, Bedrock, Vertex and Gemini. The provider interface makes them possible later.
- Mixing providers inside one turn. A turn uses one model. Sub-agents use their Bot's model.
- Auto-routing between models.

## Anti-goals

- A first-run or default experience that mentions providers, keys or models.
- A switch to a non-Anthropic model that silently breaks tools, approvals or memory.
- Keys sent to the renderer, written to logs, or put in the agent's box.

## Provider layer (server)

- A `Provider` interface in `packages/server/src/providers/`:
  ```ts
  interface Provider {
    id: 'anthropic' | 'openai' | 'fireworks'
    listModels(key: string): Promise<ModelInfo[]>                  // validate key + list
    stream(req: TurnRequest, signal): AsyncIterable<TurnEvent>      // one model call, normalized events
    caps(model: string): Caps
  }
  interface Caps {
    promptCache: boolean; toolSearch: boolean; contextEditing: boolean
    serverWebSearch: boolean; thinkingSummary: boolean; strictTools: boolean; images: boolean
  }
  ```
  - `TurnRequest` and `TurnEvent` are the loop's current internal shapes: Anthropic-style blocks, which the loop already speaks.
  - The Anthropic provider is today's `claude.ts`, moved behind the interface with no behaviour change.
- **OpenAI** uses the Responses API with function tools, translating in both directions:
  - message blocks, tool calls, tool results and images;
  - streaming text and tool-call deltas;
  - usage tokens.
- **Fireworks** uses its OpenAI-compatible Chat Completions endpoint with function tools, sharing the OpenAI translator where the shapes match.
- **Fallbacks when a capability is missing:**
  - **`promptCache` false.** No cache breakpoints are sent. Context still works, it just costs more.
  - **`toolSearch` false.** Deferred tools aren't sent behind tool search. Instead, a local `tool_search` function tool runs the same BM25 index server-side and loads the matched tool definitions into the next request. One extra round trip.
  - **`contextEditing` false.** The loop's own spill and trim keeps the context under budget (outputs over 2k tokens become `output_read` references), and it compacts at about 70% of the model's context window.
  - **`serverWebSearch` false.** The `web` plugin swaps in local `web_search` and `web_fetch` tools that the server runs. Results are still untrusted and taint the turn as today. Local web search needs a backend: Brave Search API if `BRAVE_API_KEY` is set, otherwise only `web_fetch` is offered and the guide says so.
  - **`thinkingSummary` false.** No thinking entries are shown.
  - **`strictTools` false.** Schemas are sent without `strict`.
  - **`images` false.** Image attachments become a note: "(image omitted: this model can't read images)".
- **Approvals, the taint guard, memory and plugins are provider-agnostic.** They sit above the provider call and don't change.
- **The model list is cached** per provider for 10 minutes and refreshed when a key changes.
  - `ModelInfo` is `{id, label, contextWindow?, hint?}`.
  - Labels come from a small static table of known models, otherwise the raw id.
  - A curated allowlist hides embedding, audio, image and moderation models. For Fireworks, it hides non-chat and non-tool-capable models (keep only models whose metadata says they support tools).
- **Testing.** Each provider's translator is unit-tested against recorded request and response fixtures. There is no network in tests.

## API

- `GET /api/providers` returns, for each provider, `{id, name, connected, source: 'env' | 'settings' | null, last4?, error?, models: ModelInfo[]}`.
- `PUT /api/providers/:id {key}` validates the key and stores it. `DELETE /api/providers/:id` removes it.
- The existing Settings store gains `model` and `reviewerModel` as `'<provider>:<modelId>'`. `Agent.model?` holds the per-Bot override. A missing or unknown model falls back to the default, then to `anthropic:claude-sonnet-5-5`.

## Desktop

- **Rail.** Usage and Activity leave the rail. Tasks and Routines show only in Advanced mode. The Activity badge count moves to the Settings icon as a dot when there is unseen activity.
- **Settings page.** Sections with headers. Advanced sections render only when Advanced mode is on.
  - The **Model** row is one dropdown, grouped by provider, plus a muted line such as "Claude Sonnet 5.5 · Anthropic".
  - **Providers** is a list of three rows: name, key field (masked after save), status pill and Remove.
- **Bot editor.** A "Model" select, shown only in Advanced mode, default "Use default".

## Decisions from the builder check (these override earlier sections where they conflict)

1. **Changing model or provider keeps the session and its history.** Later turns run on the new model; history is translated per provider (`wire.ts` `parts()` for OpenAI/Fireworks, `forAnthropic` strips foreign thinking and unanswered `server_tool_use` blocks for Anthropic).
2. **The seam is `ClaudeClient`.** Each provider implements the existing `ClaudeClient` (`stream`, `review`, `prewarm`) and returns a synthesized `BetaMessage`. A router picks the client by the `provider:` prefix of the model. The loop, `withGuards`, usage and the fakes stay as they are. There is no `TurnEvent` iterable.
3. **Anthropic-shaped messages stay the internal format.** Every non-Anthropic provider has an explicit drop list for `thinking`, `server_tool_use`, `tool_search`, `defer_loading`, `cache_control`, `strict` and `compaction`.
4. **No local BM25 tool search.** Non-Anthropic models get every tool sent up front, without strict. Context editing and compaction are Anthropic-only; others rely on the existing spill. There is no new summariser.
5. **Web search on other providers.**
   - OpenAI uses its built-in Responses `web_search` tool when available.
   - Fireworks gets only a local `web_fetch`. That fetch has SSRF protection: http(s) only, and private, loopback and link-local addresses are rejected after DNS resolution.
   - With `BRAVE_API_KEY` in the server `.env`, a local `web_search` is added. It is env-only, with no UI.
   - Prompt guidance follows the actual tool set through the web plugin's `guide`.
6. **The reviewer model becomes a setting** (`reviewerModel`, Advanced only).
   - If its provider has no key, approvals fail closed to "needs approval".
   - `review()` uses each provider's JSON-schema output mode.
   - A price table covers known models. Unknown models record tokens but use $0 for cost, and Usage shows "—". The daily caps then only count known-priced models, and Usage says so.
7. **`prewarm` does nothing** on non-Anthropic providers.
8. **Advanced mode is per device** (desktop local setting). The chosen model keeps being used when Advanced is off.
9. **Key encryption.** The shared `secrets.key` / AES-256-GCM helper is built by whichever of Google or Providers lands first, in `packages/server/src/secrets.ts`, and the other reuses it.
10. **Model id format.** Model ids become `'<provider>:<id>'`. Bare ids are read as `anthropic:<id>` everywhere (a read-time migration). `Agent.model === ''` means "use default". New Bots get `''` (already fixed in the Settings work).

## Decided by Claude (owner may override)

- OpenAI goes through the Responses API, and Fireworks through Chat Completions.
- Missing capabilities degrade quietly, using the fallbacks above. Local web search needs a Brave key; without one, `web_fetch` is the only web tool.
- There is a global model plus a per-Bot override, both Advanced-only.
- Usage and Activity become Settings sections, not tabs.

## Left to the builder

The Settings section layout within the existing tokens, the known-model label table, and the exact translator structure.
