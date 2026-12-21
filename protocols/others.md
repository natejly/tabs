# Protocols brief: everything else a desktop agent host should speak (late 2026)

Researched 2026-12-19. Scope: the protocols around AG-UI / A2A / A2UI / MCP Apps that those briefs do not cover: MCP core (latest revision), ACP, Agent Skills, Claude Code plugins and marketplaces, AGENTS.md, run APIs (Open Responses, LangGraph Agent Protocol), and agent payment / identity protocols.

## How to read the fact marks

Every fact carries one of these marks.

- **[V]** verified: I read the primary page's own text today (the fetch returned the page verbatim).
- **[VS]** verified through a summary: I fetched the primary page today, but the fetch tool returned a model-written summary of it, so exact wording and field spelling are one step removed. Re-check before coding against it.
- **[L]** local evidence read today: Tabs' installed dependencies in `wt-base`, or T3 Code's source in `refs/t3code` (third-party, treated as evidence of real-world usage only).
- **[R]** recalled, not verified today.
- **[I]** my inference from verified facts.

Things I could not verify are listed in "Open questions" at the end.

## Ranking for Tabs

| # | Protocol | Status on 2026-12-19 | Tabs should be | Why |
| - | - | - | - | - |
| 1 | MCP core `2026-07-28` | Current revision [V] | Client (must), server (already is, for coding sessions) | Tabs speaks `2025-11-25` today through SDK 1.32.1 [L]. The new revision is stateless and drops the handshake, so a legacy-only client fails against modern-only servers [V]. |
| 2 | ACP (Agent Client Protocol) | v1 stable (schema 1.39.0), v2 in Preview (2.0.0-beta.8) [VS] | Client (yes), agent (later, optional) | One adapter drives Claude, Codex, Cursor and ~30 other coding agents over stdio [VS]. T3 Code builds its whole "any agent" story on it [L]. |
| 3 | Agent Skills (`SKILL.md`) | Open standard, spec stable [V] | Host / consumer (already is) | Cross-vendor, cheap, and now also deliverable over MCP [V]. |
| 4 | Claude Code plugins + marketplaces | Vendor format, heavily used, changing fast [V] | Importer (already is, partially) | It is the de facto packaging for skills + MCP + hooks. Tabs imports skills and remote MCP only [L]. |
| 5 | MCP extensions: Tasks, Skills over MCP, Events, Server Cards, auth extensions | Tasks/Skills/Events/Server Cards Beta, auth + Apps Stable [V] | Client for Tasks and Skills; watch Events | Tasks is the long-running-operation answer and is headed for core [V]. |
| 6 | AGENTS.md | Stewarded by the Agentic AI Foundation (Linux Foundation) [VS] | Reader and writer | Free to support; every coding engine Tabs drives reads it. |
| 7 | Open Responses | LF project, spec + compliance suite [VS] | Client only, when a model provider needs it | It is a model-call API, not an agent-interop protocol. |
| 8 | LangGraph Agent Protocol | Alive but small; its streaming protocol is marked deprecated [VS] | Not at all | No engine or client Tabs cares about speaks it. |
| 9 | Payments / identity (Agentic Commerce Protocol, AP2, x402, Web Bot Auth) | Real but early; none is a host requirement [VS] | Not now. Watch Web Bot Auth for the Bot browser | Tabs' Bots should not move money on their own anyway. |

---

## 1. MCP core, revision 2026-07-28

**What it is.** The Model Context Protocol connects a host application (through per-server clients) to servers that expose tools, resources and prompts over JSON-RPC 2.0. Revision `2026-07-28` is the current one and it is a breaking redesign: the protocol is now stateless, with no `initialize` handshake and no sessions [V].

### Versions and dates

- Current revision: `2026-07-28`. Previous: `2025-11-25`, before that `2025-06-18` [V].
- Releases are every six months, "generally on the last Tuesday of March and September" [V]. The next revision would land around the end of March 2027 [I].
- Features can be Deprecated and stay for at least twelve months before removal [V].
- Tabs today: `@modelcontextprotocol/sdk` 1.32.1 with `LATEST_PROTOCOL_VERSION = '2025-11-25'`, `DEFAULT_NEGOTIATED_PROTOCOL_VERSION = '2025-03-26'`, supported `2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05, 2024-10-07` [L]. So the installed SDK cannot speak `2026-07-28`.

### What 2025-11-25 added over 2025-06-18 [V]

- OpenID Connect Discovery 1.0 for authorization server discovery.
- Icons on tools, resources, resource templates and prompts (SEP-973).
- Incremental scope consent through `WWW-Authenticate` (SEP-835).
- Tool-name guidance (SEP-986).
- Elicitation enums: titled, untitled, single-select, multi-select (SEP-1330); defaults for all primitive types (SEP-1034).
- **URL mode elicitation** (SEP-1036).
- **Sampling with tools**: `tools` and `toolChoice` on `sampling/createMessage` (SEP-1577).
- **OAuth Client ID Metadata Documents** as the recommended registration mechanism (SEP-991).
- **Experimental tasks** (SEP-1686).
- Protected Resource Metadata aligned with RFC 9728, `WWW-Authenticate` optional with `.well-known` fallback (SEP-985).
- Servers must answer an invalid `Origin` with HTTP 403.
- Input validation errors are tool execution errors, not protocol errors (SEP-1303).
- JSON Schema 2020-12 is the default dialect (SEP-1613).
- SSE streams may be closed by the server at will, for polling (SEP-1699).

### What 2026-07-28 changed over 2025-11-25 [V]

Major:

1. **Sessions removed.** No `Mcp-Session-Id`. `tools/list`, `resources/list`, `prompts/list` no longer vary per connection. Cross-call state is an explicit server-minted handle passed as an ordinary tool argument (SEP-2567).
2. **Handshake removed.** No `initialize` / `notifications/initialized`. Every request carries, in `params._meta`: `io.modelcontextprotocol/protocolVersion`, `io.modelcontextprotocol/clientCapabilities`, and (SHOULD) `io.modelcontextprotocol/clientInfo`. Servers SHOULD put `io.modelcontextprotocol/serverInfo` in each result's `_meta` (SEP-2575).
3. **`server/discover`** is mandatory on servers. It returns `supportedVersions`, `capabilities`, `instructions`, `ttlMs`, `cacheScope`. Calling it is optional for clients.
4. **`subscriptions/listen`** replaces the HTTP GET stream and `resources/subscribe` / `resources/unsubscribe`. One long-lived POST response stream; the client opts in to `toolsListChanged`, `promptsListChanged`, `resourcesListChanged`, `resourceSubscriptions`; the first event is `notifications/subscriptions/acknowledged`; each notification is tagged with `io.modelcontextprotocol/subscriptionId`.
5. **Removed:** `ping`, `logging/setLevel`, `notifications/roots/list_changed`. Log level is per request via `io.modelcontextprotocol/logLevel` in `_meta`.
6. **Tasks moved out of core** into the extension `io.modelcontextprotocol/tasks` and were redesigned (see section 5).
7. **Multi Round-Trip Requests (MRTR)** replace server-initiated requests. A server that needs `elicitation/create`, `sampling/createMessage` or `roots/list` returns a result with `resultType: "input_required"`, an `inputRequests` map and an optional opaque `requestState`. The client gathers the answers and re-sends the original request with a new JSON-RPC `id`, `inputResponses` keyed the same way, and the exact `requestState`. Allowed only on `tools/call`, `resources/read`, `prompts/get` (SEP-2322).
8. **Every result has `resultType`**: `"complete"` or `"input_required"` (plus `"task"` with the Tasks extension). A missing field from an older server means `"complete"`.
9. **No SSE resumability.** `Last-Event-ID` and event IDs are gone. A broken stream loses the request; re-issue it with a new id.

