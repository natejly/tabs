# Which protocols Tabs should speak (2026-12-19)

Inputs: the four research briefs in this folder (ag-ui.md, a2a.md, agent-ui.md, others.md) and a read of the Tabs source at `wt-graph` (read-only), plus T3 Code at `refs/t3code` as the comparison point. Fact marks in the briefs ([V], [VS], [R]) carry over; where this file states a Tabs fact it cites the file read today.

## The short answer

The owner's goal is "a Grok Bot that orchestrates a version of T3 Code and does browser use, with plugins and MCP supported". Two things follow.

1. Tabs already speaks the protocols that goal needs. Coding sessions run on native channels (Claude Agent SDK, Codex app-server, Cursor and Grok CLIs), the Bot browser is first-party, and MCP works in both directions (client in `plugins/mcp`, server for outside agents in `plugins/claude-code/outside.ts`, per-session `boathouse` MCP host in `claude-plan/mcphost.ts` and `claude-code/browsermcp.ts`).
2. The real gaps are all on the MCP side: no OAuth (bearer or nothing), no elicitation, no MCP Apps (the client is built with empty capabilities, `plugins/mcp/servers.ts:87`), and the installed SDK 1.32.1 speaks MCP up to `2025-11-25`, not `2026-07-28`. T3 Code has MCP Apps and an OAuth-capable MCP endpoint. It has no AG-UI, A2A or A2UI code anywhere in its own apps and packages (the only AG-UI source in that tree is the vendored Effect repo).

So: **build the MCP-side gaps now (OAuth, elicitation, MCP Apps host), skip A2A, and treat AG-UI as an optional front door to build when a named third-party frontend exists.** AG-UI is not a UI format and not what makes Bots more capable; it is a way for someone else's frontend to drive a Bot. The owner has a desktop app and an iOS app already.

## Summary table

| Protocol / direction | Tabs today | Rec | Value | Effort | Verify here |
|---|---|---|---|---|---|
| MCP client: OAuth 2.1 (RFC 9728, PKCE, `resource`, `iss`; pre-registered or DCR first, CIMD once a hosted client-metadata URL exists) | bearer or none only | **build now** | high | M | live (SDK example OAuth server) |
| MCP client: elicitation, form + URL mode (Bot MCP servers; coding sessions already have it) | none in `plugins/mcp`; Claude Code sessions have `claude-code/elicit.ts` | **build now** | medium | M | live (SDK example servers) |
| MCP Apps host: render `ui://` in chat (Bot MCP servers) | none; client declares no extensions | **build now, after OAuth** | medium | L | live (official ext-apps example servers) |
| MCP 2026-07-28 dual-era probe | SDK 1.32.1 = `2025-11-25` | **build now, S spike only** | medium | S | live |
| MCP 2026-07-28 full migration (SDK 2.x, zod 4, MRTR, stateless) | no | later | high eventually | L | live |
| MCP resources and prompts in the Bot MCP client (read-only tool, list_changed) | none | later (S; `resources/read` arrives with MCP Apps anyway) | medium | S | live (SDK example servers) |
| MCP Apps for coding sessions (Claude Code, Codex) | none; `mcpServerStatus` already used in `claude-code/caps.ts`, `readMcpResource` not used | later | medium | M | live (Claude Code) |
| MCP server: expose Bots on `/mcp` to outside agents | coding sessions only | later | medium | M | live (own MCP client) |
| MCP Tasks extension, Skills over MCP | no | later | medium | M each | live once SDK supports |
| Claude Code marketplace browsing | single plugin import, skills + remote MCP | later | medium | M | live (local dir marketplace) |
| AG-UI producer: any AG-UI frontend drives a Bot | none | later | low | L | live (`@ag-ui/client`) |
| AG-UI consumer: external AG-UI agents as Bots | none | skip | low | M | live |
| A2A client: Bot tool calls remote A2A agents | none | later | low | M | live (`@a2a-js/sdk` server) |
| A2A server: publish agent cards, accept tasks | none | skip | low | L | live |
| A2UI renderer | none; has BUI (OpenUI Lang) | skip (free inside MCP Apps) | low | L | live |
| MCP-UI, OpenAI Apps SDK | none | folded into MCP Apps (aliases, S) | low | S | live |
| Open-JSON-UI | none | skip | none | n/a | none (no spec) |
| ACP client (Agent Client Protocol) | engine built then cut | later | medium | L | live (agent CLI) |
| ACP agent (Tabs as agent in Zed) | none | skip | low | M | live |
| Agent Skills | host, `skills.ts` | have; gaps S | low | S | live |
| AGENTS.md | engines read it; Bots do not | skip | low | S | live |
| Open Responses, LangGraph Agent Protocol, payments, Web Bot Auth | none | skip | none | n/a | n/a |

## What Tabs has today (read today)

