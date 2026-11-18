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