Minor but implementer-relevant:

- `extensions` field on client and server capabilities.
- OpenTelemetry trace context in `_meta`: `traceparent`, `tracestate`, `baggage` (SEP-414).
- `tools/list` SHOULD be in deterministic order (prompt-cache friendly).
- Required HTTP headers `Mcp-Method`, `Mcp-Name`; custom headers from tool parameters through `x-mcp-header` (SEP-2243).
- `ttlMs` and `cacheScope` (`"public"` | `"private"`) required on `server/discover`, `tools/list`, `prompts/list`, `resources/list`, `resources/read`, `resources/templates/list` results (SEP-2549).
- Resource not found is now `-32602`, was `-32002` (SEP-2164).
- `inputSchema` / `outputSchema` accept any JSON Schema 2020-12 keyword; `structuredContent` may be any JSON value (SEP-2106).
- `notifications/elicitation/complete` and `elicitationId` (both from 2025-11-25) are removed.
- Error code ranges: `-32000..-32019` implementation-defined, `-32020..-32099` reserved for MCP. `HeaderMismatch` = `-32020`, `MissingRequiredClientCapability` = `-32021`, `UnsupportedProtocolVersion` = `-32022`.
- Authorization: `iss` validation (RFC 9207, SEP-2468), `application_type` required in Dynamic Client Registration (SEP-837), credentials bound to the issuing authorization server (SEP-2352).

Deprecated in 2026-07-28 (still work, do not add new support) [V]:

- **Roots, Sampling and Logging** (SEP-2577). Suggested replacements: pass paths as tool parameters or resource URIs; call the LLM provider directly; log to stderr or OpenTelemetry.
- HTTP+SSE transport (the 2024-11-05 one).
- `includeContext` values `"thisServer"` and `"allServers"`.
- OAuth Dynamic Client Registration (RFC 7591), in favour of Client ID Metadata Documents.

### Wire-level facts [V]

**stdio.** One JSON-RPC message per line, no embedded newlines, UTF-8. Server writes only MCP messages to stdout; stderr is free-form logging and does not imply an error. The server MUST NOT write JSON-RPC requests to stdout. Cancellation is `notifications/cancelled`. Shutdown: close stdin, wait, then SIGTERM, then SIGKILL.

**Streamable HTTP.**

- One endpoint, POST only. GET and DELETE get `405` from a modern-only server.
- Client sends `Accept: application/json, text/event-stream` and must handle both response types.
- Required request headers: `MCP-Protocol-Version` (must equal the `_meta` value), `Mcp-Method` (all requests), `Mcp-Name` (`tools/call`, `resources/read`, `prompts/get`; value is `params.name` or `params.uri`).
- Tool parameters annotated with `x-mcp-header: "<Name>"` in `inputSchema` are mirrored as `Mcp-Param-<Name>`. Clients MUST support this. Only primitive `string` / `integer` / `boolean` properties reachable through `properties` chains. A tool with an invalid annotation must be dropped from the client's tool list.
- Non-ASCII or unsafe header values use the sentinel `=?base64?<base64 of UTF-8>?=`.
- A notification POST returns `202 Accepted` with no body.
- Unknown method: HTTP `404` with JSON-RPC `-32601`. Unsupported version: `400` with `-32022` and `data: { supported: [...], requested: "..." }`. Header/body mismatch or missing required header: `400` with `-32020`.
- Cancellation on HTTP is closing the response stream. No `notifications/cancelled` is expected.
- Servers MUST validate `Origin` and answer `403` if it is present and invalid; SHOULD bind to 127.0.0.1 when local; SHOULD authenticate every connection.
- Servers SHOULD send `X-Accel-Buffering: no` on SSE responses and may send `:` comment lines as keep-alive.

**Dual-era interop** (modern = `2026-07-28`+, legacy = `2025-11-25` and earlier).

- stdio: send `server/discover` first. A `DiscoverResult` or a recognized modern error means modern. Any other error or a timeout means legacy: fall back to `initialize`. Do not key the fallback on one error code.
- HTTP: send a modern request. On `400`, inspect the body: a recognized modern JSON-RPC error means modern (fix and retry); anything else means legacy: fall back to `initialize`, and from there possibly to HTTP+SSE.
- Cache the era per server process (stdio) or per origin (HTTP).
- A legacy-only client against a modern-only server fails with no fall-forward. A modern-only server SHOULD name its supported versions in the error it returns to `initialize`.
- A dual-era server picks behaviour from how the client opens: per-request `_meta` means stateless; `initialize` means legacy semantics for that process or session.

**Elicitation.**

- Capability: `"elicitation": { "form": {}, "url": {} }` in `clientCapabilities`. `{}` means form only.
- Form mode: `{ mode: "form", message, requestedSchema }`. Schema is a flat object of string (`format`: `email`, `uri`, `date`, `date-time`), number/integer, boolean, enum (`enum`, or `oneOf` with `const`/`title`), and multi-select arrays of enums. Defaults are allowed.
- URL mode: `{ mode: "url", message, url }`. It is for third-party sign-in, payment or secrets that must not pass through the client. It is not for authorizing the client to the MCP server.
- Response: `{ action: "accept" | "decline" | "cancel", content? }`. For URL mode, `accept` only means the user agreed to open the URL; completion is learned by retrying the original request.
- Servers MUST NOT ask for passwords, API keys, tokens or payment credentials in form mode.

**Authorization** (HTTP transports only; stdio servers take credentials from the environment).

- Based on OAuth 2.1 (draft-ietf-oauth-v2-1-13), RFC 6750, RFC 8414, RFC 7591, RFC 8707, RFC 9728, RFC 9207, OAuth Client ID Metadata Documents (draft-ietf-oauth-client-id-metadata-document-00), OIDC Discovery.
- Servers MUST implement Protected Resource Metadata (RFC 9728); clients MUST use it to find the authorization server. Clients MUST support both RFC 8414 and OIDC discovery.
- Registration priority for a client: pre-registered credentials, then Client ID Metadata Documents if the AS advertises `client_id_metadata_document_supported`, then Dynamic Client Registration if there is a `registration_endpoint`, then ask the user.
- Client ID Metadata Document: the `client_id` is an `https` URL with a path; the JSON at that URL must contain `client_id` (identical to the URL), `client_name`, `redirect_uris`. The spec's example uses loopback redirects (`http://127.0.0.1:3000/callback`) and `token_endpoint_auth_method: "none"`.
- Dynamic Client Registration: MUST send `application_type`; desktop apps SHOULD use `"native"`.
- `resource` parameter (RFC 8707) MUST be in both the authorization and the token request and name the MCP server's canonical URI.
- Record the AS `issuer` before redirecting and validate `iss` on the response (RFC 9207) before redeeming the code. No normalization before comparing.
- `Authorization: Bearer` on every request. Never in the query string.
- Step-up: `403` with `WWW-Authenticate: Bearer error="insufficient_scope", scope="..."`. The client re-authorizes with the union of previously requested scopes and the challenged ones, with a retry limit.
- Persisted client credentials are keyed by issuer and never reused with another AS.
- Servers MUST validate token audience and MUST NOT pass tokens through to other services.