- **Own stream and transcript.** `Transcript` (`packages/server/src/transcript.ts`) is the only output channel: `Entry` rows with per-Bot `seq` and global `updatedSeq`, published on the in-process `Hub` (`events.ts`). Clients use `GET /events?agentId=&since=` SSE (`http.ts:193`) with entry deltas, resync and a 15 s ping. Entry kinds in `packages/protocol/src/index.ts` (`EntryBody`, ~line 1166): `user_message`, `assistant_text` (with `streaming`), `thinking`, `tool_call` (`toolUseId`, `input`, `status`, `output`), `approval`, `widget` (plugin cards with a server-built `card`), `artifact`, `plan`, `event_line` and more. Runs start with `POST /api/sendPrompt` (`http.ts:290`); approvals resolve on `POST /api/approvals/:id/resolve`.
- **MCP client.** `plugins/mcp/servers.ts`: `Client({name:'boathouse'}, {})` over `StreamableHTTPClientTransport` with a static bearer; stdio servers (`stdio.ts`, owner only); tool list hash-pinned with an owner review diff; 100 tools, 20 kB schema, 100 kB result caps; 30 calls a minute; output wrapped as untrusted. No resources, prompts, elicitation, OAuth or extension handling (grep found none).
- **MCP server.** `plugins/claude-code/outside.ts`: loopback `/mcp`, owner-minted `bho_` tokens (hash stored), Origin refused, Host checked, 30 calls/min/token, stateless `WebStandardStreamableHTTPServerTransport`, tools `list_repos`, `start_session`, `send_message`, `session_status` and so on. Outside agents are untrusted participants; starts raise an owner card. Mounted through the generic `publicRoutes` hook. `claude-plan/mcphost.ts` plus `browsermcp.ts` and `delegate.ts` give each live coding session a private loopback MCP host with the Bot browser and `delegate_task`; the browser MCP is passed to Claude Code and Codex.
- **Engines.** `CODE_ENGINES = ['claude-code','codex','cursor-cli','grok']` (`protocol/src/index.ts:102`). OpenCode, Cursor-engine and ACP engines were cut on purpose (`cutengines.test.ts`, `docs/llm-calls.md:616`). `docs/t3-parity.md` section 1 records why: ACP cannot force an agent to ask, T3 itself uses native channels for the big agents and ACP only for the long tail.
- **UI.** `plugins/genui` draws forms, tables, charts and decks; `packages/protocol/src/bui` is Tabs' own declarative format on `@openuidev/lang-core` 1.0.1. HTML artifacts render in `sandbox="allow-scripts allow-downloads"` iframes served from the server (`CanvasCard.tsx`, `DocCanvasView.tsx`), which gives an opaque origin. Widgets are plugin entries rendered through registries.
- **Skills and packages.** `skills.ts` parses agentskills.io `SKILL.md` with the spec's name and description limits. `plugins/packages/claudeplugin.ts` maps a Claude Code plugin to Tabs' declarative manifest: skills and remote HTTP MCP only; `command` servers, hooks and the rest are reported skipped. Signed packages exist (`signing.ts`).
- **Bot-to-Bot.** `plugins/agents/botmsg.ts` (`message_bot`, exchanges with hop limits, taint carried, owner confirmation on routes) and `plugins/crew` (group chats).
- **Network safety.** `plugins/web/tools.ts` has private/loopback/link-local/CGNAT checks; `plugins/boathouse-browser/net.ts` has `resolveSafe` and `checkUrl`. Outbound protocol clients must reuse these.
- **Gate.** Plugins may import only `gateapi.ts` pure helpers; anything that acts on a call goes through `ctx.gate` (`gatectx.ts`), behind the `gate` capability.

## T3 Code, per protocol (comparison)

| Protocol | T3 Code |
|---|---|
| MCP client for agents | via provider CLIs and SDKs |
| MCP server (outside agents) | yes, `docs/user/outside-agents.md`: read/launch/message/monitor threads, OAuth for ChatGPT and Claude through its tunnel, plain `localhost` or `https://` addresses |
| MCP Apps | yes, hand-written host: `packages/shared/src/mcpApp.ts`, `client-runtime/src/mcpApps/host.ts`, `McpAppFrame.tsx`, version `2026-01-26`, frame `sandbox="allow-scripts allow-forms"`, 5 MB cap, CSP `default-src 'none'`; Claude Code via `mcpServerStatus`/`readMcpResource`/`mcp_call` |
| ACP | yes, client for Grok Build, Kiro, OpenCode, Pi, Antigravity and any registry agent; v2 preview with v1 fallback; registry installs pinned by version and SHA-256 |
| AG-UI, A2UI, A2A | none in its own code |
| Skills, AGENTS.md | provider-side |

Tabs matches or exceeds T3 on coding orchestration (docs/t3-orchestration.md scores 36 of 45 rows "have"). The visible protocol deltas vs T3 are MCP Apps and the ACP long tail. Neither T3 nor Tabs speaks AG-UI or A2A.

---

## 1. MCP client upgrades

### 1a. OAuth for hosted servers (build now)

