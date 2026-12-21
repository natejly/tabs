# A2A (Agent2Agent protocol) — research brief

Researched 2026-12-19. Every fact is tagged **[V]** (verified: read in a primary source today) or **[R]** (recalled, not verified today). Source numbers like (S1) refer to the list at the end.

## What it is

A2A is an open protocol that lets one agent (the client) discover another, opaque agent (the server) through a JSON "Agent Card" and delegate work to it as a stateful, possibly long-running **Task**, with messages, typed parts, artifacts, streaming and webhooks. It is the agent-to-agent ("horizontal") counterpart to MCP's agent-to-tool ("vertical") layer; both are now hosted by the Linux Foundation's Agentic AI Foundation. [V] (S1, S9, S12)

## Bottom line for Tabs

- **A2A is optional for the product the owner described.** None of the coding agents Tabs steers (Claude Code, Codex, Cursor, Grok) are driven over A2A, and T3 Code's source has **zero** A2A code: a word-boundary grep for `a2a`, `agent2agent`, `AgentCard`, `ag-ui`, `a2ui` over `refs/t3code` (excluding vendored `.repos` and `node_modules`) returns nothing. [V] (local) What T3 Code does implement is MCP, MCP Apps (`MCP_APP_PROTOCOL_VERSION = "2026-01-26"`, `ui://`) and the *Agent Client Protocol* (Zed's ACP, "v2 preview with v1 fallback"). [V] (local: `refs/t3code/packages/shared/src/mcpApp.ts`, `refs/t3code/docs/user/providers-acp.md`)
- **Name collision to avoid:** "ACP" in T3 Code = Agent *Client* Protocol (editor to coding agent, agentclientprotocol.com). The "ACP" that merged into A2A is IBM/BeeAI's Agent *Communication* Protocol. They are unrelated. [V] (local + S13)
- **If Tabs speaks A2A, client first.** A Bot tool "ask a remote A2A agent" is small (fetch card, `SendMessage`/`SendStreamingMessage`, poll or stream, handle `INPUT_REQUIRED`). Being an A2A *server* (exposing Bots to other agents) is a bigger commitment: authentication on every request, task store, authorization scoping, and HTTPS. Do it only when there is a named caller.
- **Fit with Tabs' model** (my mapping, not from a source): Task = one Bot run; `contextId` = the Bot's chat; `TASK_STATE_INPUT_REQUIRED` = an ask/approval card; `TASK_STATE_AUTH_REQUIRED` = a sign-in hand-off; Artifact = a delivered file/card.
- **Stack fit:** `@a2a-js/sdk` 1.3.0 needs Node >= 20 (Tabs is on Node 22), has one runtime dependency (`jose`, which Tabs' server already has), and ships server adapters for **Express and gRPC only**. Tabs' server is **Hono** (`hono` 4.13.13, `@hono/node-server`), so a server would need a thin Hono adapter around the SDK's `DefaultRequestHandler`, or a hand-rolled JSON-RPC endpoint. The client side has no such issue. [V] (S6, S7, local `wt-base/packages/server/package.json`)
- **Overlap with MCP tasks:** the MCP SDK Tabs has installed (`@modelcontextprotocol/sdk` 1.32.1, `LATEST_PROTOCOL_VERSION = '2025-11-25'`) already carries a task concept (`RELATED_TASK_META_KEY = 'io.modelcontextprotocol/related-task'`). For "long-running thing behind a tool call", MCP may already be enough. [V] (local `wt-base/node_modules/.pnpm/@modelcontextprotocol+sdk@1.32.1_zod@3.25.76`)

## Versions and dates

| Fact | Tag | Source |
|---|---|---|
| Current spec: **1.0** (`Major.Minor`); latest tag **v1.0.1**, changelog date 2026-05-26 (release banner 28 May), bug fixes only (REST prefers `application/a2a+json`, error changes, TaskStatus values) | V | S3 |
| **v1.0.0** released 2026-03-12: first stable spec, many breaking changes (below) | V | S3 |
| v0.3.0 on 2025-07-30 (well-known path changed `agent.json` to `agent-card.json`, signatures, mTLS, extended card method); v0.2.6 2025-07-17; v0.2.5 2025-06-30; v0.2.2 2025-06-09 (gRPC + REST definitions, extensions) | V | S3 |
| Spec site lists released versions 1.0.0, 0.3.0, 0.2.6, 0.1.0 | V | S1 |
| A2A announced by Google in April 2025 with 50+ partners | V (count and month via LF release); exact day 2025-04-09 R | S10 |
| Donated to the Linux Foundation, June 2025 | V (month, via search result of LF press release); exact day 2025-06-23 R | S11 |
| IBM/BeeAI Agent Communication Protocol folded into A2A ("ACP is now part of A2A under the Linux Foundation!"), migration guide published | V (notice); date ~Aug 2025 R | S13 |
| LF press release 2026-04-09: 150+ organizations, 22k GitHub stars, five production SDKs, v1.0 described as first stable spec | V | S10 |
| **2026-08-27: A2A accepted as a Growth Stage project of the Agentic AI Foundation (AAIF)**, the LF foundation that also hosts MCP, goose and AGENTS.md | V | S9 |
| Repo today: 27.0k stars, Apache-2.0, "170+" partners on the home page | V | S4, S12 |
| No v1.1 or later spec release or announced plan found | V (absence on releases page and AAIF post) | S3, S9 |

### What changed in 2026 (0.3 to 1.0) [V] (S3, S5, S1 Appendix A)

- JSON-RPC method names: `message/send` to `SendMessage`, `message/stream` to `SendStreamingMessage`, `tasks/get` to `GetTask`, `tasks/cancel` to `CancelTask`, `tasks/resubscribe` to `SubscribeToTask`, `agent/getAuthenticatedExtendedCard` to `GetExtendedAgentCard`, `tasks/pushNotificationConfig/{set,get,list,delete}` to `Create/Get/List/DeleteTaskPushNotificationConfig(s)`. `ListTasks` is new.
- `kind` discriminator removed everywhere; the present JSON member identifies the type. `{"kind":"text","text":"x"}` becomes `{"text":"x"}`.
- TextPart/FilePart/DataPart collapsed into one `Part` with exactly one of `text | raw | url | data`, plus `filename`, `mediaType` (was `mimeType`), `metadata`.
- Enums are ProtoJSON strings: `completed` to `TASK_STATE_COMPLETED`, `input-required` to `TASK_STATE_INPUT_REQUIRED`, roles `ROLE_USER` / `ROLE_AGENT`. Spelling is `CANCELED`.
- `final` removed from `TaskStatusUpdateEvent`; stream close signals the end.
- Agent Card: `url`, `protocolVersion`, `preferredTransport`, `additionalInterfaces`, `supportsAuthenticatedExtendedCard` removed; replaced by `supportedInterfaces[]` (`url`, `protocolBinding`, `protocolVersion`, optional `tenant`) and `capabilities.extendedAgentCard`.
- REST paths lost the `/v1` prefix. REST errors moved from RFC 9457 `problem+json` to `google.rpc.Status` JSON.
- New: `A2A-Version` / `A2A-Extensions` service parameters, multi-tenancy (`tenant`), cursor pagination, `returnImmediately`, OAuth device-code flow and `pkceRequired` (implicit and password flows deprecated), proto package renamed to `lf.a2a.v1`.
- Governance: moved under AAIF (above).

## Wire-level facts

Normative data model: `specification/a2a.proto`, package `lf.a2a.v1`, service `A2AService`. [V] (S2) (That the proto is the single normative source: R.)

### Discovery and Agent Card [V] (S1 §8, S2, S8)

- `GET https://{host}/.well-known/agent-card.json` (RFC 8615; IANA well-known suffix `agent-card.json`). Other routes: curated registries (no standard registry API exists yet) and direct configuration.
- Required card fields: `name`, `description`, `supportedInterfaces[]`, `version`, `capabilities`, `defaultInputModes[]`, `defaultOutputModes[]`, `skills[]`. Optional: `provider`, `iconUrl`, `documentationUrl`, `securitySchemes` (map), `securityRequirements[]`, `signatures[]`.
- `AgentInterface`: `url`, `protocolBinding`, `protocolVersion` required; `tenant` optional. Core `protocolBinding` values: `JSONRPC`, `GRPC`, `HTTP+JSON` (open string; custom bindings allowed).
- `AgentCapabilities`: `streaming`, `pushNotifications`, `extendedAgentCard` (optional bools), `extensions[]` (`uri`, `description`, `required`, `params`).
- `AgentSkill`: `id`, `name`, `description`, `tags[]` required; `examples`, `inputModes`, `outputModes`, `securityRequirements` optional.
- Client picks the **first supported** entry in `supportedInterfaces` and must send that entry's `tenant` (omit if none).
- Signing: JWS (RFC 7515) over the RFC 8785 (JCS) canonical card with `signatures` excluded; protected header MUST have `alg` and `kid`, `typ` SHOULD be `"JOSE"`, `jku` MAY be present. Clients SHOULD verify at least one signature when present.
- Caching: servers SHOULD send `Cache-Control` max-age and `ETag`; clients SHOULD use conditional requests.
- `GetExtendedAgentCard` returns a fuller card to authenticated callers; `UnsupportedOperationError` if the capability is false/absent, `ExtendedAgentCardNotConfiguredError` if declared but not set up.

### Operations (identical names in JSON-RPC and gRPC) [V] (S1 §3, §5.3, S2)

| Operation | REST (HTTP+JSON) | Notes |
|---|---|---|
| `SendMessage` | `POST /message:send` | returns `{task}` or `{message}` |
| `SendStreamingMessage` | `POST /message:stream` | SSE |
| `GetTask` | `GET /tasks/{id}` | `historyLength` optional |
| `ListTasks` | `GET /tasks` | filters `contextId`, `status`, `statusTimestampAfter`; `pageSize` default 50, range 1-100; `pageToken`; `includeArtifacts` default false; response `tasks`, `nextPageToken` (always present, `""` on last page), `pageSize`, `totalSize` |
| `CancelTask` | `POST /tasks/{id}:cancel` | returns updated Task; `TaskNotCancelableError` possible |
| `SubscribeToTask` | `/tasks/{id}:subscribe` — **spec text says POST, the proto's HTTP annotation says GET** | first event MUST be the current `Task`; terminal task gives `UnsupportedOperationError` |
| `CreateTaskPushNotificationConfig` | `POST /tasks/{id}/pushNotificationConfigs` | |
| `GetTaskPushNotificationConfig` | `GET /tasks/{id}/pushNotificationConfigs/{configId}` | |
| `ListTaskPushNotificationConfigs` | `GET /tasks/{id}/pushNotificationConfigs` | |
| `DeleteTaskPushNotificationConfig` | `DELETE /tasks/{id}/pushNotificationConfigs/{configId}` | idempotent |
| `GetExtendedAgentCard` | `GET /extendedAgentCard` | |

Every REST path also exists with a `/{tenant}` prefix. [V] (S2)

Open discrepancy, confirmed today in both sources: the subscribe verb (POST in spec §11.3, `get:` in `a2a.proto`). A tolerant server accepts both; a client should follow the SDK it uses. (a2a-js added "GET support for the resubscribe route" in v0.3.14.) [V] (S1, S2, S6)

### Data model [V] (S2, S1 §4)

- **Task**: `id` (server-generated, required), `status` (required), `contextId`, `artifacts[]`, `history[]`, `metadata`.
- **TaskStatus**: `state` (required), `message`, `timestamp`.
- **TaskState**: `TASK_STATE_SUBMITTED`, `TASK_STATE_WORKING` (active); `TASK_STATE_INPUT_REQUIRED`, `TASK_STATE_AUTH_REQUIRED` (interrupted); `TASK_STATE_COMPLETED`, `TASK_STATE_FAILED`, `TASK_STATE_CANCELED`, `TASK_STATE_REJECTED` (terminal); plus `TASK_STATE_UNSPECIFIED`.
- **Message**: `messageId`, `role` (`ROLE_USER` | `ROLE_AGENT`), `parts[]` required; `contextId`, `taskId`, `metadata`, `extensions[]`, `referenceTaskIds[]` optional.
- **Part**: exactly one of `text` (string), `raw` (base64 bytes), `url` (string), `data` (any JSON value); optional `filename`, `mediaType`, `metadata`.
- **Artifact**: `artifactId`, `parts[]` (at least one) required; `name`, `description`, `metadata`, `extensions[]`.
- **StreamResponse**: exactly one of `task`, `message`, `statusUpdate`, `artifactUpdate`.
- **TaskStatusUpdateEvent**: `taskId`, `contextId`, `status` required; `metadata`.
- **TaskArtifactUpdateEvent**: `taskId`, `contextId`, `artifact` required; `append`, `lastChunk`, `metadata`. (The "What's new" page mentions an added `index` field; it is not in the proto read today. Treat as absent.)
- **SendMessageRequest**: `message` required; `tenant`, `configuration` (`acceptedOutputModes[]`, `taskPushNotificationConfig`, `historyLength`, `returnImmediately`), `metadata`.

### Semantics an implementer must get right [V] (S1 §3)

- `SendMessage` blocks by default until the task is terminal **or interrupted**; `returnImmediately: true` returns right after task creation.
- Task IDs are always server-generated; a client-supplied ID for a new task is not supported. Unknown `taskId` gives `TaskNotFoundError`.
- `contextId`: server MAY generate and MUST return it; mismatched `contextId`/`taskId` MUST be rejected.
- A message to a terminal task returns `UnsupportedOperationError`. Follow-ups start a new task in the same `contextId`, optionally with `referenceTaskIds`.
- Continue an `INPUT_REQUIRED` task by sending a new message with the same `taskId` and `contextId`.
- `historyLength`: unset = no limit, `0` = no history, N = at most N most recent.
- Streams: a message-only stream is exactly one `Message` then close; a task stream starts with the `Task`, then status/artifact events in generation order, and MUST close at a terminal state (bindings also close on interrupted states).
- Capability checks: streaming ops without `capabilities.streaming` give `UnsupportedOperationError`; push ops without `pushNotifications` give `PushNotificationNotSupportedError`; a missing required extension gives `ExtensionSupportRequiredError`.
- `ListTasks` must return only tasks visible to the caller, sorted by status timestamp descending; with `includeArtifacts` false the `artifacts` field is omitted entirely.

### Service parameters and versioning [V] (S1 §3.2.6, §3.6, §14)

- `A2A-Version: 1.0` on every request (HTTP header; gRPC metadata `a2a-version`). `Major.Minor` only; patch never negotiated.
- **A missing or empty `A2A-Version` MUST be interpreted as 0.3.** A 1.0 client that forgets the header is treated as legacy.
- Unsupported version gives `VersionNotSupportedError`.
- `A2A-Extensions: <uri>, <uri>` activates extensions; the server echoes the activated ones.
- An agent may expose several interfaces at different versions in `supportedInterfaces`.

### Bindings [V] (S1 §9-11, §14)

- **JSON-RPC 2.0**: HTTP POST to the interface `url` (path not mandated), `Content-Type: application/json`. Request `{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{"message":{...}}}`; response `result` is `{"task":{...}}` or `{"message":{...}}`. Streaming is `text/event-stream`; each `data:` line is a full JSON-RPC response whose `result` is a `StreamResponse`.
- **HTTP+JSON/REST**: SHOULD use `application/a2a+json` (IANA-registered media type); SSE `data:` lines carry bare `StreamResponse` JSON; query parameters are camelCase.
- **gRPC**: HTTP/2 with TLS, service `A2AService`.
- JSON rules: camelCase field names, enum string names, timestamps ISO 8601 UTC with `Z` (millisecond precision recommended), unset optional fields omitted, unknown fields ignored.

### Errors [V] (S1 §5.4, §9, §11)

| Error | JSON-RPC | gRPC | HTTP |
|---|---|---|---|
| `TaskNotFoundError` | -32001 | NOT_FOUND | 404 |
| `TaskNotCancelableError` | -32002 | FAILED_PRECONDITION | 400 |
| `PushNotificationNotSupportedError` | -32003 | FAILED_PRECONDITION | 400 |
| `UnsupportedOperationError` | -32004 | FAILED_PRECONDITION | 400 |
| `ContentTypeNotSupportedError` | -32005 | INVALID_ARGUMENT | 400 |
| `InvalidAgentResponseError` | -32006 | INTERNAL | 500 |
| `ExtendedAgentCardNotConfiguredError` | -32007 | FAILED_PRECONDITION | 400 |
| `ExtensionSupportRequiredError` | -32008 | FAILED_PRECONDITION | 400 |
| `VersionNotSupportedError` | -32009 | FAILED_PRECONDITION | 400 |

Standard JSON-RPC codes -32700, -32600, -32601, -32602, -32603 also apply. JSON-RPC `error.data` is an array; A2A errors carry `{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"TASK_NOT_FOUND","domain":"a2a-protocol.org"}`. REST errors use the `google.rpc.Status` JSON form (`error.code`, `status`, `message`, `details[]`) with the same ErrorInfo detail.

### Push notifications [V] (S1 §13, S2, S14)

- Config (`TaskPushNotificationConfig`): `url` (required), `token`, `authentication` (`scheme` required, `credentials`), `id`, `taskId`, `tenant`. Supplied inline in `SendMessage` configuration or created later.
- The server POSTs a `StreamResponse` (one of `task`, `message`, `statusUpdate`, `artifactUpdate`) to the webhook, at least once, authenticating with the configured scheme. The exact header that carries `token` is not stated in the pages read today (`X-A2A-Notification-Token`: R, from 0.x docs).
- The client verifies the sender, checks the task ID, returns 2xx, deduplicates, then usually calls `GetTask`.

### Authentication [V] (S1 §7, S2, S5)

- Credentials are obtained out of band and sent in ordinary HTTP headers on every request; the protocol carries no identity in the payload. Servers MUST authenticate every request.
- Declared via `securitySchemes` (OpenAPI-style): API key, HTTP auth (Bearer/Basic), OAuth2 (authorization code with `pkceRequired`, client credentials, device code; implicit and password deprecated), OpenID Connect, mutual TLS.
- Production MUST use HTTPS/TLS (1.3+ recommended).
- In-task authorization: the task moves to `TASK_STATE_AUTH_REQUIRED`; that transition alone MUST NOT be treated as authorization.

### Extensions [V] (S15)

- Declared in `capabilities.extensions[]`, identified by a versioned URI, off by default, activated per request with `A2A-Extensions`.
- Kinds: data-only (card data), profile (constraints via `metadata`), method (extra RPC methods), state-machine.
- Extension data lives in `metadata` maps under URI-namespaced keys. Extensions cannot change core structures or add enum values.
- Official extensions use the `https://a2a-protocol.org/extensions/` prefix and `ext-` repos in the `a2aproject` org. Samples named today: Secure Passport, Timestamp, Traceability, Agent Gateway Protocol. A2UI and AP2 as A2A extensions: R (the extensions list page returned 404 today).

## Governance [V] (S4, S9, S12, S16)

- Apache-2.0, repo `a2aproject/A2A`, site a2a-protocol.org, copyright The Linux Foundation, part of AAIF since 2026-08-27.
- Technical Steering Committee, 9 seats: Google (Todd Segal), Microsoft (Darrel Miller), Cisco (Luca Muscariello), AWS (Abhimanyu Siwach), Salesforce (Stephen Petschulat), ServiceNow (Sugandh Rakha), SAP (Sivakumar N.), IBM (Stefano Maestri), Bloomberg (Vinay Ramesh). Consensus first, majority vote with 50% quorum.

## SDKs [V] unless noted

| Language | Package | Latest seen | Source |
|---|---|---|---|
| JavaScript/TypeScript | `@a2a-js/sdk` | **1.3.0** (2026-09-29); implements spec 1.0 on JSON-RPC, REST and gRPC; Node >= 20; Apache-2.0; dep `jose`; optional peers `express` ^4.21.2 or ^5.1.0, `@grpc/grpc-js`, `@bufbuild/protobuf`, `kysely` + drivers | S6, S7 |
| Python | `a2a-sdk` (`pip install a2a-sdk`) | **1.4.1** (2026-12-08); Python >= 3.10; extras include `http-server`, `fastapi`, `grpc`, `signing`, `sql`, `telemetry` | S17, S18 |
| Go | `github.com/a2aproject/a2a-go` | version not checked | S4 |
| Java | `a2aproject/a2a-java` (Maven) | version not checked | S4 |
| .NET | NuGet `A2A` | version not checked | S4 |
| Rust | crate `a2a-lf` | version not checked | S4 |

a2a-js specifics [V] (S6, S7):
- 1.0.0 GA on 2026-07-22; first 1.0 alpha 2026-05-11 dropped Node 18 and removed `A2AExpressApp` and the old JSON-RPC client.
- Subpaths: `.`, `./client`, `./server`, `./errors`, `./server/express` (`jsonRpcHandler`, `restHandler`), `./server/grpc` (`grpcService`), `./client/grpc`, `./server/database` (`DatabaseTaskStore`, `DatabasePushNotificationStore`), `./plugins`, and `./compat/v0_3/...`.
- Server: implement `AgentExecutor` (publish to `ExecutionEventBus`), wrap in `DefaultRequestHandler`. Client: `ClientFactory.createFromUrl(baseUrl)` or `createFromAgentCard(card)`, then `sendMessage`, `sendMessageStream` (async generator), `getTask`, `cancelTask`.
- 0.3 interop is opt-in: `legacyCompat: { enabled: true }`.
- Auth: client `CallInterceptor` / `createAuthenticatingFetchWithRetry`; server middleware plus `UserBuilder`.

## Adoption [V] (S9, S10, S12)

- 150+ organizations (April 2026), "170+" on the site today; named: AWS, Cisco, Google, IBM, Microsoft, Salesforce, SAP, ServiceNow, Atlassian.
- Platform support: Azure AI Foundry and Copilot Studio, Amazon Bedrock AgentCore Runtime, Google Cloud. Frameworks: LangGraph, CrewAI, Pydantic AI, AG2, BeeAI.
- Adoption is enterprise and cloud-platform heavy. No evidence found today of coding-agent CLIs or desktop coding apps speaking it; T3 Code does not. [V] (local)

## Relation to other protocols

- **MCP**: complementary; A2A between agents, MCP inside each agent for tools and data. An A2A server may expose simple stateless skills as MCP-style tools. Same foundation since August 2026. [V] (S1 Appendix B, S19, S9)
- **IBM/BeeAI ACP (Agent Communication Protocol)**: REST-based; wound down and merged into A2A; migration guide exists. [V] (S13)
- **Agent Client Protocol (Zed)**: different protocol, editor-to-coding-agent over stdio; what T3 Code uses for coding agents. [V] (local) Not related to A2A.
- **AG-UI, A2UI**: agent-to-user-interface protocols; not mentioned on the A2A pages read today. A2UI riding on A2A as an extension: R. Covered in the sibling briefs.

## Minimum correct implementation

### Client (Tabs' Bot calls a remote agent)

1. Fetch `/.well-known/agent-card.json` (or accept a pasted card URL); honor `ETag`/`Cache-Control`.
2. Pick the first `supportedInterfaces` entry whose `protocolBinding` you speak (`JSONRPC` is enough) and whose `protocolVersion` is `1.0`; carry its `tenant`.
3. Send `A2A-Version: 1.0` on every request. Without it the server must assume 0.3.
4. Read `securitySchemes` / `securityRequirements`; attach credentials as HTTP headers; HTTPS only for anything non-local.
5. `SendMessage` with `message: {messageId, role: "ROLE_USER", parts: [{text}]}`. Handle both `result.task` and `result.message`.
6. If a Task comes back non-terminal: poll `GetTask`, or use `SendStreamingMessage` / `SubscribeToTask` when `capabilities.streaming` is true (first event is the Task; then `statusUpdate` / `artifactUpdate`; assemble artifact chunks with `append` / `lastChunk`).
7. Handle `TASK_STATE_INPUT_REQUIRED` (reply with the same `taskId` + `contextId`) and `TASK_STATE_AUTH_REQUIRED` (surface to the owner); treat the four terminal states as final; never send to a terminal task.
8. Map the nine A2A error codes; ignore unknown fields; check `capabilities.extensions` for `required: true` and refuse if unsupported.
9. Optional: `CancelTask`, card signature verification, push notifications, 0.3 fallback.

### Server (other agents call a Tabs Bot)

1. Serve an Agent Card at `/.well-known/agent-card.json` with all required fields and truthful `capabilities` (set `streaming`, `pushNotifications`, `extendedAgentCard` to false unless implemented).
2. Implement at least one binding. Smallest: JSON-RPC with `SendMessage`, `GetTask`, `CancelTask`; return `UnsupportedOperationError` (-32004) for streaming methods and `PushNotificationNotSupportedError` (-32003) for push methods you do not offer; `-32601` for unknown methods. (`ListTasks` is a core operation in 1.0; whether a minimal server may omit it is not something I confirmed today, so implement it or verify against the TCK.)
3. Authenticate every request and scope every task read/list/cancel to the caller before any lookup that could leak existence.
4. Generate task IDs server-side; persist tasks; enforce the state machine and the terminal-task rule; return `contextId`.
5. Validate `A2A-Version` (missing = 0.3; unsupported = -32009) and `A2A-Extensions`.
6. Emit 1.0 JSON only: camelCase, enum string names, UTC `Z` timestamps, no `kind`, omit unset optionals.
7. If streaming: SSE, first event the Task, ordered events, close on terminal/interrupted.
8. If push: validate webhook URLs against SSRF, authenticate to the webhook, timeouts and backoff.

## Security notes

- From the spec [V] (S1 §13, S14, S15): authorize every operation and scope list results; reject private, loopback and link-local webhook URLs or use an allowlist; unique secret token per push config; verify webhook senders and deduplicate; no secrets in agent cards (use the authenticated extended card); TLS with HSTS; input size limits; rate limiting; treat extension data as untrusted input.
- Tabs-specific (my assessment):
  - A remote agent's replies, artifacts, card `description` and skill text are untrusted content and a prompt-injection path into a Bot that has a browser, a VM and coding sessions. Gate them like web content, not like owner speech.
  - An Agent Card is self-asserted. Unsigned cards prove nothing about who runs the agent; show the origin, and only trust signatures chained to a key the owner accepted.
  - As a client, fetching card URLs and artifact `url` parts from a desktop app is an SSRF vector into the owner's LAN and the local server on its port. Apply the same private-range checks the spec asks of servers.
  - As a server, an inbound A2A task is a stranger steering a Bot. It needs its own caller identity, a reduced tool set, and approvals routed to the owner; the spec's HTTPS requirement means a tunnel or reverse proxy, not the bare loopback server.
  - `TASK_STATE_AUTH_REQUIRED` hand-offs must never pass the owner's credentials through the remote agent.

## Sources

- S1. A2A Protocol Specification (latest, 1.0): https://a2a-protocol.org/latest/specification/
- S2. Normative proto: https://raw.githubusercontent.com/a2aproject/A2A/main/specification/a2a.proto
- S3. Spec releases and changelog: https://github.com/a2aproject/A2A/releases
- S4. Spec repository README: https://github.com/a2aproject/A2A
- S5. What's new in v1.0: https://a2a-protocol.org/latest/whats-new-v1/
- S6. a2a-js releases and README: https://github.com/a2aproject/a2a-js/releases , https://github.com/a2aproject/a2a-js
- S7. npm registry metadata for `@a2a-js/sdk`: https://registry.npmjs.org/@a2a-js/sdk/latest
- S8. Agent discovery topic: https://a2a-protocol.org/latest/topics/agent-discovery/
- S9. "A new chapter for A2A: joining the Agentic AI Foundation" (2026-08-27): https://a2a-protocol.org/latest/blog/2026/08/27/a-new-chapter-for-a2a-joining-the-agentic-ai-foundation/
- S10. Linux Foundation press release (2026-04-09): https://www.linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year
- S11. Linux Foundation launch press release (June 2025; seen in search results, not opened): https://linuxfoundation.org/press/linux-foundation-launches-the-agent2agent-protocol-project-to-enable-secure-intelligent-communication-between-ai-agents
- S12. A2A home page: https://a2a-protocol.org/latest/
- S13. ACP (Agent Communication Protocol) README notice: https://raw.githubusercontent.com/i-am-bee/acp/main/README.md ; migration guide: https://github.com/i-am-bee/beeai-platform/blob/main/docs/community-and-support/acp-a2a-migration-guide.mdx (linked, not opened)
- S14. Streaming and async topic: https://a2a-protocol.org/latest/topics/streaming-and-async/
- S15. Extensions topic: https://a2a-protocol.org/latest/topics/extensions/
- S16. Governance: https://raw.githubusercontent.com/a2aproject/A2A/main/GOVERNANCE.md
- S17. a2a-python releases: https://github.com/a2aproject/a2a-python/releases
- S18. PyPI metadata for `a2a-sdk`: https://pypi.org/pypi/a2a-sdk/json
- S19. A2A and MCP topic: https://a2a-protocol.org/latest/topics/a2a-and-mcp/
- S20. SDK index: https://a2a-protocol.org/latest/sdk/
- Local evidence: `/Users/natejly/Desktop/personal-agent/refs/t3code` (commit 338f08bc, grep results; `packages/shared/src/mcpApp.ts`; `docs/user/providers-acp.md`), `/Users/natejly/Desktop/personal-agent/wt-base/packages/server/package.json`, `/Users/natejly/Desktop/personal-agent/wt-base/node_modules/.pnpm/@modelcontextprotocol+sdk@1.32.1_zod@3.25.76/node_modules/@modelcontextprotocol/sdk/dist/esm/types.js`

## Not reached today

- `https://a2a-protocol.org/latest/extensions-list/` and the A2A CLI blog post (2026-10-01) returned 404; `npmjs.com` package page returned 403 (registry JSON used instead).
- All pages were read through a fetch tool that summarizes; identifiers were cross-checked between the spec and the proto, and the one conflict found (subscribe verb) is flagged above. Check exact JSON against the SDK's types or the TCK before shipping.
- Go, Java, .NET and Rust SDK versions were not checked.