### SDK packages

- `@modelcontextprotocol/sdk` 1.x: npm `latest` is 1.32.3 [VS]; Tabs pins 1.32.1 [L]. This line tops out at `2025-11-25` in the installed copy [L].
- v2 line, split packages: `@modelcontextprotocol/client`, `@modelcontextprotocol/server`, `@modelcontextprotocol/core`, `@modelcontextprotocol/server-legacy`, `@modelcontextprotocol/codemod` at 2.6.0 (17 Dec), plus adapters `@modelcontextprotocol/node` 2.1.3, `@modelcontextprotocol/express` 2.0.3, and `hono` / `fastify` packages [VS]. `@modelcontextprotocol/client` 2.6.0 needs Node >= 20 and `zod ^4.2.0` [VS]. Tabs is on zod 3.25.76 [L], so the move includes a zod major bump.
- v2.6.0 release notes say Tasks and Events are served "on protocol 2026-07-28 only" [VS].
- MCP Apps bridge lives in `modelcontextprotocol/ext-apps` (v2.2.0 referenced by the client matrix) [V].

### Where Tabs is today [L]

From a quick read of `wt-base/packages/server/src/plugins/mcp/servers.ts`: the client uses `Client` + `StreamableHTTPClientTransport` with a static `Authorization: Bearer` header; auth is `'none' | 'bearer'` only (no OAuth flow); stdio servers exist and are owner-only; limits are 100 tools, 20 kB schema, 100 kB result. Tabs also hosts MCP servers for coding sessions (`plugins/claude-plan/mcphost.ts`, `plugins/claude-code/browsermcp`). I did not find elicitation, OAuth discovery, or tasks handling in the MCP plugin with a grep; treat that as "probably absent", not proven.

### Minimum correct implementation: client (Tabs calling servers)

1. Be dual-era. HTTP: try modern, inspect a `400` body, fall back to `initialize`. stdio: probe with `server/discover` and a timeout. Cache the result per server.
2. On every modern request send the three `_meta` keys and the mirrored headers (`MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`, any `Mcp-Param-*`).
3. Branch on `resultType`. Implement the MRTR loop: answer `inputRequests`, echo `requestState` byte-for-byte, new JSON-RPC id, cap the number of rounds.
4. Declare only what you implement in `clientCapabilities`. Do not add new Roots, Sampling or Logging support.
5. Elicitation form mode: render from the restricted schema, show which server asks, let the owner edit, decline or cancel.
6. Elicitation URL mode: show the full URL, highlight the host, get consent, never pre-fetch, and open it where neither the client nor the model can read the page.
7. OAuth: RFC 9728 discovery from the `401`, both AS discovery forms, PKCE, `resource` parameter, `iss` check, CIMD first, DCR with `application_type: "native"` as fallback, tokens sealed and keyed by issuer, step-up with scope union.
8. Use `subscriptions/listen` for list-changed and resource updates; honour `ttlMs` / `cacheScope` for list caching.
9. Drop tools whose `x-mcp-header` annotations are invalid, and log why.
10. Treat a dropped stream as a lost request and re-issue; there is no resumption.

### Minimum correct implementation: server (Tabs exposing tools to coding agents)

1. Implement `server/discover` and answer every request statelessly from its `_meta`.
2. Keep answering `initialize` too (dual-era) for as long as Claude Code, Codex or Cursor ship legacy clients. Check each engine before dropping it.
3. Put `resultType` on every result; `ttlMs` + `cacheScope` on list/read/discover results; return tools in a stable order.
4. Validate `Origin` (403), bind to 127.0.0.1, require a per-session token, validate mirrored headers against the body (`-32020`).
5. Ask the owner through MRTR (`input_required` with `elicitation/create`), not through server-initiated requests. Integrity-protect `requestState` (HMAC or AEAD) with principal, TTL and a digest of the original request inside.
6. Return `-32022` with `supported` for unknown versions, `404` + `-32601` for unknown methods.
7. For anything that outlives a request (a Bot run, a browser task), return a Task (section 5) instead of holding the stream.

### Security notes

- Tool descriptions, annotations and `serverInfo` are untrusted unless the server is trusted; never use `serverInfo` for security decisions [V].
- **URL-mode elicitation and the shared browser.** The spec requires opening the URL "in a secure manner that does not enable the client or LLM to inspect the content or user inputs" and names a plain embedded web view as the wrong choice [V]. Tabs' built-in browser is shared with Bots, so these URLs belong in the system browser or in a tab the Bot cannot read [I].
- `requestState` passes through the client; servers must treat it as attacker-controlled [V].
- Local HTTP servers without Origin checks are open to DNS rebinding from any web page [V]. This applies to Tabs' own local server.
- Tokens: audience-bound, never forwarded, never in URLs; a server must not hand third-party credentials obtained through URL elicitation back to the client [V].
- The MCP Registry does no security scanning; it delegates to package registries and aggregators [V].

### MCP Registry [V]

- Official metadata registry for public servers, "currently in preview"; breaking changes or data resets may occur.
- Stores `server.json` metadata that points at npm / PyPI / Docker packages or remote URLs. Names are reverse-DNS (`io.github.user/server`, `com.example/server`) and verified by GitHub, DNS or HTTP challenge.
- "Not intended to be directly consumed by host applications." Hosts should talk to a downstream registry (a marketplace or a private sub-registry) that implements the same OpenAPI spec. Aggregators poll roughly hourly.
- Does not support private servers.
- Role for Tabs: client of any registry that implements the registry OpenAPI; do not hard-wire the official one as the only source [I].

---

## 2. ACP, the Agent Client Protocol

**What it is.** ACP standardizes how a client (an editor or any host with a UI) drives a coding agent that runs as a subprocess: sessions, prompts, streamed updates, permission requests, and optional client-provided file and terminal access. It is JSON-RPC 2.0 over stdio, and it is the protocol Zed, JetBrains and T3 Code use to run Claude, Codex, Cursor, Gemini CLI, Copilot and others [VS][L].

Do not confuse it with the Agentic Commerce Protocol (section 9) or the older IBM "Agent Communication Protocol"; all three are abbreviated ACP.

### Versions and dates

- Protocol version is an integer. Stable is `1`; `2` is in Preview [VS].
- Schema releases: **v1.39.0** (marked Latest, 16 Dec) and **v2.0.0-beta.8** (pre-release, 16 Dec). Rust crate v1.26.0 the same day [VS]. The releases page shows no year; 2026 is inferred [I].
- "ACP v2 is available in Preview" was published 2026-11-20. Preview is the last stage before stable; the design is "settled enough to build on" but not frozen. Remote transports and prompt steering/queueing are not in the Preview [VS].
- Recent v1 additions (Dec): session options stabilized, `token_usage` updates and `cumulativeUsage`, `session/rewind` (v2-only), session titles stabilized, ACP error codes for MCP-over-ACP [VS].
- Features stabilized during 2026, from the announcements index [VS]: session list, session info update, session config options, session resume, session close, session delete, logout, additional workspace roots, message IDs, usage updates, request cancellation, boolean config options, elicitation, terminal authentication, tool call names, session compaction, session notices, client-provided system prompts, plan operations, subagent sessions, auth status, client-set session titles, session options, the ACP Registry, and Rust + TypeScript SDK 1.0.
- T3 Code pins schema `v2.0.0-alpha.3` and `v1.35.0` and "negotiates ACP v2 preview when supported and falls back to ACP v1 automatically" [L]. That is already four v1 minors and several v2 pre-releases behind.

