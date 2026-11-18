# OpenCode as a coding engine

Researched against OpenCode **2.0.20** (`/opt/homebrew/bin/opencode`, 2026-11-17). OpenCode 2.x replaced the 1.x HTTP API; everything below is the v2 surface and is gated on `GET /api/info` reporting `2.x`.

Sources: <https://opencode.ai/docs/permissions/>, <https://opencode.ai/docs/server/>, <https://opencode.ai/docs/config/>, the config schema at <https://opencode.ai/config.json>, `opencode --help`, `opencode run --help`, `opencode serve --help`, and the OpenAPI document a running server serves at `/openapi.json`. The public docs describe the permission model but not the events or the reply endpoint; those were read from the OpenAPI document and confirmed against a running server.

## Findings

**Two ways to drive it.**
- `opencode run [message] --format json` is one-shot. It has `--auto` (approve everything not denied) and no way to answer a permission request, so it cannot be gated. Not used.
- `opencode serve --port 0 --hostname 127.0.0.1` starts the v2 HTTP server and prints `server listening on http://127.0.0.1:<port>`. Basic auth, user `opencode`, password from `OPENCODE_SERVER_PASSWORD`. This is what Boathouse uses, one server per session.
- A plain `opencode run`, `opencode auth list` and similar start the owner's **background service** (`opencode serve --service`) unless `--standalone` is given. Boathouse never calls them for that reason.

**Sessions, streaming, cancel** (all under `/api`, directory passed as `location: { directory }` in bodies and `?location[directory]=` on reads):
- `POST /session` (title, model `{providerID,id}`, `location`, `permissions`), `GET /session/:id`, `POST /session/:id/prompt` (`{text, delivery: steer|queue}`), `POST /session/:id/interrupt`, `GET /session/:id/permission`.
- `GET /event` is a volatile SSE stream across the server. Events used: `session.execution.started|succeeded|failed|interrupted`, `session.tool.input.started`, `session.tool.called`, `session.tool.success|failed`, `session.text.ended`, `session.usage.updated` (cumulative cost and tokens), `session.retry.scheduled`, `permission.asked`, `permission.replied`. A slow consumer fails the stream and events during a drop are lost.
- Sessions persist in OpenCode's own database, so a stopped session resumes on a new server by id.
- Providers load in the background after a location is first used (the public one in about 2 s, config and signed-in ones later), so the first `GET /provider` is short. Boathouse polls until a non-public provider appears or the list has held still for 4 s.

**Permissions.**
- Actions: `shell`, `edit` (edit and write), `read`, `glob`, `grep`, `webfetch`, `websearch`, `external_directory`, `subagent`, `question`, `skill`, `execute` (Code Mode), and `<server>_<tool>` for MCP tools.
- A rule is `{action, resource, effect: allow|ask|deny}`; the last matching rule wins; no match means ask. The built-in `build` agent starts with `* * allow`, so by default almost nothing asks.
- A session can be created with its own `permissions`; they sit above the agent's and the owner's config (verified: a global `* * allow` config does not beat a session `* * ask`).
- `permission.asked` carries `{id, sessionID, action, resources[], save[], metadata, source: {type: "tool", id: <callID>}}`. Reply with `POST /session/:id/permission/:requestID/reply` `{decision: once|always|reject, message?}`. `reject` **with a message** lets the run continue and the model reads the message; without one the run is interrupted.
- A `deny` on `execute`, `subagent` or `question` removes the tool from the model's tool list.