- **Today:** `auth: 'none' | 'bearer'`; the owner pastes a token (`servers.ts:353`). Most hosted MCP servers want OAuth, so they cannot be connected.
- **Build:** in `plugins/mcp` (already a plugin; connect flow already goes through the generic `connect`/`connectVia` hooks and `ConnectStep`). Discovery from the 401 `WWW-Authenticate` (RFC 9728), authorization-server metadata via RFC 8414 and OIDC, registration in the spec's priority order (pre-registered, then Client ID Metadata Document if the server sets `client_id_metadata_document_supported`, then DCR with `application_type: "native"`), PKCE, `resource` parameter on both requests, record `issuer` and validate `iss` (RFC 9207), step-up with scope union and a retry cap. **Registration reality (checked 2026-12-19 against the 2026-07-28 spec):** DCR is now deprecated in favour of CIMD, but CIMD needs the client to host an HTTPS metadata document at a stable URL, and Tabs has no public host. So ship pre-registered plus DCR (native) first, and add CIMD only when the owner publishes a client-metadata URL (owner call: one static JSON file with loopback `redirect_uris`). **SDK 1.32.1 coverage (read from the published package today):** `OAuthClientProvider` flow, `resource` parameter on authorize, token and refresh, and CIMD through `provider.clientMetadataUrl` are present; RFC 9207 `iss` validation, `application_type` in DCR and `insufficient_scope` step-up are **not**, so Tabs writes those three itself (the callback handler compares `iss` to the recorded issuer: advertised `true` and absent means reject; present means compare by exact string, also on error responses). Implement the provider with tokens sealed by `secrets.ts` and keyed by issuer. The redirect is a loopback listener on a random port opened only when the owner clicks Connect; the page opens in the system browser. Run the discovery fetches through the SSRF checks in `plugins/web`.
- **Owner can then:** add Linear, Notion, GitHub, Sentry and similar hosted MCP servers by URL and a click, with revocable, scoped tokens, instead of hunting for a static token that often does not exist.
- **Effort M.** **Verify:** live. The MCP TypeScript SDK's example server supports an OAuth demo mode; run it on a throwaway port with a throwaway data root and connect Tabs to it.
- **Risks:** token theft (sealed, never in model context, never in logs; redaction tests), redirect hijack (state + PKCE, loopback only, single use), mix-up (iss check, credentials never reused across issuers), SSRF through metadata URLs (private-range check, and re-check after every redirect hop and at connect time against DNS rebinding), protected-resource metadata whose `resource` does not match the server URL, authorization-server metadata whose `issuer` does not match the URL it was fetched from, refresh-token storage and rotation (sealed, replaced atomically, deleted when the server entry is removed), loopback listener bound to 127.0.0.1 only with a short timeout and one accepted callback, consent (owner click only; audit each grant). Never reuse a token for another server (no passthrough).

### 1b. Elicitation (build now)

- **Today:** none in `plugins/mcp` (client built with `{}` capabilities). Coding sessions already handle elicitation through the Agent SDK: `plugins/claude-code/elicit.ts` (`onElicitation`, `fieldsOf` flat-schema parser, owner-only answer route) and the desktop `claude-code/tab/ElicitCard.tsx`. Reuse `fieldsOf` and the card pattern; the Bot-side path still has to be built.
- **Build:** declare `elicitation: {form:{}, url:{}}` in the client capabilities; handle `elicitation/create`. Form mode renders from the restricted flat schema as a widget card in the Bot's chat (the same card path as approvals: the existing `widget` entry and `CardModel`). URL mode shows the full URL and host, requires an owner click, and opens in the system browser, never in the shared Bot browser (spec: the client or model must not be able to read the page; the Bot shares its browser with the owner). Decline and cancel map to the spec actions. Bound the wait and tie it to the tool call's abort signal. Refuse and log a form request that asks for passwords, keys or payment data.
- **Owner can then:** servers that need a missing parameter or a payment or sign-in step ask them in chat, not through the model.
- **Effort M.** **Verify:** live against the SDK's elicitation example servers (form and URL).
- **Risks:** prompt injection through `message` text (render as untrusted plain text, show the server name), phishing URLs (show full URL, host highlighted, no pre-fetch), credential capture (form mode must not collect secrets).
- **Note on eras:** the SDK 1.32.1 era (2025-11-25) sends `elicitation/create` as a server request and URL mode carries `elicitationId` plus a `notifications/elicitation/complete` signal and the `-32042` URL-required error. The 2026-07-28 revision removes the complete notification and `elicitationId` and delivers elicitation inside an MRTR `input_required` result. The card UI and gate logic carry over; the wire code does not, so keep the handler behind one function. An empty `elicitation: {}` capability means form mode only. This is a UI prerequisite for MRTR, not a protocol one.

### 1c. MCP 2026-07-28 (spike now, migration later)

- **Facts (verified against the 2026-07-28 changelog today):** the current revision removes `initialize`, sessions, `ping`, `logging/setLevel`, `roots/list_changed` and SSE resumability, adds `server/discover`, MRTR (`resultType: "input_required"`, `resultType` required on every result), `subscriptions/listen`, per-request `_meta` capabilities, required `Mcp-Method`/`Mcp-Name` headers, `ttlMs`/`cacheScope` on list results, moves Tasks to an extension (`io.modelcontextprotocol/tasks`, Beta), and deprecates roots, sampling, logging and Dynamic Client Registration. MCP Apps is a Stable extension. Skills over MCP, Server Cards and Events are Beta. A legacy-only client fails against a modern-only server with no fall-forward. Tabs' SDK pin is 1.32.1 (`LATEST_PROTOCOL_VERSION 2025-11-25`); the TypeScript SDK v2 line (stable since 2026-07-27, split packages `@modelcontextprotocol/client` and `/server`, tool schemas via Standard Schema) is what speaks it, while Tabs is on `@modelcontextprotocol/sdk` 1.x and zod 3.25.76. The zod ^4.2 requirement is confirmed only for `@modelcontextprotocol/ext-apps`; whether the v2 client itself needs zod 4 is a spike question. The v1.x branch gets fixes for at least six months after v2, so plan to decide by about 2027-01-27.
- **Why not build everything now:** servers have to keep serving the old era for a transition, the zod major bump touches the whole server package, and which SDK release does the legacy fallback is unknown (others.md open question). The cost of moving early is high and the cost of waiting is bounded.
- **Spike (S, build now):** one day to answer three questions with a throwaway script and no product change: (1) does `@modelcontextprotocol/client` 2.x fall back to `initialize` on a legacy server and the reverse; (2) can it run beside SDK 1.x in the server package, or does the zod bump block it (and does the v2 client accept a zod 3 or Standard Schema object at all); (3) does Claude Code (the `claude` binary that Tabs launches) call servers as a modern client yet. Output: a go or no-go note and an owner-visible trigger (a real hosted server refusing `initialize`).
- **Full migration (L, later):** dual-era client (probe on stdio, inspect the 400 on HTTP, cache per origin), MRTR loop with a round cap and byte-exact `requestState`, `subscriptions/listen` for list changes, `resultType` branching, and the server side (`outside.ts`, `mcphost.ts`) answering `server/discover` while still answering `initialize`.

