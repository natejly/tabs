# AG-UI (Agent-User Interaction Protocol) — implementer brief

Researched 2026-12-19. Sources are listed at the end with URLs.

**Marking.** `[V]` = verified: read in a primary source today (docs.ag-ui.com spec 1.0, the official GitHub repo, npm / PyPI registries). `[V+L]` = verified and also cross-checked against a second independent implementation on disk (Effect's `AgUiSchema.ts`, vendored in the T3 Code reference tree). `[L]` = local evidence only. `[R]` = recalled, not verified today.

Caveat on `[V]`: web pages were read through a fetch tool that summarises each page. Exact identifiers marked `[V+L]` were confirmed character-for-character in local source; identifiers marked only `[V]` should be re-checked against `schema.json` before being hard-coded.

---

## 1. What it is

AG-UI is an open, event-based protocol between an agent backend and a user-facing application: the application POSTs one `RunAgentInput` (thread, messages, frontend tools, shared state) and the agent answers with an ordered stream of typed events (run lifecycle, text, tool calls, reasoning, state, activity, subagents) until a terminal event. It was started by CopilotKit (repo public 2025-04-09), is MIT licensed, and reached a frozen, normative **specification 1.0** in September 2026 with first-party TypeScript, Python and .NET SDKs generated from one JSON Schema. `[V]`

Position among the other protocols (AG-UI's own framing): MCP = agent to tools/context, A2A = agent to agent, AG-UI = agent to user. AG-UI is not a generative-UI spec; it is the runtime channel that carries A2UI, MCP Apps and Open-JSON-UI payloads. `[V]`

---

## 2. Versions and dates

| Fact | Value | Mark |
|---|---|---|
| Repositories public / initial release | 2025-04-09 | V |
| First `@ag-ui/core` on npm | 0.0.27, 2025-04-30 | V |
| Last stable 0.x `@ag-ui/core` | 0.0.59, 2026-08-27 | V |
| **Spec 1.0 / SDK 1.0.0** | `@ag-ui/core` 1.0.0 published 2026-09-17 18:27 UTC; `ag-ui-protocol` (PyPI) 1.0.0 uploaded 2026-09-17 18:31 UTC | V |
| Current TypeScript SDK | `@ag-ui/core`, `@ag-ui/client`, `@ag-ui/encoder`, `@ag-ui/proto` all **1.0.5**, 2026-11-17 | V |
| Current Python SDK | `ag-ui-protocol` **1.0.0** (requires Python >=3.9, pydantic >=2.11.2) | V |
| Protocol version string on the wire | `"1.0"` | V+L |
| Draft spec | **1.1**, additive only (see section 9) | V |
| Compatibility shim expiry (all 32 registry entries) | **2027-09-17** | V |
| Latest repo release tag seen | `release/2026-12-18` (`@ag-ui/claude-agent-sdk` 0.0.11) | V |
| Repo | github.com/ag-ui-protocol/ag-ui, MIT, about 23.1k stars | V |

Version scheme: `"MAJOR.MINOR"`, compared numerically per component (`1.10` > `1.9`). Growth is by addition only (new event types, new optional fields, new open-union members). `[V]`

---

## 3. Wire-level facts

### 3.1 Roles and conformance `[V]`

- **Producer**: whatever emits the event stream (agent, bridge, proxy). **Consumer**: whatever reads it (client SDK, UI, recorder). A party doing both is bound by both rule sets per direction.
- Conformance = every applicable MUST / MUST NOT (BCP 14). Judged per stream.
- Principle: tolerant reader, strict writer. The JSON Schema is authoritative for shapes; the spec pages are authoritative for behaviour.
- Schema: `https://ag-ui.com/spec/1.0/schema.json` (canonical `$id`; also served at `https://docs.ag-ui.com/spec/1.0/schema.json`), JSON Schema draft 2020-12, anchors per definition (for example `#RunAgentInput`). The strict schema is for authoring and tests, not for the receive path.

### 3.2 Starting a run: `RunAgentInput` `[V+L]`

One POST body, one UTF-8 JSON object:

| Field | Type | Required | Notes |
|---|---|---|---|
| `threadId` | string | yes | Conversation id, minted by the application, stable across runs |
| `runId` | string | yes | Must not be reused on the same thread |
| `protocolVersion` | string | no in schema | A 1.0 consumer MUST send it (`"1.0"`) unless the peer is known to predate the field |
| `parentRunId` | string | no | Run that spawned this one / branch lineage |
| `messages` | Message[] | yes | Complete history, in order; producer MUST treat it as complete |
| `tools` | Tool[] | no | Frontend tools the application executes. Absent = empty |
| `context` | Context[] | no | `{description, value}` string pairs for the model |
| `state` | any non-null JSON | no | Starting shared state; absent = `{}` |
| `forwardedProps` | any non-null JSON | no | Opaque passthrough; intermediaries MUST NOT alter it |
| `resume` | ResumeEntry[] | no | Answers to interrupts of the previous run |

- `Tool`: `name` (req), `description` (req), `parameters` (JSON Schema, optional), `metadata` (optional). `[V+L]`
- `Context`: `description` (req), `value` (req), both strings. `[V]`
- `ResumeEntry`: `interruptId` (req), `status` `"resolved" | "cancelled"` (req), `payload` (optional), `metadata` (optional). `[V+L]`
- Optional fields with no value are **omitted, never `null`**. `[V]`
- Malformed input is rejected **before** `RUN_STARTED` (HTTP error status, no stream). Unrecognised members are stripped with a warning and the run proceeds. `[V]`
- The consumer MUST strip `activity` messages from `messages` before sending. `[V]`

### 3.3 Messages `[V+L]`

Union discriminated by `role`: `developer`, `system`, `assistant`, `user`, `tool`, `activity`, `reasoning`. Every message has `id` (req) and optional `subagentRunId`.

- `user`: `content` string or `ContentPart[]`; optional `name`, `encryptedValue`, `metadata`.
- `assistant`: `content` string (optional), `toolCalls` (optional); optional `name`, `encryptedValue`, `metadata`.
- `system` / `developer`: `content` string (req).
- `tool`: `content` string or `ContentPart[]` (req), `toolCallId` (req), `error` string (optional).
- `reasoning`: `content` string (req), optional `encryptedValue`.
- `activity`: `activityType` string (req), `content` object (req).
- `ToolCall`: `id`, `type: "function"`, `function: {name, arguments}` (arguments is a string), optional `encryptedValue`, `metadata`.
- `ContentPart` by `type`: `text` (`text`), `image`, `audio`, `video`, `document` (each with `source`). Every part has optional `id`, `metadata`.
- `PartSource` by `type`: `data` (`value` base64, `mimeType` req), `url` (`value`, `mimeType` optional), `file` (`value` opaque provider handle, optional `provider`, `mimeType`). `file` is new in 1.0 and MUST NOT be fetched or parsed.

### 3.4 Event envelope `[V]`

Every event: `type` (req, one of 31 values), optional `timestamp` (integer, ms since epoch by convention, informational only, never used for ordering), optional `rawEvent` (provider-native event, never used to derive behaviour), optional `metadata`, optional `subagentRunId` on attributable events. **Arrival order is the protocol's order.** All identifiers are opaque.

### 3.5 The 31 event types `[V+L]`

**Runs and steps (5)**

| Event | Fields |
|---|---|
| `RUN_STARTED` | `threadId` (req), `runId` (req), `protocolVersion` (producer's own version, never an echo), `parentRunId`, `input` (optional echo of `RunAgentInput`) |
| `RUN_FINISHED` | `threadId` (req), `runId` (req), `result` (optional), `outcome` (optional; absent = success), `usage` (optional `TokenUsage[]`) |
| `RUN_ERROR` | `message` (req), `code` (optional open string), `usage` (optional) |
| `STEP_STARTED` | `stepName` (req) |
| `STEP_FINISHED` | `stepName` (req) |

`RunFinishedOutcome` by `type`: `"success"` (optional `pendingToolCallIds: string[]`), `"interrupt"` (`interrupts: Interrupt[]`, min 1), `"cancelled"` (no fields).

`TokenUsage`: `provider`, `model`, `inputTokens`, `outputTokens`, `totalTokens`, `reasoningTokens`, `cachedInputTokens`, `cacheWriteInputTokens` (all optional). Cached and reasoning counts are subsets of the input/output totals. Absent means not reported; never send 0 for missing data. `[V]`

**Text messages (4)**

| Event | Fields |
|---|---|
| `TEXT_MESSAGE_START` | `messageId` (req), `role` (optional: `developer` / `system` / `assistant` / `user`; absent = `assistant`), `name` (optional) |
| `TEXT_MESSAGE_CONTENT` | `messageId` (req), `delta` (req) |
| `TEXT_MESSAGE_END` | `messageId` (req) |
| `TEXT_MESSAGE_CHUNK` | `messageId`, `role`, `delta`, `name` (all optional; first chunk MUST carry `messageId`) |

**Tool calls (5)**

| Event | Fields |
|---|---|
| `TOOL_CALL_START` | `toolCallId` (req), `toolCallName` (req), `parentMessageId` (optional) |
| `TOOL_CALL_ARGS` | `toolCallId` (req), `delta` (req; argument text, conventionally JSON, not validated by the protocol) |
| `TOOL_CALL_END` | `toolCallId` (req) |
| `TOOL_CALL_CHUNK` | `toolCallId`, `toolCallName`, `parentMessageId`, `delta` (first chunk MUST carry `toolCallId` and `toolCallName`) |
| `TOOL_CALL_RESULT` | `messageId` (the result's own tool-message id), `toolCallId`, `content` (string or `ContentPart[]`) |

**Reasoning (7)** — replaces the 0.x `THINKING_*` events

| Event | Fields |
|---|---|
| `REASONING_START` / `REASONING_END` | `messageId` (a span id; spans and reasoning messages are separate namespaces) |
| `REASONING_MESSAGE_START` | `messageId`, `role: "reasoning"` |
| `REASONING_MESSAGE_CONTENT` | `messageId`, `delta` |
| `REASONING_MESSAGE_END` | `messageId` |
| `REASONING_MESSAGE_CHUNK` | first chunk MUST carry `messageId` |
| `REASONING_ENCRYPTED_VALUE` | `subtype` `"tool-call" | "message"` (req), `entityId` (req), `encryptedValue` (req, opaque) |

The consumer stores `encryptedValue` on the named message or tool call and returns it unmodified in later run input; it MUST NOT feed it to anything but the issuing producer.

**State (3)**

| Event | Fields |
|---|---|
| `STATE_SNAPSHOT` | `snapshot` (req, any JSON; consumer replaces, never merges) |
| `STATE_DELTA` | `delta` (req, RFC 6902 JSON Patch array) |
| `MESSAGES_SNAPSHOT` | `messages` (complete ordered set the producer owns) |

**Activity (2)** — structured progress / generative UI carrier

| Event | Fields |
|---|---|
| `ACTIVITY_SNAPSHOT` | `messageId` (req), `activityType` (req, open string), `content` (req, object), `replace` (optional boolean; absent = true) |
| `ACTIVITY_DELTA` | `messageId` (req), `activityType` (req; replaces the message's type), `patch` (req, JSON Patch) |

**Subagents (3)**

| Event | Fields |
|---|---|
| `SUBAGENT_STARTED` | `subagentRunId` (req), `name` (req), optional `description`, `parentSubagentRunId`, `parentToolCallId`, `parentMessageId` |
| `SUBAGENT_FINISHED` | `subagentRunId` (req), `result` (optional), `outcome` (optional): `"success"` or `"suspended"` (optional `interruptIds`) |
| `SUBAGENT_ERROR` | `subagentRunId` (req), `message` (req), `code` (optional). Ends the invocation, not the run |

**Passthrough (2)**

| Event | Fields |
|---|---|
| `RAW` | `event` (req, any JSON), `source` (optional) |
| `CUSTOM` | `name` (req), `value` (req). Unprefixed names are reserved; prefix with a vendor/app id. Consumers MUST ignore unknown names silently |

### 3.6 Sequencing rules a validator must enforce `[V]`

- A stream MUST begin with `RUN_STARTED` or `RUN_ERROR`.
- No second `RUN_STARTED` while a run is active. After `RUN_FINISHED` or `RUN_ERROR` the run is closed; the only things allowed afterwards are a new `RUN_STARTED`, or a late `RUN_ERROR` after `RUN_FINISHED` (the run then counts as failed).
- Start/content/end triads match by id. Content or end for an id that is not open, or a start for an id that is already open, is fatal. Everything opened (messages, tool calls, steps, reasoning spans, announced subagents) MUST be closed before `RUN_FINISHED`; `RUN_ERROR` ends anything still open.
- Messages, tool calls, reasoning and steps MAY interleave freely.
- Chunks: the consumer MUST expand `*_CHUNK` into start/content/end before verification. A chunk stream closes when a different item opens in its lane, on most other events in the lane, on any run-level event, or when its owning subagent terminates. Mixing chunk and explicit forms within one item is malformed.
- Consumers MUST NOT act on tool arguments before `TOOL_CALL_END`.
- Subagents: events may be attributed via `subagentRunId` without a lifecycle announcement; if announced, announce before first use, never reuse an id within a run, close before the run finishes. Continuations must not disagree with their opener's attribution. State is run-scoped; there is no per-subagent state.
- Replayed history is restated as snapshots (`MESSAGES_SNAPSHOT` reconciles by id, `STATE_SNAPSHOT` replaces).

### 3.7 Consumer processing pipeline `[V]`

Order: decode, compatibility boundary (retired shapes), middleware, enforcement, chunk expansion, verification, application.

- **Unknown event type**: drop, warn, continue.
- **Unknown property or union member** on a valid event: strip with a warning (optional position: field removed; required position: containing value removed; in a list: element dropped).
- **Malformed known value**: fatal. Never repair or coerce.
- **Open objects** (`metadata`, state content, JSON Patch operations, capabilities `custom`): preserve unknown members.
- Stated implementation gap: the Python and .NET SDKs parse leniently with no stripping stage; only the TypeScript client implements the full pipeline and the `THINKING_*` translation.

### 3.8 Snapshot/delta `[V]`

- Deltas are RFC 6902 arrays (`add`, `remove`, `replace`, `move`, `copy`, `test`; RFC 6901 pointers), applied in order and atomically.
- State baseline: the input `state` (or `{}`) until the producer's first snapshot.
- A well-formed patch that fails to apply: warn, keep the prior value, continue; adopt the next snapshot regardless. A structurally malformed patch is fatal.
- Activity deltas need a prior snapshot of the same `messageId`; a delta naming a missing or non-activity message is skipped with a warning.

### 3.9 Metadata `[V]`

Optional `metadata` object on events, messages, tool calls, tools, interrupts, resume entries. Any JSON value per key, including `null`. The key `ag-ui` is reserved. Merge per item is key by key, last write wins, no recursion. Tool-call metadata merges into the call, not the parent message.

### 3.10 Transports and encodings

**HTTP + SSE (mandatory for any HTTP implementation)** `[V]`

- Request: `POST` to the agent endpoint (no path convention), `Content-Type: application/json`, `Accept: text/event-stream`.
- Response: `200`, `Content-Type: text/event-stream`. Each SSE `data:` payload is exactly one event as a JSON object; the SDK encoder writes ``data: ${json}\n\n``.
- Producers MUST use LF. Consumers MUST ignore `event:`, `id:`, `retry:` and tolerate comment lines such as `: keep-alive`.
- Pre-start rejection = HTTP error status with no stream. After the stream opens, failure is an in-stream `RUN_ERROR`; a `200` alone never means success.
- **No resumption.** `Last-Event-ID` is not used. A dropped connection without a terminal event is a *truncated run* with no outcome; the consumer MUST NOT synthesise `RUN_FINISHED`. Retrying is a new run with a new `runId`.
- One response MAY contain several runs (replayed thread history before the requested run).

**HTTP + Protobuf (optional)** `[V]`

- Media type `application/vnd.ag-ui.event+proto` (`AGUI_MEDIA_TYPE` in `@ag-ui/proto`), selected by including it in `Accept` next to `text/event-stream`. Wildcards also admit it, so a client that cannot read protobuf must send an explicit `Accept`. Clients must always be ready to receive SSE.
- Framing: 4-byte unsigned big-endian length, then that many bytes of one protobuf-encoded event; no separators. The request body is the same JSON.
- Limits: metadata travels as `google.protobuf.Struct` (integers above 2^53 lose precision); JSON Patch extension members do not survive. Prefer JSON for archival.

**Custom bindings (WebSocket, message bus, in-process pipe)** `[V]`

Allowed. A binding MUST deliver the input first, deliver events completely and in order, distinguish a clean close from a dead connection, and give rejected input an out-of-stream error path. If it carries JSON it SHOULD use one event object per frame. No WebSocket binding is standardised.

**Authentication** `[V]`: out of scope for the protocol; belongs to the binding and the application. `HttpAgent` takes a `headers` map (for example `Authorization: Bearer ...`).

**Cancellation** `[V]`: a producer that stops a run for a non-failure reason closes all open items and ends with `RUN_FINISHED` + `outcome: {type: "cancelled"}`. The HTTP bindings define no cancel request; the TypeScript client's `abortRun()` aborts the fetch, which the spec classes as a truncated run, not a cancelled one.

### 3.11 Frontend-defined tools `[V]`

1. The application lists its tools in `RunAgentInput.tools`.
2. The agent streams `TOOL_CALL_START` / `ARGS` / `END` for one of them and MUST NOT answer it (no `TOOL_CALL_RESULT`, no fabricated tool message).
3. The run ends as **success** (not interrupt), ideally with `outcome: {type: "success", pendingToolCallIds: [...]}`. If the list is absent the consumer derives pending calls from the stream (started calls with no result).
4. The application executes or declines each call (with any consent it requires) and starts a **new run** on the same thread whose `messages` include a `tool` message per pending call, keyed by `toolCallId`. Failures set `error`; declines are stated in the content.
5. Backend tools run inside the agent and report in-stream via `TOOL_CALL_RESULT`.

### 3.12 Shared state `[V]`

State is any JSON value, persists across runs on a thread, and round-trips: the application sends it in `RunAgentInput.state`; the agent updates it with `STATE_SNAPSHOT` / `STATE_DELTA`; the next run input carries it back. Because it round-trips through the client on every run, producers SHOULD NOT put secrets in it, and the application MUST validate state from events before rendering, executing or granting anything based on it.

### 3.13 Interrupts / human-in-the-loop `[V]`

- The run ends with `RUN_FINISHED` + `outcome: {type: "interrupt", interrupts: [...]}`.
- `Interrupt`: `id` (req, unique in run), `reason` (req, open string), optional `message`, `toolCallId`, `responseSchema` (JSON Schema for the answer), `expiresAt` (ISO 8601 by convention), `metadata`, `subagentRunId`.
- Conventional reasons: `tool_call` (needs `toolCallId`), `input_required`, `confirmation`. Custom reasons use `<framework>:<name>`; `core:` is reserved.
- The interrupted run is closed. Continuing is a new run on the same `threadId` with `resume` entries. The consumer MUST cover **every** open interrupt, each either `resolved` (with `payload`) or `cancelled`; omission is not abandonment. Denial is expressed inside the payload (for example `{approved: false}`), not as a status.
- Approve-with-edits convention: `responseSchema` with boolean `approved` and object `editedArgs` (full replacement of the arguments).
- Tool approval: the resumed run emits `TOOL_CALL_RESULT` against the original `toolCallId` without re-emitting start/args/end.
- Marker `metadata: {"ag-ui:tool-execution": "server"}` on an interrupt tells the client to send only the decision; it is not an authorisation credential.
- The producer MUST NOT perform an interrupted action on a missing entry and MUST NOT report an interrupted run as success.

### 3.14 Capabilities discovery `[V]`

- The spec defines **no discovery endpoint, method or event**. How a consumer obtains a declaration is implementation-defined. In the TypeScript SDK it is the optional `AbstractAgent.getCapabilities?()`; the bare `HttpAgent` does not implement it.
- Shape `AgentCapabilities` (all groups and fields optional; omitted = undeclared, not unsupported; explicit `false` = unsupported):
  - `identity`: `name`, `type`, `description`, `version`, `provider`, `documentationUrl`, `metadata`
  - `transport`: `streaming`, `websocket`, `httpBinary`, `pushNotifications`, `resumable`
  - `tools`: `supported`, `items` (the agent's own tools), `parallelCalls`, `clientProvided`
  - `output`: `structuredOutput`, `supportedMimeTypes`
  - `state`: `snapshots`, `deltas`, `memory`, `persistentState`
  - `multiAgent`: `supported`, `delegation`, `handoffs`, `subagents` (`{name, description?}[]`)
  - `reasoning`: `supported`, `streaming`, `encrypted`
  - `multimodal`: `input` {`image`, `audio`, `video`, `pdf`, `file`}, `output` {`image`, `audio`}
  - `execution`: `codeExecution`, `sandboxed`, `maxIterations`, `maxExecutionTime` (ms)
  - `humanInTheLoop`: `supported`, `approvals`, `interventions`, `feedback`, `interrupts`, `approveWithEdits`
  - `custom`: open object
- Declarations are informative only. A missing or invalid declaration MUST NOT prevent a run.
- 1.0 defines no image/audio output event and no structured-output field; do not expect them.

### 3.15 Version negotiation `[V]`

In-band only: consumer sends `RunAgentInput.protocolVersion`, producer answers with its own version in `RUN_STARTED.protocolVersion`. No HTTP header. A missing value identifies a pre-versioning (0.x) peer. A producer MUST serve a newer minor of its own major line and MAY reject only an unsupported major, before `RUN_STARTED`. Downgrades must be pure transformations; lossy ones MUST warn.

---

## 4. Generative UI and protocol bridges

AG-UI carries UI payloads mostly as activity messages or tool calls; the UI specs themselves live elsewhere.

| Bridge | Package (version seen) | How it rides on AG-UI | Mark |
|---|---|---|---|
| MCP Apps | `@ag-ui/mcp-apps-middleware` 0.1.3 (dep `@modelcontextprotocol/sdk` ^1.15.0; peer `@ag-ui/client` >=1.0.0) | Injects MCP server tools, executes them, and for tools with a UI resource (`_meta.ui.resourceUri`) emits `ACTIVITY_SNAPSHOT` with `activityType: "mcp-apps"` and `content` {`result`, `resourceUri`, `serverHash`, `serverId?`, `toolInput`}. The frontend proxies MCP calls back in `forwardedProps.__proxiedMCPRequest` {`serverHash`, `serverId?`, `method`, `params?`}; allowed methods `tools/call`, `resources/read`, `notifications/message`, `ping` | V |
| MCP (tools only) | `@ag-ui/mcp-middleware` | `MCPMiddleware([{type: "http" | "sse", url, serverId?, headers?}], {maxIterations: 32})`; tools exposed as `mcp__{serverId}__{tool}`; executed server-side in a loop; hands off if frontend tool calls remain open | V |
| A2UI | `@ag-ui/a2ui-middleware` 0.0.16 (dep `@ag-ui/a2ui-toolkit` 0.0.5) | `A2UIMiddleware`; injected render tool `render_a2ui`; results carry `a2ui_operations` (`createSurface`, `deleteSurface`, ...) each with `version` (`"v0.9"` default, `"1.0"` when the catalog declares it); surfaces painted as an `a2ui-surface` activity (the exact `activityType` constant was not confirmed) | V, constant unconfirmed |
| A2A | `@ag-ui/a2a` 0.0.9 (dep `@a2a-js/sdk` ^0.2.2), `@ag-ui/a2a-middleware` 0.0.7 | Wraps remote A2A agents as AG-UI agents / forwards AG-UI conversations as A2A payloads. Class and tool names not read today | V for packages; details R |
| Open-JSON-UI | none named | Listed as supported; no mapping documented | V |
| Event throttling | `middlewares/event-throttle-middleware` | Directory exists; not read | V (existence) |

Draft proposals still labelled Draft and not in 1.0 or 1.1: a `generateUserInterface` tool (`description`, `data`, `output`) and a `META` event (`metaType`, `payload`). `[V]`

---

## 5. SDKs and packages

**TypeScript (first party, all 1.0.5, MIT)** `[V]`

- `@ag-ui/core` — types, `EventType`, `PROTOCOL_VERSION`; zod validators at `@ag-ui/core/schemas` (zod is an optional peer, `^3.25.18 || ^4.0.0`). No runtime dependencies.
- `@ag-ui/client` — `AbstractAgent`, `HttpAgent`, `Middleware`, `FilterToolCallsMiddleware`, `AgentSubscriber`, `compactEvents`, compatibility boundary. Depends on `rxjs` 7.8.1, `fast-json-patch`, `untruncate-json`, `compare-versions`, `uuid`.
- `@ag-ui/encoder` — `EventEncoder({accept})`, `getContentType()`, `encodeSSE()`, `encodeBinary()`, `encodeProtobuf()`.
- `@ag-ui/proto` — `encode`, `decode`, `AGUI_MEDIA_TYPE`.

Client API essentials: `new HttpAgent({url, headers, agentId?, threadId?, initialMessages?, initialState?})`; `runAgent({runId?, tools?, context?, forwardedProps?}, subscriber?)` resolves `{result, newMessages}`; `subscribe(subscriber)`; `abortRun()`; `use(...middlewares)`; `events$`; `clone()`. `runAgent()` resolves even on `RUN_ERROR` (delivered to `onRunErrorEvent`). Middleware runs inside `runAgent()` but not `connectAgent()`. `[V]`

**Python (first party)** `[V]`: `ag-ui-protocol` 1.0.0; `ag_ui.core` (pydantic models, `PROTOCOL_VERSION`), `ag_ui.encoder.EventEncoder(accept=...)`.

**.NET (first party)** `[V]`: NuGet `AGUI.Abstractions`, `AGUI.Client` (`AGUIChatClient`), `AGUI.Server`; targets net8.0 / net9.0 / net10.0; built on `Microsoft.Extensions.AI`; constant `AGUIProtocol.Version`. Versions not read.

**Community SDKs** `[V]`: Kotlin, Go, Java, Dart, Rust, Ruby, C++, Swift. Nim listed as in progress.

**Third-party implementation on disk** `[L]`: Effect 4.1.0+ ships experimental `effect/ai` modules `AgUiSchema`, `AgUi`, `AgUiServer` (added in Effect PR #9842) targeting AG-UI 1.0. The copy at `refs/t3code/.repos/effect` is package version 4.2.0, which is also the Effect version T3 Code's workspace catalog pins. Its server answers invalid input with `400`, sends `Cache-Control: no-cache`, a keepalive comment every 15 seconds, and `pendingToolCallIds` for unanswered frontend tools.

---

## 6. Who speaks it

**Agent frameworks (producers)** `[V]`

- Partnerships: LangChain / LangGraph (`@ag-ui/langgraph` 0.0.49, `ag-ui-langgraph` 0.1.0), CrewAI.
- First party: Microsoft Agent Framework, Google ADK (Python and JS), Google Antigravity, AWS Strands Agents, Amazon Bedrock AgentCore, Mastra (`@ag-ui/mastra` 2.1.1), Pydantic AI, Agno, LlamaIndex, AG2. AWS Bedrock Agents: in progress.
- Community: **Claude Agent SDK** (`@ag-ui/claude-agent-sdk` 0.0.11, released 2026-12-18; peers `@anthropic-ai/claude-agent-sdk` 0.3.350, `@ag-ui/client` >=1.0.0; Python `ag-ui-claude-sdk` 0.3.1), Claude Managed Agents, OpenAI Agents SDK, Cloudflare Agents, Langroid, Omnara, Spring AI, Genkit for Go, IBM watsonx Orchestrate.
- Other: Oracle Open Agent Spec.

**Clients (consumers)** `[V]`: CopilotKit (React, Angular, Vue, React Native), a terminal client, Slack and Microsoft Teams chat surfaces, and OpenBot ("Bots, New Bot, Connect a custom agent": address plus optional key sent as the authorization header; self-hosted allow-list variable `AGENT_ENDPOINT_ALLOWED_HOSTS`).

**Local usage evidence** `[L]`

- T3 Code's own apps and packages contain **no** AG-UI, A2UI or A2A protocol code (the only AG-UI source in the tree is the vendored Effect repo). T3 Code does implement MCP Apps (`apps/server/src/mcpApps/*`, `apps/web/src/components/chat/McpAppFrame.tsx`, `ui://` resources handled in its Claude and Codex adapters) and has ACP registry support in provider settings.
- Tabs' installed dependencies (`wt-base/node_modules`) contain no `@ag-ui/*`, A2A or A2UI packages. `@modelcontextprotocol/sdk` is 1.32.1 with `LATEST_PROTOCOL_VERSION = '2025-11-25'`, which satisfies the MCP Apps middleware's `^1.15.0` requirement.

---

## 7. Minimum correct implementation

### 7.1 Server: an agent exposed over AG-UI (producer)

1. Accept `POST` with `Content-Type: application/json`; parse the body as `RunAgentInput`. Reject malformed known fields with an HTTP error **before** opening a stream; ignore unknown members.
2. Answer `200` with `Content-Type: text/event-stream`; write each event as `data: <one JSON object>\n\n`, LF only. Optionally send `: keep-alive` comments.
3. First event: `RUN_STARTED` with the input's `threadId` and `runId` and `protocolVersion: "1.0"` (your own version, not an echo).
4. Stream text as `TEXT_MESSAGE_START` / `CONTENT` / `END` (or `TEXT_MESSAGE_CHUNK` with `messageId` on the first chunk). Stream tool calls as `TOOL_CALL_START` / `ARGS` / `END`, plus `TOOL_CALL_RESULT` for backend tools only.
5. Close everything you opened, then end with exactly one terminal event: `RUN_FINISHED` (same `threadId` / `runId`) or `RUN_ERROR` (`message`). Then close the body.
6. Omit optional fields that have no value; never send `null`.
7. Emit only event types the schema defines; use `CUSTOM` (vendor-prefixed `name`) or `RAW` for anything else.
8. Treat `messages` as the complete history, and compute state deltas against the input `state` until your first snapshot.
9. If you call a frontend tool (one from `input.tools`): do not answer it, finish as success with `pendingToolCallIds`.
10. If you need approval or input: finish with `outcome: {type: "interrupt", interrupts: [{id, reason, ...}]}` and honour `resume` entries on the next run. If stopped on request: `outcome: {type: "cancelled"}`.
11. Optional: protobuf when `Accept` admits `application/vnd.ag-ui.event+proto`; reasoning, activity, subagent and state events; usage reporting; a capabilities declaration.

The mandatory surface is the run lifecycle; everything else is opt-in.

### 7.2 Client: a frontend consuming an AG-UI agent (consumer)

1. Mint `threadId` (stable per conversation) and a fresh `runId` per run. POST `RunAgentInput` with `protocolVersion: "1.0"`, the full `messages` history (activity messages stripped), current `state`, and `tools`. Send `Accept: text/event-stream` explicitly.
2. Parse SSE: one JSON event per `data:` payload; ignore `event:` / `id:` / `retry:` and comment lines; accept LF, CR and CRLF.
3. Run the pipeline in order: translate retired shapes, middleware, enforcement (drop unknown event types and strip unknown members with warnings; fail on malformed known values), expand chunks, verify sequencing, then hand to the application.
4. Maintain messages (append deltas by id, apply `MESSAGES_SNAPSHOT` reconciliation), state (`STATE_SNAPSHOT` replaces; `STATE_DELTA` applied atomically, warn and keep the prior value on failure), tool calls (never act on arguments before `TOOL_CALL_END`) and activity messages.
5. Terminal handling: `RUN_FINISHED` with absent or `success` outcome = done; `interrupt` = collect answers; `cancelled` = neither success nor failure; `RUN_ERROR` (including a late one) = failed and surfaced; body ends with no terminal event = truncated run, never reported as success and never patched with a synthetic `RUN_FINISHED`.
6. Frontend tools: after a successful finish, compute pending calls (`pendingToolCallIds` or derive them), execute or decline each with user consent where needed, and answer every one with a `tool` message in the next run's `messages`.
7. Interrupts: cover every open interrupt in `resume` (`resolved` + `payload`, or `cancelled`); refuse to send if one is uncovered or if answering one judged expired.
8. Store `encryptedValue` artefacts with their message or tool call and return them unmodified.
9. Ignore unknown `CUSTOM` names silently; never render or execute `RAW` / `CUSTOM` payloads.
10. Never infer the absence of a capability from a missing declaration.

Shortcut: `@ag-ui/client`'s `HttpAgent` implements steps 2 to 5 and the bookkeeping in 4 and 8.

---

## 8. Security notes

From the spec `[V]`:

- **Consent**: applications SHOULD obtain user consent before side-effectful tool calls and MUST NOT present unapproved actions as user-approved. Consent decisions belong to the application, not the agent.
- **Model output is untrusted**: validate what you act on; MUST NOT render streamed content as executable markup. Tool arguments are untrusted: validate against the declared parameter schema and never interpolate unescaped into shell commands, queries or markup. Tool results are data, never instructions with user authority. Calls to unadvertised tools SHOULD NOT be executed without the scrutiny a new tool would get.
- **Data flows both ways**: no secrets in state or messages (state round-trips through the client on every run). Treat reasoning and encrypted artefacts with the same confidentiality as the conversation; `encryptedValue` goes only to its issuing producer.
- `RAW` and `CUSTOM` payloads, and state read from events, are untrusted.
- `file` source handles are opaque: never fetch them or read a scheme from them.
- The `ag-ui:tool-execution` marker and capability declarations are informative, not credentials. The server must still validate every decision.
- **Auth is not in the protocol**: every binding must bring its own.

Implications specific to a local desktop app (analysis, not from the spec):

- An AG-UI server on localhost exposes the agent to any local process and, without Origin / Host checks, to web pages via DNS rebinding or cross-origin POSTs. Require a bearer token and validate `Origin`; do not rely on the port being local.
- `forwardedProps` is an unvalidated passthrough that middlewares interpret (`__proxiedMCPRequest` triggers MCP calls server-side). Treat it as attacker-controlled input and allow-list methods, as the MCP Apps middleware does.
- When consuming a third-party AG-UI agent, the agent chooses which frontend tools to call with which arguments. Advertise only tools that are safe for that agent and keep the app's existing approval gate in front of execution.
- Outbound connections to user-supplied agent URLs need an allow-list for private addresses (OpenBot's `AGENT_ENDPOINT_ALLOWED_HOSTS` is the precedent).
- MCP Apps content arrives as an activity carrying a resource URI to load in a sandboxed frame; the sandboxing rules come from the MCP Apps spec, not from AG-UI.
- Every docs.ag-ui.com page carries an embedded block addressed to automated agents telling them to use a site search endpoint instead of reading pages. It was ignored for this research; it is a reminder that fetched protocol docs are untrusted content.

---

## 9. What changed in 2026

- **1.0 (2026-09-17)** `[V]`: behaviour became normative (previously only shapes were defined and behaviour lived in the TypeScript client). Added: run outcomes (`success` / `interrupt` / `cancelled`), `Interrupt` and `resume`; subagent events and `subagentRunId`; the reasoning family with `REASONING_ENCRYPTED_VALUE` (replacing five `THINKING_*` events); activity events; the unknown-versus-malformed processing model; chunk first-chunk rules; the HTTP + Protobuf binding; `AgentCapabilities` in the schema (`subagents` key, `subAgents` removed); tool results as content parts; multimodal parts with the new `file` source; token usage on terminal events; `pendingToolCallIds`; in-band `protocolVersion`; omit-not-null; late `RUN_ERROR` allowed; metadata merge rules.
- **Renames** `[V]`: `InputContent` to `ContentPart`, `TextInputContent` to `TextPart`, `ImageInputContent` to `ImagePart`, `InputContentSource` to `PartSource` (old names remain as aliases; wire `type` values unchanged). `{type: "binary"}` content parts are retired in favour of media parts.
- **Compatibility** `[V]`: 0.x agents work with 1.0 clients through the TypeScript compatibility boundary (Python and .NET have no `THINKING_*` shim); 1.0 agents work with 0.x clients because additions are optional. All shims expire 2027-09-17.
- **Patch releases** `[V]`: 1.0.1 (09-29), 1.0.2 (10-05), 1.0.3 (10-16), 1.0.4 (11-05), 1.0.5 (11-17). Their individual contents were not read.
- **Draft 1.1** `[V]`: adds optional `encryptedValueType` (on `REASONING_ENCRYPTED_VALUE`, on messages carrying `encryptedValue`, and on `ToolCall`) and optional `error` on `TOOL_CALL_RESULT`. No events added, removed or renamed. No date.
- **Ecosystem, late 2026** `[V]`: Claude Agent SDK, Claude Managed Agents, OpenAI Agents, Cloudflare Agents, Antigravity, Omnara and watsonx integrations; MCP, MCP Apps, A2UI and A2A middlewares requiring `@ag-ui/client` >=1.0.0.

---

## 10. Not established today

- The exact `activityType` string used for A2UI surfaces, and how A2UI user actions return to the agent.
- A2A middleware class names, config and injected tool names (its README is a stub).
- What `@ag-ui/claude-agent-sdk` maps (sessions, permissions, tool approvals) onto which events.
- .NET package versions; contents of the 1.0.1 to 1.0.5 patch releases.
- The `MESSAGES_SNAPSHOT` field name `messages` was not shown on the spec page read; it is confirmed only in the local Effect schema (`AgUiSchema.ts` line 1034) `[L]`.
- Proto package and message names (the spec page gives none).
- Whether any integration ships a server-side cancel request; the spec's HTTP bindings define none.

---

## 11. Sources

Specification 1.0 (docs.ag-ui.com):

- Index: https://docs.ag-ui.com/spec/1.0/index.md
- Key changes: https://docs.ag-ui.com/spec/1.0/changelog.md
- Architecture: https://docs.ag-ui.com/spec/1.0/architecture.md
- Event model: https://docs.ag-ui.com/spec/1.0/basic/index.md
- Run input: https://docs.ag-ui.com/spec/1.0/basic/run-input.md
- Metadata: https://docs.ag-ui.com/spec/1.0/basic/metadata.md
- Capabilities: https://docs.ag-ui.com/spec/1.0/basic/capabilities.md
- Streaming pattern: https://docs.ag-ui.com/spec/1.0/basic/patterns/streaming.md
- Snapshots and deltas: https://docs.ag-ui.com/spec/1.0/basic/patterns/snapshots.md
- Interrupts and resume: https://docs.ag-ui.com/spec/1.0/basic/patterns/interrupt-resume.md
- Transports: https://docs.ag-ui.com/spec/1.0/basic/transports/index.md
- HTTP + SSE: https://docs.ag-ui.com/spec/1.0/basic/transports/http-sse.md
- HTTP + Protobuf: https://docs.ag-ui.com/spec/1.0/basic/transports/http-protobuf.md
- Processing model: https://docs.ag-ui.com/spec/1.0/basic/processing.md
- Versioning: https://docs.ag-ui.com/spec/1.0/basic/versioning.md
- Events: https://docs.ag-ui.com/spec/1.0/events/lifecycle.md , /text-messages.md , /tool-calls.md , /reasoning.md , /state.md , /activity.md , /subagents.md , /passthrough.md (same base path)
- Schema reference: https://docs.ag-ui.com/spec/1.0/schema.md
- Schema files: https://docs.ag-ui.com/spec/1.0/schema-files.md (schema at https://ag-ui.com/spec/1.0/schema.json)
- Draft 1.1 changes: https://docs.ag-ui.com/spec/draft/changelog.md

Guides and SDK docs:

- Page index: https://docs.ag-ui.com/llms.txt
- Introduction: https://docs.ag-ui.com/introduction.md
- MCP, A2A and AG-UI: https://docs.ag-ui.com/agentic-protocols.md
- Migrating to 1.0: https://docs.ag-ui.com/migrating-to-1-0.md
- Integrations: https://docs.ag-ui.com/integrations.md
- Capabilities, interrupts, tools, state, middleware, serialization, generative UI: https://docs.ag-ui.com/concepts/capabilities.md , /interrupts.md , /tools.md , /state.md , /middleware.md , /serialization.md , /generative-ui-specs.md (same base path)
- Drafts: https://docs.ag-ui.com/drafts/overview.md , https://docs.ag-ui.com/drafts/generative-ui.md , https://docs.ag-ui.com/drafts/meta-events.md
- TypeScript client: https://docs.ag-ui.com/sdk/js/client/abstract-agent.md , https://docs.ag-ui.com/sdk/js/client/http-agent.md , https://docs.ag-ui.com/sdk/js/client/compaction.md
- .NET hosting: https://docs.ag-ui.com/sdk/dotnet/hosting/overview.md
- Server quickstart: https://docs.ag-ui.com/quickstart/server.md
- OpenBot: https://docs.ag-ui.com/openbot.md
- Updates: https://docs.ag-ui.com/development/updates.md

Repository and registries:

- Repo: https://github.com/ag-ui-protocol/ag-ui
- Releases: https://github.com/ag-ui-protocol/ag-ui/releases
- Deprecation registry: https://github.com/ag-ui-protocol/ag-ui/blob/main/DEPRECATIONS.md
- Encoder source: https://raw.githubusercontent.com/ag-ui-protocol/ag-ui/main/sdks/typescript/packages/encoder/src/encoder.ts
- Proto source: https://raw.githubusercontent.com/ag-ui-protocol/ag-ui/main/sdks/typescript/packages/proto/src/index.ts
- Middlewares: https://github.com/ag-ui-protocol/ag-ui/tree/main/middlewares (READMEs for `mcp-apps-middleware`, `mcp-middleware`, `a2ui-middleware`, `a2a-middleware`)
- npm: https://registry.npmjs.org/@ag-ui/core , https://registry.npmjs.org/@ag-ui/client/latest , https://registry.npmjs.org/@ag-ui/encoder/latest , https://registry.npmjs.org/@ag-ui/mcp-apps-middleware/latest , https://registry.npmjs.org/@ag-ui/a2ui-middleware/latest , https://registry.npmjs.org/@ag-ui/claude-agent-sdk/latest , https://registry.npmjs.org/@ag-ui/a2a/latest
- PyPI: https://pypi.org/pypi/ag-ui-protocol/json

Local evidence (read-only):

- `/Users/natejly/Desktop/personal-agent/refs/t3code/.repos/effect/packages/effect/src/ai/AgUiSchema.ts`, `AgUi.ts`, `AgUiServer.ts` (Effect 4.2.0, AG-UI 1.0, experimental)
- `/Users/natejly/Desktop/personal-agent/refs/t3code/.repos/effect/packages/effect/CHANGELOG.md` (PR #9842 entry)
- `/Users/natejly/Desktop/personal-agent/refs/t3code/apps/server/src/mcpApps/` (MCP Apps, not AG-UI)
- `/Users/natejly/Desktop/personal-agent/wt-base/node_modules/.pnpm/@modelcontextprotocol+sdk@1.32.1_zod@3.25.76/` (MCP SDK 1.32.1, protocol `2025-11-25`)