**Models and auth.**
- `--model provider/model#variant`. Boathouse ids are `<provider>:<id>`; the mapping is in `models.ts` (anthropic, openai, fireworks to `fireworks-ai`; `local`, `claude-cli` and custom endpoints have no OpenCode counterpart).
- OpenCode keeps credentials in its own database (`$XDG_DATA_HOME/opencode/opencode.db`, `credential` table) and config in `$XDG_CONFIG_HOME/opencode/opencode.json(c)`. Boathouse never reads or stores either.
- Isolation for tests: `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME` all pointed at a temp dir, plus `OPENCODE_DISABLE_MODELS_FETCH=1`. A custom OpenAI-compatible provider is declared in config as `providers.<id> = { package: "@opencode/ai/providers/openai-compatible", settings: { apiKey, baseURL }, models: { <id>: { modelID, capabilities, limit } } }`.
- Other environment variables found in the binary and used: `OPENCODE_DISABLE_PROJECT_CONFIG` (ignore the repo's `opencode.json`), `OPENCODE_DISABLE_AUTOUPDATE`, `OPENCODE_DISABLE_FILEWATCHER`. `policies` in `OPENCODE_CONFIG_CONTENT` are ignored (they only apply from managed config).

## Design

OpenCode is a second engine under the existing Claude Code sessions, not a second session system.

- `plugins/claude-code/engines.ts` is a small registry (`CodeEngine`: `hint`, `admit`, `query`, `isProcess`). The runner picks the engine when a session is created (`Bot.codingEngine`, else the global default, else Claude Code), records `engine` on the session, and calls `engine.query` where it would call the SDK. Cards, inbox, events, finish and PR facts, the worktree rules, the budget, and the Computer tab are unchanged.
- `plugins/opencode/query.ts` makes `opencode serve` look like the SDK: it yields the same message shapes the runner already reads (init, assistant text and tool_use, tool_result, result) and implements `interrupt` and `close`.
- Spawn rules match Claude Code: cwd is the session's worktree, the env goes through `childEnv` (no Boathouse credentials, and no provider keys: OpenCode signs in with its own `opencode auth login`), and the server is killed with **SIGKILL** on stop, failure or exit (process group, so its shell commands go too, as in #915). The pid is stored on the session so boot recovery reaps an orphan.
- Settings: Bot editor "Coding engine" (Use default / Claude Code / OpenCode); Settings > Models "Coding engine" default and an OpenCode card (installed, version, signed in, saved approvals).
- Model: the session's explicit model, else the Bot's main model, when OpenCode lists that provider and model; otherwise OpenCode's own default (and a line in the session log says so).
- Not signed in: "OpenCode isn't signed in to a provider. Run `opencode auth login` in Terminal." OpenCode's free public provider does not count as signed in.

### Permission bridge

1. Each session is created with `sessionRules()`: `* * ask`, then deny `execute`, `subagent`, `question`, then `shell` denies for the same force-push and hard-reset patterns Claude Code denies.
2. Every `permission.asked` is mapped (`perm.ts`) to the Claude tool the policy already knows (shell to Bash, edit to Edit, write to Write, read, glob, grep, webfetch, websearch; MCP to `mcp__server__tool`) with the exact command or absolute path from the tool call, and passed to `canUseToolFor`, which is `prompts.ask`: the same rules, Skip permissions, autonomy, Coding permission list, "edits" mode, taint, force-push floor and approval card as Claude Code.
3. Allow answers `once`; deny answers `reject` with a message. Boathouse never answers `always`.
4. A tool call that asks twice (folder, then tool) shows one card.

### What can bypass the bridge

- **Saved "always allow" answers inside OpenCode** are answered before ask rules (verified). Boathouse refuses to start a session while the folder's project has any, and Settings has "Clear saved approvals".
- **A repo's own `opencode.json`** is ignored (`OPENCODE_DISABLE_PROJECT_CONFIG`).
- **The owner's global OpenCode config** cannot beat the session rules for tools. It can still add **plugins** and **MCP servers**, which run code inside or beside the server (MCP tool calls are gated; starting the server is not). This is the same trust as the owner's own Claude Code user settings. Not closed.
- **Code Mode (`execute`)** has a bare `fetch` with no permission check; it is denied.
- **`subagent`** child sessions would not carry our rules; denied.
- A missed event (SSE drop) can lose a `permission.asked`; reconnect re-lists the session's pending requests, and an unanswered request leaves the tool waiting, never running.

## What still needs a real provider
A real `opencode auth login` account and model, the real model-id match (for example `anthropic/claude-sonnet-5-5`), a long turn across an SSE drop, and an owner whose OpenCode has plugins or MCP servers.

## OpenCode as a model provider (`opencode:<provider>/<model>`)

A Bot's own chat turns can run on a model served through the owner's OpenCode sign-in, the same way `claude-cli` runs on the Claude plan. Off until the owner turns on **Settings > Models > OpenCode > Use OpenCode models for Bots** (a plugin kv row; `PUT /api/settings` never touches it, and the route is owner only).

- **Models.** The plugin's status probe starts one short-lived `opencode serve`, asks which providers are signed in (OpenCode's free public one does not count) and lists their tool-capable, enabled models from `/api/model`. Ids are `opencode:<providerID>/<modelID>` (the model id may contain slashes). Only models that can run right now reach any picker (`ProviderInfo.models`, `pays: 'plan'`); while the switch is off nothing is probed. Context window and USD price come from OpenCode's own catalog (`priceOf` reads them for this provider), so the Usage page prices the calls under the payer "OpenCode".
- **One `opencode serve` per Bot conversation** (`client.ts`, `createOpenCodeClient`), killed on Stop, idle (10 min), switch off, plugin stop and exit. At most 4 live; attended chats only (`user`, `task`, `triage`), like the Claude plan.
- **System prompt.** The stable part of the Bot's system prompt is the `system` of a custom agent in a 0600 config file (`OPENCODE_CONFIG`); the volatile part rides with each user message in `<system-context>`, so it never restarts the process. A changed stable prompt, model or tool set starts a fresh process and replays the history as one flattened block (`claude-plan/client.ts` `flatten`, the same text the Claude plan sends).
- **Tools.** The session is created with `botRules`: deny `*`, then allow `boathouse_*`. That removes shell, edit, write, read, glob, grep, web, subagent, skill, question and Code Mode (`execute`) from the model's tool list, and also the owner's own MCP servers. Boathouse's tools are a local Streamable-HTTP MCP server (`claude-plan/mcphost.ts`, random bearer token, Host check) added to the running OpenCode with `PUT /api/experimental/mcp/boathouse` (`codemode: false`; the token never reaches a file). OpenCode names them `boathouse_<tool>`.
- **Parking.** A tool call arrives as an MCP request. The handler matches it to the `session.tool.called` event the model's step announced (name and arguments), parks it, and `stream()` returns a `tool_use` message to the unchanged agent loop. The loop runs the tool through its own gate, taint, budget and audit; the next `stream()` carries the `tool_result`, which answers the parked call. The MCP handler never runs anything. A step with tool calls is complete at `session.step.streamed` (its results come later); a text step at `session.step.ended`. Parallel calls of one step come back in one message. The MCP execution timeout is set to 6 h so an approval card can wait.
- **Streaming.** `session.text.delta` and `session.reasoning.delta` go to `StreamHandlers`; `session.tool.input.*` to `tool` and `toolInput`. Tokens come from `session.step.ended` (input, output + reasoning, cache read and write); a tool step ends only after its results are in, so its tokens ride on the next message.
- **Stop.** The abort signal drops the session: the MCP host closes, parked calls get an error result, the OpenCode session is deleted (so the chat does not stay in the owner's OpenCode history) and the process group is SIGKILLed.
- **Errors.** `provider.auth` (or 401/403) becomes a `ConfigError` ending in the `opencode auth login` hint; other provider errors become `ProviderError('OpenCode', status, scrubbed text)`; a stall becomes `StreamStall`; no CLI, no signed-in provider and an unknown model are `ConfigError`s with plain next steps.
- **`review()`.** OpenCode has no JSON-schema mode, so a review is one `session/:id/generate` on a shared tool-less server (5 min idle): the system prompt and the schema ride in the prompt, the answer's first JSON object is parsed, and the schema's required keys are checked (a miss is a `ProviderError`). Token usage is not reported for reviews.
- **Images and files** are not forwarded (`vision: false`); the model is told they were sent.

Measured on 2.0.20: OpenCode reports an MCP server `connected` about 100 ms before its tools reach the model, and there is no API for it, so a first turn waits 300 ms after `connected`. Core seams added for this: `ProviderId` `opencode`, `providers/cliclient.ts` (a client registry; `claude-cli` uses it too), `createRouter`'s `plugin` lookup, and `providers/keys.ts` `setOpenCodeProvider`.

Live check (spends a few cents of the owner's provider account): `BOATHOUSE_LIVE_OPENCODE=1 npx tsx --test src/plugins/opencode/live.test.ts` from `packages/server`.