### 1d. Other MCP extensions

- **Tasks** (Beta, headed to core): long-running tools return a task id; useful for "run this in a Bot's browser" and CI-style tools. Later, with 1c. Effort M.
- **Skills over MCP** (Beta): digest-verified skill delivery. Tabs already has the hash discipline (`hashDir`, `hashFiles` in `skills.ts`). SDK support is "still being implemented". Later. Effort M.
- **Server Cards, Events:** not read in the briefs; skip until a server the owner uses needs them. **MCP Registry:** its own docs say hosts should not consume it directly; skip.

---

## 2. MCP Apps host (build now; this is the "render UI" answer)

- **What and why:** servers attach a `ui://` HTML view to a tool; the host renders it in a sandboxed frame and bridges calls over `postMessage`. It is an official MCP extension, stable at `2026-01-26`, implemented by Claude, ChatGPT, VS Code, Goose, Postman and T3 Code. One host also covers current MCP-UI servers (their packages emit MCP Apps) and, through aliases, OpenAI Apps SDK apps; A2UI surfaces shipped inside an MCP App need nothing more. It is the one UI standard that matters for a Bot with MCP tools.
- **Today:** nothing. `new Client({...}, {})` advertises no extensions, so UI-capable servers fall back to text. No `ui://` string in server source.
- **Build (package MCPAPPS-1, L):** all inside `plugins/mcp`, no core edits.
  - Server side: declare `extensions["io.modelcontextprotocol/ui"] = {mimeTypes:["text/html;profile=mcp-app"]}` (the 1.32.1 SDK has the `extensions` capability field); read `_meta.ui.resourceUri` (and the deprecated flat key, plus `openai/outputTemplate` as an alias) and `_meta.ui.visibility` on `tools/list`; hide tools without `"model"` from the Bot; `resources/read` the `ui://` resource at call time; require the exact MIME type; cap at 5 MB like T3; store the HTML and the declared CSP and permissions with the tool result.
  - Serving: a route (plugin `routes` hook, owner auth) that returns the HTML with a CSP header built from `_meta.ui.csp` (spec default when `csp` is omitted: `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'`, plus `frame-src 'none'`, `base-uri 'self'`, `object-src 'none'`; never allow an undeclared domain). Because an opaque-origin frame sends no cookies or headers, deliver the HTML as `srcdoc` (CSP in a leading `<meta>`) or through a one-time URL token, not a bearer-protected route the frame would have to authenticate to. The document comes from Tabs, not from the MCP server's origin.
  - Rendering: a widget renderer in a new `packages/desktop/src/renderer/src/plugins/mcp/` folder (it does not exist today; `claude-code/tab/ElicitCard.tsx` is the nearest pattern). Widget entry `data` is capped at 16 KB, so keep the HTML server-side and put only a reference in the entry. The frame uses an iframe with `sandbox="allow-scripts allow-forms"` and no `allow-same-origin` (opaque origin, the stricter setting T3 uses; Tabs' canvases already do the equivalent). A document-bound `MessageChannel` bridge as in T3 so frame navigation cannot hijack it. Methods: `ui/initialize`, then wait for `ui/notifications/initialized`, then `ui/notifications/tool-input` (once; `tool-input-partial` optional) and `ui/notifications/tool-result` (or `ui/notifications/tool-cancelled`); `tools/call` (same server only, `"app"` visibility only), `resources/read`, `ui/open-link` (http and https only, opened in the system browser or the Tabs browser under its normal site rules), `ui/message`, `ui/update-model-context`, `ui/request-display-mode`, `ui/notifications/size-changed`, `notifications/message`, `ping`; the `ui/resource-teardown` request before removal (wait for its reply); `-32601` for the rest.
  - Gate: every app-initiated `tools/call` goes through `ctx.gate` exactly like a model call (Ask by default for non-read-only), and is audited as app-initiated. `ui/message` and `ui/update-model-context` content is untrusted server text: size-capped, labelled, and posting a chat message on the owner's behalf asks first. `ui/download-file` is not in the 2026-01-26 spec; leave it out until it ships.
  - Hand-rolled on the T3 model (about 600 lines of host plus 300 of CSP helpers) because `@modelcontextprotocol/ext-apps` 2.x needs zod ^4.2 and SDK ^2.0, and the repo itself has no supported host beyond `examples/basic-host` (it does ship an `app-bridge` entry point to study). The wire protocol is the same across 1.x and 2.x. A zod-3-compatible 1.x ext-apps release was recalled, not verified. Decide at build time; the wire protocol is identical.
- **Owner can then:** use a hosted dashboard, form, chart or picker from an MCP server inside the Bot's chat and the Stage panel, click in it, and have the Bot see the result, instead of reading a text fallback.
- **Verify:** live. Run the official `@modelcontextprotocol/ext-apps` example servers locally (they are small stdio or HTTP servers), connect Tabs to one on a throwaway port and data root, check that the view renders, the bridge answers, an app tool call raises a gate card, and an undeclared domain is blocked. Headless Electron e2e per CLAUDE.md. Frame behaviour in the packaged app and a real Claude or ChatGPT-targeted app stays unverified.
- **Risks (all must be covered by tests):** a same-origin frame would reach the owner's local API with the owner token (never allow it); CSP loosening; view-initiated calls to other servers or app-only tools; prompt injection through `ui/message`; popups and navigation (block `window.open` and `will-navigate`); link schemes other than http and https; oversized HTML and message floods.
- **Follow-up (MCPAPPS-2, M, later):** for Claude Code and Codex sessions, serve the same frame from the SDK's `readMcpResource` and a raw `mcp_call` control request, as T3 does (Tabs' SDK 0.3.307 is said to expose `readMcpResource`: recalled, not verified; `mcpServerStatus` is already used in `claude-code/caps.ts`). Medium value for the "T3 orchestration" goal, and it depends on MCPAPPS-1, so later.