### Wire-level facts, v1

- Transport: stdio only is defined. UTF-8, one JSON-RPC message per line, no embedded newlines, logs on stderr. A Streamable HTTP / WebSocket transport is still an RFD draft. Custom transports are allowed if they keep the message format and lifecycle [VS].
- Conventions: object keys camelCase, discriminator values snake_case, file paths absolute, line numbers 1-based [VS].
- `initialize` request: `{ protocolVersion: 1, clientCapabilities: { fs: { readTextFile, writeTextFile }, terminal, auth: { terminal }, elicitation, ... }, clientInfo: { name, title?, version } }`. Response: `{ protocolVersion, agentCapabilities: { loadSession, promptCapabilities: { image, audio, embeddedContext }, mcpCapabilities: { http, sse }, sessionCapabilities, auth }, agentInfo, authMethods }` [VS].
- Version negotiation: the client sends its latest; the agent echoes it or answers with its own latest; the client disconnects if it cannot speak that [VS].
- Agent methods. Baseline: `initialize`, `authenticate`, `session/new`, `session/prompt`. Optional: `session/load`, `session/list`, `session/resume`, `session/close`, `session/delete`, `logout`, `auth/status`, `session/set_mode`, `session/set_config_option`, `session/options`, `session/set_title`. Notification: `session/cancel` [VS].
- Client methods. Baseline: `session/request_permission`. Optional: `fs/read_text_file`, `fs/write_text_file`, `terminal/create`, `terminal/output`, `terminal/release`, `terminal/wait_for_exit`, `terminal/kill`, `elicitation/create`. Notifications received: `session/update`, `elicitation/complete`, `auth/status_update` [VS].
- `session/prompt` takes `{ sessionId, prompt: ContentBlock[] }` and its response ends the turn with `stopReason`: `end_turn`, `max_tokens`, `max_turn_requests`, `refusal`, `cancelled` [VS].
- `session/update` variants (`sessionUpdate` field): `user_message_chunk`, `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `plan`, `plan_update`, `plan_removed`, `available_commands_update`, `current_mode_update`, `config_option_update`, `session_info_update`, `usage_update`, `notice`, `compaction_update`, `compaction_summary_chunk`, `subagent_update`, `session_message`, `session_message_chunk` [VS].
- Permission options have `kind`: `allow_once`, `allow_always`, `reject_once`, `reject_always`. The response outcome is `{ outcome: "selected", optionId }` or `{ outcome: "cancelled" }` [L, from T3's generated v1 schema].
- Cancellation: the client sends `session/cancel`, marks unfinished tool calls cancelled, and MUST answer every pending `session/request_permission` with `cancelled`. The agent MUST answer the original `session/prompt` with `stopReason: "cancelled"`, not an error [VS].
- Elicitation exists in ACP too, with `form` / `url` modes; unlike MCP, an empty `{}` capability advertises no form support [VS].
- MCP servers are passed to the agent at `session/new` (`mcpServers`); the agent declares `mcpCapabilities.http` / `.sse` [VS]. T3 notes that some adapters drop injected HTTP servers ("codex-acp 1.2.0 and pi-acp drop injected HTTP servers") [L].

### What v2 changes [VS]

- `session/prompt` returns `{ messageId }` when the message is inserted; it no longer means the turn ended. Progress and completion arrive as `state_update` with `running`, `idle`, `requires_action`, `unknown`; stop reasons move onto the idle update.
- Removed: `session/load` (use `session/resume` with `replayFrom: { "type": "start" }`), `fs/*`, `terminal/*` and their capabilities (expose client-side tools as MCP servers instead), `session/set_mode` and `current_mode_update` (use config options), the `tool_call` update (the first `tool_call_update` creates the call), `plan` (use `plan_update` with a `planId`).
- Renamed: `authenticate` to `auth/login`, `logout` to `auth/logout`; auth descriptor `id` to `methodId` with a required `type`; `agentCapabilities.promptCapabilities` to `capabilities.session.prompt`; boolean capability flags become `{}` objects.
- Required once `session` is advertised: `session/new`, `session/list`, `session/resume`, `session/close`, `session/prompt`, `session/cancel`, `session/update`.
- `messageId` required on all message chunks and updates; `user_message`, `agent_message`, `agent_thought` are whole-message upserts.
- `session/request_permission` requires `title`; optional `description` and `subject` replace the bare `toolCall`.
- New `tool_call/cancel` and `terminal/cancel`.
- Negotiation: send `initialize` with `protocolVersion: 2`. A v2 agent picks the highest version at or below the request, or returns `-32022` with `requested` and `supported`. A v1-only agent may answer `protocolVersion: 1`. Keep both handler sets and choose per connection.
- **MCP-over-ACP** (RFD, draft): an `mcpServers` entry of `{ "type": "acp", "name", "serverId" }` lets the client serve MCP tools over the ACP connection itself through `mcp/message`, targeting MCP `2026-07-28` only (no MCP handshake). Capability: `agentCapabilities.mcpCapabilities.acp: true` (v1) or `capabilities.session.mcp.acp: {}` (v2). Earlier drafts had `mcp/connect` and `mcp/disconnect`; the current one removed them. T3's pinned alpha.3 schema still has them [L], which shows how fast this is moving.

### ACP Registry

- Stabilized feature; a curated list limited to agents that support authentication [VS].
- Index: `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json` [VS][L]. Icons at `https://cdn.agentclientprotocol.com/registry/v1/latest/<agent-id>.svg` [L].
- Entry shape as T3 decodes it [L]: `id`, `name`, `version`, `description`, optional `authors`, `license`, `website`, `repository`, `icon`, and `distribution` with any of `binary` (map of platform to `{ archive, cmd, sha256?, args?, env? }`), `npx` (`{ package, args?, env? }`), `uvx` (same).
- Listed agents include Amp, Auggie CLI, Claude Agent, Codex, Cursor, Gemini CLI, GitHub Copilot, goose, Kiro CLI, OpenCode, Qwen Code, Cline, Devin, Junie, Kilo, Mistral Vibe [VS]. T3's docs also name Grok Build, Pi and Antigravity as built-in ACP providers [L]; I did not confirm Grok Build in the registry index itself.
- T3's hardening choices, worth copying [L]: HTTPS-only URLs without embedded credentials, exact-version `npx` / `uvx` packages only, SHA-256 check of binaries when provided, 1 MiB cap on the index, 512-agent cap, installs under a versioned tools folder, an executable override, no shell expansion of arguments.

### SDK packages

- TypeScript: `@agentclientprotocol/sdk` 2.15.0. Exports include `.` (v1), `./experimental/v2`, `./experimental/v2/unstable`, `./experimental/server`, `./experimental/http-client`, `./experimental/ws-client`, `./experimental/mcp-server`, `./experimental/mcp-http`, and the JSON schemas under `./schema/v1/` and `./schema/v2/`. Peer deps: `zod ^3.25.76 || ^4.0.0`, optional `@modelcontextprotocol/server ^2.4.0` [VS].
- Rust crate `agent-client-protocol` (v2 behind `unstable_protocol_v2`), plus Kotlin, Java and Python libraries [VS].
- Adapters: the Claude and Codex adapters serve v2 alongside v1 [VS]. T3 runs `claude-agent-acp` (with `CLAUDE_AGENT_ACP_EXPERIMENTAL_V2`) and `codex-acp` [L]. Their npm scopes are [R]: not checked today.

### Where Tabs is today [L]

Tabs had an ACP engine and removed it: `acp-engine` is in the list of retired plugin ids in `plugins/agents/index.ts`, and the protocol package describes a removed engine "(opencode, cursor, acp)". Claude Code runs through `@anthropic-ai/claude-agent-sdk` 0.3.307, Codex through `plugins/codex-cli`, Cursor through the `cursor-agent` CLI.

### Should Tabs support it

- **As client: yes**, as the generic engine for everything that is not Claude Code. Claude Code's native SDK gives Tabs more than ACP does (hooks, plugins, subagent detail), so keep that. For Codex, Cursor, Grok Build and the long tail, one ACP client plus the registry replaces a per-CLI integration each [I].
- Start on v1, written so v2 handlers can sit beside it. Do not build on v2-only behaviour until it leaves Preview.
- **As agent: optional, later.** Exposing a Bot as an ACP agent would let Zed or JetBrains drive it. Nothing in the owner's request needs that.

### Minimum correct implementation: client

1. Spawn the agent with an argv array (no shell), newline-delimited JSON-RPC on stdio, stderr captured as logs.
2. `initialize` with `protocolVersion: 1` and only the capabilities you really implement. Omit `fs` and `terminal` unless Tabs serves them.
3. Handle `authMethods`: run `authenticate`, including terminal auth if advertised.
4. `session/new` with an absolute `cwd` and the MCP servers to inject; `session/prompt`; render every `session/update` variant you declared support for and ignore unknown ones without crashing.
5. Answer `session/request_permission` from Tabs' approval system; map the four option kinds; answer `cancelled` for all pending requests on cancel.
6. `session/cancel` on stop, then wait for the `cancelled` stop reason.
7. Use `session/list` / `session/resume` / `session/close` when advertised, so sessions survive a restart.
8. Verify what you install from the registry (version pin, hash) and show the owner that it is third-party code.

### Minimum correct implementation: agent (if ever)

1. Speak v1 on stdio; answer `initialize` with the negotiated version, `agentInfo`, capabilities, `authMethods`.
2. Implement `session/new`, `session/prompt`, `session/cancel`, stream `session/update`, end each turn with a `stopReason`.
3. Ask before acting with `session/request_permission` and honour the answer; return `cancelled` rather than an error after a cancel.
4. Advertise only the optional session methods you implement.

### Security notes [VS]

- ACP does not sandbox the agent; it runs with its process's permissions. Permission requests enforce nothing by themselves.
- Treat every agent-authored string, URI and path as untrusted, including replayed history. Sanitize or disable raw HTML in rendered Markdown, neutralize terminal control sequences, show full link targets, do not fetch or open links without a user action.
- Identify the agent from your own launch configuration, not from self-reported `agentInfo`.
- Do not read `file:` URIs outside the session's roots without a user action. Throttle permission requests and output.
- No credentials in `_meta`.
- Proxies see and can alter all traffic.

---

## 3. Agent Skills (SKILL.md)

**What it is.** A skill is a folder with a `SKILL.md` file (YAML frontmatter plus Markdown instructions) and optional `scripts/`, `references/`, `assets/`. Agents load the name and description up front and the body only when the task calls for it [V].

### Status

- Originally developed by Anthropic, released as an open standard, repository `github.com/agentskills/agentskills`, spec at agentskills.io [V].
- Now also an MCP extension (`io.modelcontextprotocol/skills`, Beta) [V], and ACP has an "Agent Skills" RFD [VS].
- Tabs already parses SKILL.md with the spec's limits (`name` regex, 64 / 1024 characters) in `packages/server/src/skills.ts` [L].

### Format facts [V]

| Field | Required | Constraint |
| - | - | - |
| `name` | yes | 1-64 chars, `a-z`, `0-9`, `-`; no leading, trailing or double hyphen; must match the parent directory name |
| `description` | yes | 1-1024 chars; what it does and when to use it |
| `license` | no | name or bundled file reference |
| `compatibility` | no | 1-500 chars |
| `metadata` | no | map of string to string |
| `allowed-tools` | no | space-separated string, experimental, e.g. `Bash(git:*) Read` |

- Progressive disclosure: metadata about 100 tokens per skill at startup; body under 5000 tokens recommended and under 500 lines; resources on demand.
- File references are relative to the skill root and one level deep.
- Validator: `skills-ref validate ./my-skill`.

### Host guidance from the standard [V]

- Scan a client-specific directory and the cross-client convention at both scopes: `<project>/.agents/skills/`, `~/.agents/skills/`. Some hosts also scan `.claude/skills/` for compatibility.
- Project-level skills override user-level ones on a name collision; warn when one is shadowed.
- Be lenient when loading: a name that mismatches the directory or exceeds 64 chars is a warning; a missing description or unparseable YAML skips the skill. Retry unquoted-colon values by quoting them.
- Gate project-level skills on folder trust, since a cloned repository is untrusted.
- Offer the catalog in the system prompt or in a dedicated activation tool's description; constrain the tool's `name` to an enum; register nothing when there are no skills.
- Let the user activate explicitly (`/name` or `$name`).
- Protect activated skill content from context compaction and avoid loading the same skill twice.
- Allow-list the skill directory for reads so bundled files do not prompt.

### Should Tabs support it

Yes, as a host. It already does. Gaps to check against the list above: the `.agents/skills/` paths, lenient loading, compaction protection, trust gating for project skills.

### Minimum correct implementation: host

1. Discover `*/SKILL.md` in the scopes above, with depth and count bounds.
2. Parse frontmatter; keep `name`, `description`, location; apply the lenient rules.
3. Disclose name + description only; load the body on activation; load resource files only when referenced.
4. Treat `allowed-tools` and bundled scripts as requests that need the owner's approval, never as grants.
5. Keep origin (which folder, plugin or MCP server) with each skill and never let one silently replace another of the same name.

### Security notes

- A skill is prompt content plus possibly executable scripts from whoever wrote it. Project-level skills arrive with a `git clone` [V].
- Over MCP the rules are stricter (section 5): verify size and SHA-256 against the manifest, bind approval to the full set of file digests, require per-skill approval for code execution and `allowed-tools` [V].

---

## 4. Claude Code plugins and marketplaces

**What it is.** A plugin is a directory that bundles skills, commands, agents, hooks, MCP servers, LSP servers and more, described by an optional `.claude-plugin/plugin.json`. A marketplace is a `marketplace.json` catalog that tells Claude Code where to fetch each plugin [V].

### Status

Vendor-specific to Claude Code (and claude.ai / Cowork for a subset), documented at code.claude.com, and moving quickly: many fields carry "requires Claude Code v2.1.2xx or later" notes [V]. It is not a cross-vendor standard. Its parts are: skills are Agent Skills, MCP servers are MCP.

### Plugin facts [V]

- Manifest path: `.claude-plugin/plugin.json`. Optional. `name` is the only required key. Everything else lives at the plugin root, not inside `.claude-plugin/`.
- `name`: kebab-case, no spaces, `@`, `:` or path separators. Components are namespaced `plugin:component`. Names that pass as Anthropic's own (`claude-…`, `anthropic-…`, `official` beside `claude`) are refused by the validator.
- Metadata keys: `displayName`, `version`, `description`, `author { name, email?, url? }`, `homepage`, `repository`, `license`, `keywords`, `metadata`, `defaultEnabled`, `engines { "claude-code": "<semver range>" }`, `dependencies`, `network { hosts }`, `userConfig`, `channels`.
- Component keys and default locations:

| Component | Default location | Manifest key | Key behaviour |
| - | - | - | - |
| Skills | `skills/<name>/SKILL.md` | `skills` | adds to default |
| Commands | `commands/*.md` | `commands` | replaces default |
| Agents | `agents/*.md` | `agents` | replaces default |
| Hooks | `hooks/hooks.json` | `hooks` | merges |
| MCP servers | `.mcp.json` | `mcpServers` | merges; later name wins |
| LSP servers | `.lsp.json` | `lspServers` | merges |
| Output styles | `output-styles/` | `outputStyles` | replaces |
| Workflows | `workflows/*.js` | `workflows` | replaces |
| Themes | `themes/` | `experimental.themes` | replaces |
| Monitors | `monitors/monitors.json` | `experimental.monitors` | replaces |
| Executables | `bin/` | none | on the Bash tool's PATH while enabled |

- Paths in the manifest are relative to the plugin root, must start with `./`, must exist, and must not escape the root.
- A hooks file wraps the event map in a top-level `"hooks"` key; an inline `hooks` object is the event map itself.
- `mcpServers` also accepts `.mcpb` / `.dxt` bundle paths and `https://` bundle URLs.
- `userConfig` options: `type` (`string`, `number`, `boolean`, `directory`, `file`), `title`, `description`, optional `required`, `default`, `options`, `multiple`, `sensitive`, `min`, `max`. Sensitive values go to the credential store. Referenced as `${user_config.KEY}` or `CLAUDE_PLUGIN_OPTION_<KEY>` in hook environments. Shell-form commands reject `${user_config.*}`.
- Variables: `${CLAUDE_PLUGIN_ROOT}` (installed version's path, changes on update), `${CLAUDE_PLUGIN_DATA}` (`~/.claude/plugins/data/<id>/`, survives updates), `${CLAUDE_PROJECT_DIR}`.
- A `CLAUDE.md` at the plugin root is not loaded as context.
- claude.ai and Cowork do not install a plugin that has a top-level `bin/` directory.
- Validation: `claude plugin validate <dir>` (`--strict` turns warnings into failures).

### Marketplace facts [V]

- File: `.claude-plugin/marketplace.json` at the marketplace root (default `path` for git sources).
- Top level: `name` (letters, digits, `.`, `_`, `-`), `owner { name, email?, url? }`, `plugins[]`, optional `version`, `metadata.pluginRoot`.
- Plugin entry: `name`, `source`, plus optional `description`, `version`, `strict` (default `true`), and the plugin manifest's component fields.
- Plugin sources: a relative path string (`"./plugins/formatter"`), or an object whose own `source` names the type:
  - `github`: `repo`, `ref`, `sha`
  - `url`: `url`, `ref`, `sha` (any git repository)
  - `git-subdir`: `url`, `path`, `ref`, `sha` (sparse checkout)
  - `npm`: `package`, `version`, `registry` (unpacked without running install scripts)
  - `archive`: `url`, `sha256` (zip over HTTPS)
  - `command`: `command`, `timeout`, `mode` (a directory printed by a command run on the user's machine)
- Marketplace sources (where the catalog itself comes from): `github` (`repo`, `ref`, `path`, `sparsePaths`), `git` (`url`, `ref`, `path`), `url` (a direct link to the JSON, with `headers` / `headersHelper`), `file`, `directory`, `settings` (inline catalog). An `npm` marketplace source is "not yet implemented".
- Settings keys that govern them: `extraKnownMarketplaces`, `strictKnownMarketplaces`, `blockedMarketplaces`, `enabledPlugins`.
- Strict mode: with a `plugin.json` present and `strict` unset or `true`, entry components are appended to the manifest; with `strict: false`, an entry that also declares components is a conflict and the plugin fails to load.
- Reserved marketplace names include `inline`, `builtin`, `skills-dir`, `synced`, `claude-plugin-test`; Claude Desktop also rejects `org`, `org-provisioned`, `unknown` and names over 128 characters.

### Where Tabs is today [L]

`packages/server/src/plugins/packages/claudeplugin.ts` maps a Claude Code plugin onto Tabs' declarative package manifest. It takes skills and remote HTTP MCP servers and reports the rest as skipped: a server with `command` is refused ("plugins never run programs"). Signed plugins exist behind a pinned Ed25519 key (project memory). I did not read how hooks, commands or agents are handled beyond the first 40 lines.

### Should Tabs support it

As an **importer**, yes, and it does. Do not try to be a full Claude Code plugin runtime: hooks, monitors, `bin/`, LSP servers and `command` sources all run arbitrary programs, and the format changes monthly. Two sensible moves [I]:

- Read `marketplace.json` so the owner can add a marketplace by `owner/repo` and browse it, resolving `github`, `url`, `git-subdir` and relative sources. Pin by `sha`.
- When a Bot starts a Claude Code session, pass the plugin through to Claude Code itself (it is the real runtime) rather than re-implementing hooks in Tabs.

### Minimum correct implementation: importer

1. Accept a plugin with or without `plugin.json`; fall back to the standard layout.
2. Enforce the path rules (`./` prefix, containment, existence).
3. Import skills (default `skills/` plus `skills` key) and MCP servers (`.mcp.json` then `mcpServers`, later name wins).
4. Report everything not imported, by path and reason.
5. For marketplaces: validate `name`, validate each entry on its own, never run a `command` source, verify `sha` / `sha256` when given.

### Security notes

- A plugin is third-party code with the user's permissions once its hooks, MCP stdio servers, monitors or `bin/` run. Tabs' "plugins never run programs" rule is the right default [L][I].
- The `network.hosts` field is informational only: "The field doesn't allow or block any host" [V].
- Marketplace entries can change what a plugin contains (strict mode), so pin and re-verify on update [I].

---

## 5. MCP extensions worth knowing

Extensions are opt-in, negotiated through the `extensions` map in capabilities (client: per-request `_meta`; server: `server/discover`), identified as `{vendor-prefix}/{name}`. Stages: Experimental, Beta, Stable. They can be negotiated on `2025-11-25` too, through `capabilities.extensions` in `initialize`, though that field is not in the published legacy schema [V].

| Extension | Identifier | Stage | Repository |
| - | - | - | - |
| MCP Apps | `io.modelcontextprotocol/ui` | Stable | `modelcontextprotocol/ext-apps` |
| OAuth Client Credentials | `io.modelcontextprotocol/oauth-client-credentials` | Stable | `ext-auth` |
| Enterprise-Managed Authorization | `io.modelcontextprotocol/enterprise-managed-authorization` | Stable | `ext-auth` |
| Tasks | `io.modelcontextprotocol/tasks` | Beta, headed to Core | `ext-tasks` |
| Skills over MCP | `io.modelcontextprotocol/skills` | Beta | `ext-skills` |
| Server Cards | (SEP-2127) | Beta | `ext-server-card` |
| Events | `io.modelcontextprotocol/events` | Beta | `ext-events` |

All rows [V]. Experimental repositories also exist for interceptors, variants, tool annotations, file uploads and filesystems [V].

### Tasks [V]

- The server decides per request whether to return a task. The client opts in once through the capability; there is no per-request flag.
- A task result has `resultType: "task"` with a `taskId`, a status, `ttlMs` and `pollIntervalMs`. The task must be durably created before the response is sent.
- Statuses: `working`, `input_required`, `completed`, `failed`, `cancelled`. The last three are terminal.
- `tasks/get` polls; on `completed` it carries `result` (what the original call would have returned), on `failed` it carries `error`. On `input_required` it carries `inputRequests`, answered through `tasks/update` with `inputResponses`.
- `tasks/cancel` is cooperative.
- Optional push through `notifications/tasks` on a `subscriptions/listen` stream.
- Gone from the 2025-11-25 experimental design: blocking `tasks/result`, and `tasks/list`. The copy in Tabs' SDK 1.32.1 (`experimental/tasks`) is the old design [L].
- Client checklist: declare the extension, accept either result shape on `tools/call`, poll at `pollIntervalMs` until terminal, handle `input_required`, persist task ids so polling survives a restart.
- Fit for Tabs: as a server, "start a Bot run" or "run this in the Bot's browser" is a task. As a client, long CI-style tools stop tying up a stream [I].

### Skills over MCP [V]

- Server declares `resources` and `io.modelcontextprotocol/skills` (optional setting `directoryRead`), and implements `skills/list` and `skills/get`. Files come through `resources/read`.
- A list entry has `uri` (of the `SKILL.md`), `frontmatter` (unchanged), and `resources`: a complete manifest of `{ uri, digest: "sha256:…", size }`, or the string `"dynamic"`.
- Servers SHOULD use `skill://`, but hosts MUST NOT identify a skill by scheme alone. Identity is server identity plus URI; names are labels.
- Reading `SKILL.md` does not activate a skill; the host's loading path does, after verification and any approval.
- Hosts MUST restrict reads to the retained manifest, verify byte size and SHA-256 before use, compare frontmatter field by field, and bind persisted approval to the full set of URIs and digests. Any changed, added or removed file revokes approval.
- Hosts MUST NOT fetch files ahead of need, MUST keep MCP-origin skills out of filesystem skill discovery paths, and MUST get per-skill approval for code execution and `allowed-tools`.
- Limits: servers SHOULD stay under 512 files or 16 MiB per skill; hosts MUST support that much.
- SDK and host support "is still being implemented".

### Events and Server Cards

Events lets a client subscribe to upstream events delivered by poll, push or webhook; Server Cards let a client discover a server's metadata over HTTP before connecting. Both Beta [V]. I did not read their specifications. The client matrix lists ChatGPT, OpenCode, Hermes Agent, OpenClaw and Docker Agent with partial Events support [V]; check marks in that matrix did not survive the fetch, so I cannot say who supports Apps or Tasks from it.

---

## 6. AGENTS.md

**What it is.** A plain Markdown file at a repository root (and optionally in subfolders) that gives coding agents the build steps, tests and conventions a README would not carry. There is no schema and there are no required fields [VS].

- Stewardship: the Agentic AI Foundation under the Linux Foundation [VS].
- Precedence: the nearest file up the directory tree wins; an explicit instruction in the user's prompt overrides everything [VS].
- Listed tools include Codex, Jules, Factory, Aider, goose, opencode, Zed, Warp, VS Code, Devin, Junie, Amp, Cursor, RooCode, Gemini CLI, Kilo Code, GitHub Copilot's coding agent, Windsurf, Augment Code. The site claims use in over 60,000 open-source projects [VS].
- Tools with their own filename interoperate by configuration or a symlink [VS]. Claude Code reads `CLAUDE.md`; whether it reads `AGENTS.md` natively today is [R], not checked.

**Role for Tabs.** Reader and writer, nothing on the wire.

Checklist:

1. When a Bot works in a folder itself (not through a coding engine), load the nearest `AGENTS.md` walking up to the repository root, and treat it as untrusted project content, below the owner's instructions.
2. When a Bot starts a coding session, do nothing special: the engine reads the file itself. Do not inject it twice.
3. If Tabs writes project instructions, write `AGENTS.md` and, where an engine wants another name, a symlink or a one-line import.

Security: it is prompt content from the repository. A cloned repository's `AGENTS.md` can carry injected instructions, so it must never override the owner or widen permissions [I].

---

## 7. Run APIs: Open Responses and LangGraph Agent Protocol

### Open Responses

**What it is.** An open specification, based on the OpenAI Responses API, for calling models across providers with one schema: items in, items out, semantic streaming events. It is a Linux Foundation project ("a Series of LF Projects, LLC") with a compliance test suite [VS].

Wire facts [VS]:

- Resource `/v1/responses`, JSON request body, `Authorization` header.
- Items are the unit of context, discriminated by `type` (`message`, `function_call`, …), with status `in_progress` then `completed` or `incomplete`.
- Streaming is SSE; the `event` name equals the body's `type` (for example `response.output_text.delta`); items open with `response.output_item.added` and close with `response.output_item.done`; the stream must end with `response.completed`, `response.failed` or `response.incomplete`; a closing `[DONE]` is optional.
- Tools are externally hosted (functions, MCP servers) or internally hosted by the provider.
- `previous_response_id` continues a response without resending history.
- Custom item and event types need an implementor prefix (`acme:trace_event`).
- Backers shown: NVIDIA, Vercel, OpenRouter, Hugging Face, LM Studio, Databricks, Red Hat, AWS, Ollama, OpenAI, vLLM, Llama Stack.

**Role for Tabs.** Client only, and only as one more model-provider adapter (useful for local runtimes such as Ollama, LM Studio, vLLM). It is the layer below the agent, not a way for agents or UIs to talk to Tabs. No reason to serve it [I].

Client checklist: POST JSON, parse SSE by `type`, tolerate a missing `[DONE]`, ignore unknown prefixed events, treat `response.failed` / `response.incomplete` as terminal.

### LangGraph Agent Protocol

**What it is.** LangChain's attempt at a framework-neutral HTTP API for serving agents, built on runs, threads and a store. LangGraph Platform implements a superset [VS].

- Endpoints: `POST /runs/wait`, `POST /runs/stream`, `POST /runs`, `GET /runs/{run_id}`, `POST /runs/{run_id}/cancel`, `GET /runs/{run_id}/stream`; `POST /threads`, `GET /threads/{thread_id}`, `GET /threads/{thread_id}/history`, `POST /threads/{thread_id}/copy`; `PUT /store/items`, `POST /store/items/search`; `POST /agents/search`, `GET /agents/{agent_id}/schemas` [VS].
- The repository marks its streaming protocol as deprecated and says its `@langchain/protocol` packages receive no more releases; about 700 stars, MIT [VS].

**Role for Tabs.** None. None of Claude Code, Codex, Cursor or Grok speaks it, and for remote agents A2A is where the ecosystem went [I].

---

## 8. Payments and identity

Short version: these exist and some are live, but none is something a desktop agent host must speak today.

| Protocol | What it is | Status seen today | For Tabs |
| - | - | - | - |
| Agentic Commerce Protocol | Stripe + OpenAI open standard (Apache 2.0) for agent checkout; the merchant stays merchant of record; Shared Payment Token; checkout publishable over REST or MCP | Live in ChatGPT with Stripe as first processor [VS] | Not at all, unless Tabs becomes a shopping surface |
| AP2 (Agent Payments Protocol) | Google-published protocol using verifiable digital credentials: Checkout Mandates and Payment Mandates, open or closed | v0.2 referenced; standardization moving to FIDO Alliance working groups; integrated with UCP; production status not stated [VS] | Not at all for now |
| x402 | HTTP `402 Payment Required` used for stablecoin payments on EVM chains and Solana | x402 Foundation under the Linux Foundation; "millions of transactions" claimed [VS] | Not at all |
| Web Bot Auth | IETF working group: HTTP Message Signatures for automated traffic, so a site can verify which bot is calling | `draft-ietf-webbotauth-httpsig-protocol-01`, 2026-10-29, a WG draft and not an RFC [VS] | Watch |

Notes:

- Web Bot Auth is the one that touches Tabs' product: a Bot's own browser makes automated requests, and sites increasingly gate those. If it becomes an RFC and CDNs enforce it, signing Bot traffic becomes relevant. For traffic in the owner's shared, signed-in browser it is the owner's session, and signing as a bot would be wrong [I].
- MCP's own identity story is its OAuth profile plus the two Stable auth extensions (client credentials, enterprise-managed authorization) [V]. That covers "who is this client" for tool servers.
- Product rule that makes most of this moot: a Bot must not place orders or move money without the owner approving that specific action. MCP URL-mode elicitation is the mechanism that keeps payment steps out of the model's sight [V][I].
- Visa's and Mastercard's agent programmes and Google's UCP exist [R]; I did not check them today.

---

## What this adds up to for Tabs

In order of value:

1. **Move the MCP client to dual-era** (v2 SDK packages, stateless requests, MRTR, `resultType`). This is the only item with a deadline: modern-only servers break a legacy-only client.
2. **Add MCP OAuth** (RFC 9728 discovery, CIMD, PKCE, `resource`, `iss`). Bearer-token-only cannot connect to most hosted servers.
3. **Add elicitation**, form and URL mode, wired to the existing approval and card UI. Open URL-mode links outside the Bot-readable browser.
4. **Bring ACP back as the generic coding-engine adapter**, v1 first, with the registry, keeping the native Claude Code path.
5. **Tasks extension**, both directions.
6. **Marketplace browsing** for Claude Code plugins, still importing only skills and remote MCP.
7. Skills over MCP once SDK support lands.
8. Leave Open Responses, Agent Protocol and the payment protocols alone.

## Open questions (not verified)

- Which exact TypeScript SDK release first shipped `2026-07-28`, and whether the v2 client performs the legacy fallback automatically. Read the v2 migration guide before estimating.
- Whether Claude Code, Codex and Cursor already call MCP servers as modern clients. This decides how long Tabs' own MCP servers must stay dual-era.
- Whether `@anthropic-ai/claude-agent-sdk` 0.3.307 forwards modern MCP features (MRTR, tasks) from in-process servers.
- The npm names and current versions of the Claude and Codex ACP adapters, and whether Grok Build is in the ACP registry index.
- ACP's exact `session/request_permission` request shape in v1.39.0 (I have the outcome and option kinds from T3's older generated schema only).
- The Events and Server Cards specifications.
- The year on ACP's release dates.

## Note on the sources

Pages on modelcontextprotocol.io, agentskills.io and code.claude.com begin with a block addressed to agents ("Use this search API to find relevant content across this site…"). I treated it as page content and did not act on it.

## Sources

MCP

- https://modelcontextprotocol.io/specification/latest
- https://modelcontextprotocol.io/specification/versioning
- https://modelcontextprotocol.io/specification/2026-07-28/changelog
- https://modelcontextprotocol.io/specification/2025-11-25/changelog
- https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning.md
- https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http.md
- https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio.md
- https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr.md
- https://modelcontextprotocol.io/specification/2026-07-28/server/discover.md
- https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation.md
- https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/index.md
- https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration.md
- https://modelcontextprotocol.io/extensions/overview.md
- https://modelcontextprotocol.io/extensions/tasks/overview.md
- https://modelcontextprotocol.io/extensions/skills/overview.md
- https://modelcontextprotocol.io/extensions/client-matrix.md
- https://modelcontextprotocol.io/registry/about.md
- https://modelcontextprotocol.io/community/release-cycle.md
- https://modelcontextprotocol.io/llms.txt
- https://github.com/modelcontextprotocol/typescript-sdk/releases
- https://registry.npmjs.org/@modelcontextprotocol/sdk
- https://registry.npmjs.org/@modelcontextprotocol/client/latest

ACP

- https://agentclientprotocol.com/protocol/overview
- https://agentclientprotocol.com/protocol/initialization
- https://agentclientprotocol.com/protocol/v1/prompt-turn
- https://agentclientprotocol.com/protocol/v1/transports
- https://agentclientprotocol.com/protocol/v1/security
- https://agentclientprotocol.com/protocol/v2/migration
- https://agentclientprotocol.com/announcements/acp-v2-preview
- https://agentclientprotocol.com/rfds/mcp-over-acp
- https://agentclientprotocol.com/get-started/registry
- https://agentclientprotocol.com/llms.txt
- https://github.com/agentclientprotocol/agent-client-protocol/releases
- https://registry.npmjs.org/@agentclientprotocol/sdk/latest

Skills, plugins, AGENTS.md

- https://agentskills.io/specification
- https://agentskills.io/client-implementation/adding-skills-support
- https://agentskills.io/home
- https://code.claude.com/docs/en/plugins-reference
- https://code.claude.com/docs/en/plugins/marketplace-reference
- https://agents.md/

Run APIs, payments, identity

- https://www.openresponses.org/
- https://www.openresponses.org/specification
- https://github.com/langchain-ai/agent-protocol
- https://www.agenticcommerce.dev/
- https://ap2-protocol.org/
- https://www.x402.org/
- https://datatracker.ietf.org/wg/webbotauth/documents/

Local evidence

- `/Users/natejly/Desktop/personal-agent/wt-base/node_modules/.pnpm/@modelcontextprotocol+sdk@1.32.1_zod@3.25.76/node_modules/@modelcontextprotocol/sdk/dist/esm/types.js`
- `/Users/natejly/Desktop/personal-agent/wt-base/packages/server/package.json`
- `/Users/natejly/Desktop/personal-agent/wt-base/packages/server/src/plugins/mcp/servers.ts`
- `/Users/natejly/Desktop/personal-agent/wt-base/packages/server/src/plugins/packages/claudeplugin.ts`
- `/Users/natejly/Desktop/personal-agent/wt-base/packages/server/src/plugins/agents/index.ts`
- `/Users/natejly/Desktop/personal-agent/wt-base/packages/server/src/skills.ts`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/docs/user/providers-acp.md`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/packages/effect-acp/scripts/generate.ts`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/packages/effect-acp/src/_generated/meta.gen.ts`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/packages/effect-acp/src/_generated/schema-v1.gen.ts`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/packages/provider-acp-registry/src/server/AcpRegistrySupport.ts`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/packages/contracts/src/acpRegistry.ts`