---

## 3. AG-UI

- **What it is:** an event stream between an agent backend and a frontend: `POST` one `RunAgentInput`, receive SSE of 31 typed events (run lifecycle, text, tool calls, reasoning, state, activity, subagents) to a terminal event. Spec 1.0 frozen 2026-09-17, SDKs `@ag-ui/core|client|encoder|proto` 1.0.5, MIT. It is a transport for UI, not a UI format (it carries A2UI and MCP Apps as activity events). No resumption: a dropped stream is a truncated run and a retry is a new run.
- **Who speaks it:** CopilotKit, LangGraph, Mastra, Google ADK, Microsoft Agent Framework, Strands, a community Claude Agent SDK package, and OpenBot (a client with "Connect a custom agent"). T3 Code does not.

### 3a. AG-UI producer: expose each Bot as an AG-UI agent (later)

- **Mapping is clean.** Tabs already has the ingredients:
  - `RUN_STARTED` and `RUN_FINISHED`/`RUN_ERROR`: bracket one `loop.sendPrompt`, finishing from the `turnEnd` hook (`plugins/types.ts`) or the `activity` channel's `line: null`.
  - `TEXT_MESSAGE_*`: `assistant_text` entry updates with `streaming: true` (the Hub already emits per-entry deltas, `sseDelta.ts`).
  - `TOOL_CALL_START|ARGS|END|RESULT`: `tool_call` entries and the `toolinput` channel.
  - `REASONING_*`: `thinking` entries.
  - `MESSAGES_SNAPSHOT`: `Transcript.page`.
  - `STATE_SNAPSHOT`: nothing useful (Bot state is server-owned); omit.
  - `ACTIVITY_SNAPSHOT`: plan, approval and widget entries; later MCP Apps.
- **Mismatches to design around:** AG-UI is client-owned history (the client sends all messages every run) while Tabs owns the transcript, so the plugin uses `threadId` as the Bot chat and takes only the newest `user` message from `messages`. Frontend tools (`RunAgentInput.tools`) are not honoured in v1: advertise `tools: {clientProvided: false}` in a capabilities route and ignore them rather than letting a stranger's frontend register tools. Approvals: do not end the run with an `interrupt` outcome; keep the stream open and emit a `CUSTOM` event `boathouse:approval` (name vendor-prefixed, per spec) so the owner resolves it on a Tabs device; a `resume` entry that claims to approve is ignored.
- **Build (M-L):** new plugin `plugins/agui` with `publicRoutes` (own token check, like `/mcp`): `POST /agui/:botId` (SSE; refuse non-loopback, any `Origin`, wrong `Host`; token minted in Settings like outside agents, hash only; per-token rate limit; scope: which Bots, send as untrusted participant, tainted like outside agents). Use `@ag-ui/core` types and `@ag-ui/encoder` (zod is already a dependency, version range ok). Emit `protocolVersion: "1.0"` in `RUN_STARTED`. Omit `null`s. Close everything before `RUN_FINISHED`. Keep the plugin free of core edits: if the plugin needs the entry stream per run, add a generic hook (a per-run entry subscription) instead of reaching into `http.ts`.
- **Owner can then (after building):** point CopilotKit apps, the AG-UI terminal client or OpenBot at a Bot and chat with it from there, with tool cards and streaming; script a Bot from a web page they wrote. They cannot do that today because Tabs' own SSE format is private. They cannot gain Bot capability from this.
- **Verified today:** the 1.0 JSON Schema has `protocolVersion` on `RUN_STARTED`, and `RUN_FINISHED.outcome` is `success`, `interrupt` or `cancelled`. The concepts pages lag the schema (they list only success and interrupt); trust the schema. Native interrupt and resume (`resume[].status` `resolved` or `cancelled`) exist; the CUSTOM approval event above is still the safer choice because a resume entry is client-supplied.
- **Why later:** no named frontend, the owner has desktop and iOS clients, and an HTTP surface onto Bots is an attack surface (a local page can POST to localhost without Origin and token checks; DNS rebinding). Build when a concrete consumer exists. The same need can be met cheaper by 4a (Bots on `/mcp`) for terminal agents.
- **Verify:** live. A 20-line script with `@ag-ui/client` `HttpAgent` against the plugin on a throwaway port, the spec's sequencing rules asserted with the JSON Schema (`https://docs.ag-ui.com/spec/1.0/schema.json`) in a test. Cancellation is `RUN_FINISHED` with `outcome: cancelled`; the HTTP binding defines no cancel request, so Stop stays in the Tabs UI.
- **Security:** loopback only, owner-minted token, Origin and Host checks, approvals only via the gate, never expose `forwardedProps` handling (middleware interprets it), no secrets in state, treat every client field as untrusted.

### 3b. AG-UI consumer: external AG-UI agents as Bots or crew members (skip)

- A Bot "backed by" a remote LangGraph or Mastra agent would need a new Bot kind, its own tool and approval story (the remote agent's frontend tools would call Tabs tools), SSRF-safe URL handling, and a trust model for a stranger's agent in a crew. The owner's agents are Tabs Bots and the four coding engines. Skip. If it is ever needed, the cheap route is A2A or MCP, not AG-UI.

### 3c. AG-UI middleware bridges (MCP Apps, A2UI, A2A)

Not needed: Tabs hosts MCP directly (section 2). Unestablished: the exact A2UI `activityType` string and the A2A middleware's names.

---

## 4. MCP server side: Bots on `/mcp` (later)

- **Today:** `/mcp` exposes coding-session tools only to owner-minted outside agents.
- **Idea:** let a Claude Code, Codex or Cursor session in a terminal, or any MCP client, call Bots: `list_bots`, `message_bot` (reuse the `botmsg.ts` exchange with hop and taint rules), `bot_status`. Add it through a generic hook so `outside.ts` stays free of Bot knowledge (for example `outsideTools` on `PluginManifest`, implemented by the `agents` plugin). The token scope gains "Bots it may message". Replies come back wrapped as untrusted text; the Bot's own approvals still go to the owner.
- **Owner can then:** from a terminal agent, ask a specific Bot for research or a browser task and get the answer back, the mirror of what Bots do to coding sessions today. This is the cheap, MCP-native substitute for "expose every Bot to other agents" that AG-UI or A2A would have given.
- **Why later:** no named workflow yet; M effort. Trigger: the owner wants a terminal agent to hand work to a Bot.
- **Verify:** live with an MCP client from the SDK. **Risks:** same as outside agents (loopback, hash-only tokens, rate limit, untrusted participant); plus loops between Bots and coding agents (hop caps already in `botmsg`).
- **Not recommended:** OAuth plus a public tunnel to serve ChatGPT or Claude.ai (what T3 Connect does). It makes Tabs an internet service; revisit only with a real need and a reviewed tunnel design.

---

## 5. A2A (Agent2Agent)

- **What:** spec 1.0 (2026-03-12; v1.0.1 bug fixes), Linux Foundation project (Agentic AI Foundation since 2026-08-27). Discovery by Agent Card at `/.well-known/agent-card.json`; JSON-RPC, REST and gRPC bindings; `SendMessage`, `SendStreamingMessage`, `GetTask`, `CancelTask`, `ListTasks`; tasks with states including `TASK_STATE_INPUT_REQUIRED` and `TASK_STATE_AUTH_REQUIRED` (wire names carry the `TASK_STATE_` prefix); `A2A-Version: 1.0` on every request (missing means 0.3). SDK `@a2a-js/sdk` 1.3.0 (Node >= 20, Express and gRPC adapters only; Tabs is Hono).
- **Reality check:** adoption is enterprise and cloud platforms (Azure AI Foundry, Copilot Studio, Bedrock AgentCore). No coding-agent CLI or desktop app Tabs drives speaks it; T3 Code has no A2A. The IBM "ACP" folded into A2A is a different protocol from the Agent Client Protocol.
- **A2A client (later, M):** a Bot tool `a2a_ask` in a new plugin `plugins/a2a`: owner adds an agent by card URL (selection by name afterwards), the plugin fetches the card with SSRF checks, speaks `JSONRPC` with `A2A-Version: 1.0`, handles `INPUT_REQUIRED` as an ask card to the owner, and treats every reply, artifact and card field as untrusted content (it is a prompt-injection path into a Bot that has a browser, a computer and coding sessions). Gate each call like a web fetch. Owner could then delegate to a hosted enterprise agent they have an account with. Today there is nothing to point it at. Trigger: the owner names a remote A2A agent. Verify live with `@a2a-js/sdk`'s own sample server on loopback.
- **A2A server (skip):** the spec requires authenticated, HTTPS access; that means a tunnel and an internet-facing agent, with a task store, caller identity, scoped task lists and push-notification SSRF defenses. For one owner with their own clients that is cost without a user. If needed, 4a covers local agents.
- **A2UI over A2A:** recalled, not verified (the extensions page returned 404).

---

## 6. Agent UI formats

| Format | Decision |
|---|---|
| MCP Apps | build now (section 2) |
| MCP-UI | its packages now emit MCP Apps: nothing separate; accept legacy `text/html` read-only only if a real server needs it |
| OpenAI Apps SDK | MCP Apps plus two aliases (`openai/outputTemplate`, `openai/toolInvocation/*` as status text); do not emulate `window.openai` |
| A2UI v1.0 | skip a renderer. It is declarative JSON with a native catalog, a good design, but a Bot's own UI is already BUI/genui, and an A2UI surface inside an MCP App works with the section 2 host. Revisit only if A2A or AG-UI agents the owner uses emit A2UI |
| Open-JSON-UI | skip: no primary specification found |
| BUI / OpenUI Lang (Tabs' own) | keep for first-party Bot output |

---

## 7. Coding-agent protocols

### ACP, Agent Client Protocol: client (later), agent (skip)

- **What:** JSON-RPC over stdio between a client and a coding agent subprocess; v1 stable (schema 1.39.0), v2 in Preview since 2026-11-20 (breaking: `session/prompt` returns a message id and completion arrives as state updates; `fs/*`, `terminal/*` and `session/load` removed). The ACP Registry lists about 30 agents. T3 builds its long tail on it with v2 preview and v1 fallback.
- **Tabs:** built an ACP engine and cut it deliberately. `docs/t3-parity.md` section 1: ACP cannot force an agent to ask, so Ask-first, Review and Act mean less on ACP agents; T3 itself keeps Claude, Codex, OpenCode and Cursor native and answers ACP permissions by thread mode.
- **Decision:** the four engines the owner named (Claude Code, Codex, Cursor, Grok) are already native, which is stronger than ACP. ACP adds Gemini CLI, Copilot, Kiro, OpenCode, Pi and the rest. Later, as a new `acp-engine` plugin on the `CodeEngine` interface (`claude-code/engines.ts`) registered like `codex-cli`, v1 first, v2 handlers beside it, with the weakness shown honestly: an ACP engine reports `enforcesAsk: false`, so every ACP session starts tainted-style (every shell asks the owner) and the start card says so. Registry installs only with exact-version `npx`/`uvx` and SHA-256 as T3 does. Effort L (the spike and engine existed; reuse). Verify: live against any ACP agent CLI on this Mac; Claude and Codex ACP adapters are available. Trigger: the owner wants an agent none of the four provides.
- **ACP agent (Tabs inside Zed or JetBrains):** skip. Nothing in the owner's request needs it.

---

## 8. Packaging and context formats

- **Agent Skills (`SKILL.md`):** Tabs is a host (`skills.ts`). Gaps relative to the client guide: scan `<project>/.agents/skills/` and `~/.agents/skills/` in addition to its own store, lenient loading, protect activated skills from compaction, trust-gate project skills. All S; none urgent; later.
- **Claude Code plugins and marketplaces:** Tabs imports one plugin's skills and remote MCP servers and refuses anything that runs a program. Right default. A marketplace browser (read `marketplace.json`, resolve `github`, `url`, `git-subdir`, relative sources, pin by `sha`, never run `command` sources) is M and gives discovery, later. Do not become a Claude Code plugin runtime: when a Bot starts a Claude Code session, Claude Code itself is the runtime. Verify live with a local `directory` marketplace.
- **AGENTS.md:** engines read it themselves; Bots in their own computer folders do not. Skip: little value, and its text is untrusted prompt content from whatever was cloned.
- **Open Responses, LangGraph Agent Protocol:** model-call API and a deprecated run API. Skip (Open Responses only as a model-provider adapter if a local runtime needs it).
- **Agentic Commerce, AP2, x402, Web Bot Auth:** skip. Bots do not move money unprompted; Web Bot Auth is an IETF draft, watch it for the Bot browser.

---

## Cross-cutting rules for every package

- Plugin first. New code lives in `packages/server/src/plugins/<id>/` and `packages/desktop/src/renderer/src/plugins/<id>/`; if core needs a hook, add a generic one. No protocol names in `http.ts`, `loop.ts`, `db.ts`, `prompt.ts`, `snapshot.ts`.
- Anything that exposes a Bot or session over a network protocol: loopback only, owner-minted token with hash-only storage, Origin refused, Host checked, per-token rate limit, caller recorded as an untrusted participant, tainted sessions, every side effect through `ctx.gate`, audit entries. Reuse `outside.ts`'s `refuse` pattern.
- Anything that consumes a remote server or agent: SSRF-safe fetch (reuse `plugins/web` checks), all returned text wrapped as untrusted, owner click for sign-in and URL steps, tokens sealed by `secrets.ts` and never in model context.
- UI from an untrusted server: sandboxed iframe, opaque origin, CSP from declared domains, bridge bound to the document, every callback gated.
- Tests per CLAUDE.md: a scoped spec at `packages/desktop/e2e/pr/<branch-slug>.spec.ts`, throwaway `PORT`, `BOATHOUSE_DATA_ROOT` and `--user-data-dir`; never port 4000 or `~/.boathouse`.

---

## Ordered work packages

1. **MCP-PROBE (S, build now).** One-day spike on the 2026-07-28 revision: SDK 2.x fallback behaviour, coexistence with zod 3, whether `claude` calls as a modern client. Output a go/no-go note and a trigger. Do first because it changes the shape of 2 and 3.
2. **MCP-OAUTH (M, build now).** Hosted MCP servers by URL and a click.
3. **MCP-ELICIT (M, build now).** Form and URL elicitation as chat cards; needed by hosted servers and by the later 2026 migration.
4. **MCPAPPS-1 (L, build now).** MCP Apps host for Bot MCP servers: capability, meta, `ui://` fetch, sandboxed frame, gated bridge, aliases. Largest single item; value is medium for one owner until a UI-capable server they use exists, so do it after OAuth.
5. **MCP-RESOURCES (S, later).** Bot MCP client reads resources and lists prompts as read-only tools, with list_changed handling; `resources/read` is built for MCP Apps anyway. Roots, sampling and logging stay skipped (deprecated in 2026-07-28).
6. **MCPAPPS-2 (M, later).** MCP Apps in Claude Code and Codex sessions via the Agent SDK.
7. **MCP-2026 (L, later).** Dual-era client and server, MRTR, `subscriptions/listen`; then Tasks and Skills over MCP (M each).
8. **OUTSIDE-BOTS (M, later).** Bots on `/mcp` through a generic outside-tools hook.
9. **AGUI-PRODUCER (M-L, later).** `plugins/agui`, per section 3a, when a concrete frontend exists.
10. **MARKETPLACE (M, later).** Claude Code marketplace browsing.
11. **ACP-CLIENT (L, later).** Long-tail coding agents, with the weaker approval story stated up front.
12. **A2A-CLIENT (M, later).** Only when a named remote A2A agent exists.

Skipped: AG-UI consumer, A2A server, A2UI renderer, Open-JSON-UI, ACP agent, AGENTS.md, Open Responses, LangGraph Agent Protocol, payments, Web Bot Auth, MCP Registry, Server Cards, Events.

## What the owner can do after the build-now items that they cannot do today

- Connect hosted MCP servers (Linear, Notion, GitHub and others) with a sign-in click instead of pasting a token, and revoke them.
- Have an MCP server ask a question or send them to a sign-in or payment page mid-task, answered in chat and kept out of the model's sight.
- Use an MCP server's own interactive view (dashboard, form, picker, chart) inside a Bot's chat, with every click that calls a tool going through the same approval card as any other action. T3 Code can already do this; Tabs cannot.
- Know, from the spike, how long the current MCP client keeps working and what the migration costs.

## Unverified or open

- `@modelcontextprotocol/client` 2.x legacy fallback and the zod 3 versus 4 constraint (spike item).
- Whether the `claude` binary, Codex and Cursor call MCP servers as modern clients today.
- Exact `activityType` for A2UI and the A2A middleware names (AG-UI brief).
- Open-JSON-UI has no primary spec.
- Everything marked [R] or [VS] in the briefs. Re-check exact field names against each spec's schema before hard-coding.
- No code was run and nothing was installed for this report; the live-verification claims are plans, not results.


## Verification (2026-12-19, adversarial pass)

Checked against primary sources fetched today (MCP 2026-07-28 changelog, authorization, client-registration and elicitation pages; MCP extensions overview; ext-apps repo and the MCP Apps 2026-01-26 spec; AG-UI events and interrupts pages and the 1.0 JSON Schema; A2A spec page; TypeScript SDK repo; the published `@modelcontextprotocol/sdk@1.32.1` files `types.js` and `client/auth.js`) and against the code at `wt-graph` (read only).

Changed (16):
1. OAuth: DCR is deprecated in 2026-07-28 and CIMD needs a client-hosted HTTPS metadata URL Tabs does not have; order is now pre-registered, DCR (native), then CIMD when the owner publishes a URL.
2. OAuth: SDK 1.32.1 lacks `iss` validation, `application_type` and `insufficient_scope` step-up (it has `resource` and CIMD); Tabs writes those, with the exact `iss` table.
3. OAuth risks added: PRM `resource` and AS `issuer` mismatch, redirect and DNS-rebinding on discovery fetches, refresh-token rotation and deletion, loopback bind.
4. Elicitation "today": coding sessions already have `claude-code/elicit.ts` and `ElicitCard.tsx`; reuse them.
5. Elicitation: era differences (`elicitationId` and complete notification removed in 2026-07-28, MRTR) and "prerequisite" softened to a UI prerequisite.
6. Elicitation value in the summary table aligned to medium.
7. MCP Apps: default CSP was incomplete (spec default includes `script-src` and `style-src` `'unsafe-inline'`, data: images).
8. MCP Apps: method names corrected (`ui/notifications/size-changed`, `tool-input|result|cancelled` under `ui/notifications/`, `ui/resource-teardown` is a request); `ui/download-file` is not in the 2026-01-26 spec.
9. MCP Apps: desktop `plugins/mcp` folder does not exist; widget data is capped at 16 KB so HTML stays server-side; opaque-origin frames cannot authenticate to a bearer route (use `srcdoc` or a one-time token); ext-apps facts (zod ^4.2, SDK ^2, no supported host besides the basic-host example).
10. MCP Apps value high to medium, ordered after OAuth.
11. MCP-PROBE: SDK v2 is stable since 2026-07-27 and v1.x fixes run at least six months, so a concrete decision date of about 2027-01-27; zod ^4.2 is confirmed only for ext-apps.
12. MCP-2026 facts expanded (ping removed, `resultType` required, Tasks as Beta extension, DCR deprecated).
13. AG-UI: value and effort made consistent (low, L); "cheap" wording removed; schema facts confirmed (see section 3a).
14. A2A task state wire names carry `TASK_STATE_`.
15. New package MCP-RESOURCES (S, later): resources and prompts were listed as missing but had no package.
16. MCPAPPS-2 "today": `mcpServerStatus` is already used; `readMcpResource` use is unverified.

Confirmed unchanged: MCP SDK pin 1.32.1 with `LATEST_PROTOCOL_VERSION` 2025-11-25 (`types.js`); zod 3.25.76; `Client({...}, {})` at `servers.ts:87` and bearer at `:353`; `ClientCapabilities.extensions` exists in 1.32.1; MCP Apps 2026-01-26 is Stable with MIME `text/html;profile=mcp-app` and `io.modelcontextprotocol/ui`; AG-UI 31 active events, `protocolVersion` on `RUN_STARTED`, `cancelled` outcome in the schema; A2A `/.well-known/agent-card.json`, `A2A-Version`, JSONRPC/gRPC/REST bindings, `@a2a-js/sdk` Express and gRPC adapters; `outside.ts` has no Bot tools; no OAuth for MCP in `plugins/mcp` (Google's PKCE code in `plugins/google/client.ts` is a loopback-listener pattern to reuse).

Could not verify (recalled, not verified): `@ag-ui/*` 1.0.5 on npm and the 2026-09-17 freeze date (a secondary source says 1.0.0 published that day); A2A 1.0 date 2026-03-12 and v1.0.1; `@a2a-js/sdk` 1.3.0 and Node >= 20; ACP v2 Preview date 2026-11-20, "about 30 registry agents" and schema 1.39.0 (v2 Preview itself and the `session/prompt` lifecycle change are confirmed); `@modelcontextprotocol/client` 2.6.0 and its legacy `initialize` fallback; whether Claude Code, Codex or Cursor are modern MCP clients; `readMcpResource` and `mcp_call` in Agent SDK 0.3.307 (no node_modules to read); the T3 Code file claims in the T3 table (refs not re-read); Claude Code marketplace details. No code was run and nothing was installed.
