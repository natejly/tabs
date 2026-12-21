# Agent-driven UI standards: MCP Apps, MCP-UI, OpenAI Apps SDK, A2UI, Open-JSON-UI

Research date: 2026-12-19. Web access: full (primary sources reached for everything except Open-JSON-UI, which has no primary spec I could find).

Legend: **[V]** = read in a primary source today (spec site, official repo, npm registry, or local source/dependency). **[V-2nd]** = read today, but in a secondary source (vendor docs describing someone else's spec). **[R]** = recalled from training, not verified today. **[I]** = my inference or recommendation, not a sourced fact.

## Bottom line

- **Support MCP Apps first, as a host.** It is the one standard that is an official MCP extension, is stable, and is implemented by ChatGPT, Claude, VS Code Copilot, Goose and others [V]. One host implementation also covers MCP-UI servers (the `@mcp-ui/*` packages now emit MCP Apps [V]), OpenAI Apps SDK apps written against the shared fields [V], and A2UI surfaces shipped inside an MCP App (the A2UI guide says the host "needs nothing beyond MCP Apps support") [V].
- **Keep Tabs' own declarative UI (BUI, built on OpenUI Lang) for first-party Bot output.** Do not replace it with A2UI. Add an A2UI renderer only when Tabs talks to remote agents (A2A) that emit A2UI [I].
- **AG-UI is not a UI format.** Its docs say "AG-UI is not a generative UI specification" [V]. It is the agent-to-frontend event stream that can carry these formats. It matters only if Tabs exposes Bots to third-party frontends or consumes third-party AG-UI agents.
- **Skip Open-JSON-UI.** No primary specification was reachable today; it exists only as a line in AG-UI/CopilotKit docs [V-2nd].
- **Tabs today declares no MCP extensions.** `packages/server/src/plugins/mcp/servers.ts:87` creates `new Client({ name: 'boathouse', version: '1.0.0' }, {})` with empty capabilities, so UI-capable servers fall back to text [V, local].

## Landscape at a glance

| Standard | Kind | Wire format | Status today | Who |
|---|---|---|---|---|
| MCP Apps | HTML in sandboxed iframe + JSON-RPC over postMessage | `ui://` resource, `text/html;profile=mcp-app` | Stable `2026-01-26`; draft in development [V] | Official MCP extension `io.modelcontextprotocol/ui` (SEP-1865) [V] |
| MCP-UI | SDK (was its own spec) | Same as MCP Apps; legacy `UIResource` types | `@mcp-ui/client` 7.1.1 [V] | MCP-UI-Org (community; AG-UI docs credit "Microsoft + Shopify" [V-2nd]) |
| OpenAI Apps SDK | MCP Apps + ChatGPT extras | Same as MCP Apps + `openai/*` meta + `window.openai` | Live in ChatGPT [V] | OpenAI |
| A2UI | Declarative JSON, native rendering | JSON messages (`createSurface`…), `application/a2ui+json` | v1.0 current [V] | a2ui-project (Google origin [V-2nd]) |
| Open-JSON-UI | Declarative JSON | Unknown (no primary spec) | Unclear | "OpenAI" per AG-UI docs [V-2nd] |
| AG-UI | Transport (agent ↔ frontend events) | Event stream; activities carry UI payloads | Spec 1.0 current, 1.1 draft [V] | ag-ui-protocol / CopilotKit [R] |

---

## 1. MCP Apps

**What it is.** An official MCP extension that lets a tool point at an HTML page the server provides, which the host renders in a sandboxed iframe next to the tool call. The page (the "View") talks to the host with JSON-RPC 2.0 over `postMessage`, and through the host can call the server's tools, post a chat message, or update model context.

### Versions and dates

- SEP-1865, "MCP Apps: Interactive User Interfaces for MCP", Extensions track, created 2025-11-21 [V].
- Stable spec version string: `2026-01-26` (`specification/2026-01-26/apps.mdx`). A `draft` spec is in development [V].
- npm `@modelcontextprotocol/ext-apps`: `latest` 2.2.0, `release-2.0` 2.0.3 [V]. Releases: v1.7.5 2026-07-23, v2.0.0 2026-09-08, v2.1.0 2026-11-10, v2.2.0 2026-12-16 [V]. 1.0.0 was published about 2026-01-26 (inferred from a registry stamp, not a stated date) [I].
- 2.0.0 moved to the MCP TypeScript SDK 2.0 split packages (`@modelcontextprotocol/client`, `/server`, `/node`, `/express`, all `^2.0.0`), needs Node 20+ and zod `^4.2`. The wire protocol is unchanged between ext-apps 1.x and 2.x; 1.x and 2.x hosts and Views interoperate [V].
- Core MCP context: the current MCP protocol revision is `2026-07-28` (stateless; `server/discover`; capabilities travel per request in `_meta`) [V]. Tabs' installed `@modelcontextprotocol/sdk` 1.32.1 has `LATEST_PROTOCOL_VERSION = '2025-11-25'` and supports `capabilities.extensions` on both client and server [V, local].

### Wire facts

Negotiation
- Extension id: `io.modelcontextprotocol/ui` [V].
- Handshake revisions (2025-11-25 and earlier): the client advertises `capabilities.extensions["io.modelcontextprotocol/ui"] = { "mimeTypes": ["text/html;profile=mcp-app"] }` in `initialize`. `mimeTypes` is required [V].
- Revision 2026-07-28: the client declares `extensions` inside `io.modelcontextprotocol/clientCapabilities` in each request's `_meta`, and reads the server's `extensions` from `server/discover` [V].
- Servers SHOULD check the capability before registering UI tools, and tools MUST still return a meaningful `content` array as a text fallback [V].

Tool to UI link
- Tool definition: `_meta.ui.resourceUri = "ui://…"`. The flat `_meta["ui/resourceUri"]` is deprecated [V]. T3 Code reads both [V, local].
- `_meta.ui.visibility`: array of `"model"` and/or `"app"`, default `["model","app"]`. The host MUST NOT expose a tool to the model when `"model"` is missing, and MUST reject an app's `tools/call` for a tool without `"app"`. Cross-server calls to app-only tools are always blocked [V].
- Draft only: `_meta.ui.entrypoints` (`[{ "type": "global" }]` or `"thread"`; opened with `{}` arguments, only on a user action in the host's UI) [V].

UI resource
- URI MUST start with `ui://`. `mimeType` MUST be `text/html;profile=mcp-app`. Content is a valid HTML5 document in `text` or base64 `blob`. HTML is the only content type defined [V].
- The host MUST fetch it with `resources/read`, and MAY prefetch and cache. Servers MAY leave UI resources out of `resources/list` [V].
- Resource `_meta.ui`: `csp` (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`), `permissions` (`camera`, `microphone`, `geolocation`, `clipboardWrite`, each an empty object), `domain`, `prefersBorder` [V]. Draft adds `preferredDisplayMode` [V].

View ↔ host protocol (JSON-RPC 2.0 over `postMessage`)
- View → host requests: `ui/initialize`, `ui/open-link` `{url}`, `ui/message` `{role:"user", content}`, `ui/request-display-mode` `{mode}`, `ui/update-model-context` `{content?, structuredContent?}` (each call overwrites the last), plus standard `tools/call`, `resources/read`, `ping`, and `notifications/message` for logging [V].
- View → host notifications: `ui/notifications/initialized`, `ui/notifications/size-changed` `{width,height}` [V].
- Host → View notifications: `ui/notifications/tool-input` (complete arguments, at most once), `ui/notifications/tool-input-partial` (zero or more, before `tool-input`), `ui/notifications/tool-result` (a `CallToolResult`), `ui/notifications/tool-cancelled`, `ui/notifications/host-context-changed` (partial `HostContext`) [V].
- Host → View request: `ui/resource-teardown` (has an id; host SHOULD wait for the reply before removing the iframe) [V].
- Reserved for the double-iframe proxy: `ui/notifications/sandbox-proxy-ready`, `ui/notifications/sandbox-resource-ready` [V].
- Draft additions: `ui/download-file` `{contents:[resource|resource_link]}`, `ui/set-view-state` `{state|null}` with `hostContext.viewState`, `ui/notifications/request-teardown`, app-provided tools (host calls `tools/list`/`tools/call` on the View), WebMCP (`document.modelContext`) interop, `sampling/createMessage` [V]. T3 Code already implements `ui/download-file` and `request-teardown` [V, local].
- Order: View sends `ui/initialize` → host replies → View sends `ui/notifications/initialized` → host sends `tool-input` → host sends `tool-result` or `tool-cancelled`. "The Host MUST NOT send any request or notification to the View before it receives an `initialized` notification" [V].
- `ui/initialize` result: `protocolVersion`, `hostInfo {name, version}`, `hostCapabilities`, `hostContext` [V]. T3 Code answers with `protocolVersion: "2026-01-26"` and capabilities `openLinks`, `serverTools`, `serverResources`, `logging`, `message {text}`, `updateModelContext {text, structuredContent}`, `downloadFile`, `sandbox {csp, permissions}` [V, local].
- `hostContext` fields: `toolInfo`, `theme` (`light`|`dark`), `styles.variables` (standard `--color-*`, `--font-*` … keys) and `styles.css.fonts`, `displayMode`, `availableDisplayModes`, `containerDimensions`, `locale`, `timeZone`, `userAgent`, `platform` (`web`|`desktop`|`mobile`), `deviceCapabilities`, `safeAreaInsets` [V].
- Display modes: `inline` (default), `fullscreen`, `pip`. The host returns the resulting mode and SHOULD return the current one when the request is unavailable [V].
- Trap: the spec text shows `ui/message` `content` as a single block, but the SDK sends an array. T3 Code accepts both [V, local comment in `host.ts`].

### Security model

- "All View content MUST be rendered in sandboxed iframes with restricted permissions" [V].
- Web hosts MUST put the View in an iframe on a different origin from the host. The stable spec requires a sandbox proxy (double iframe) with `allow-scripts allow-same-origin` on that separate origin [V]. The draft (ext-apps 2.1.0 notes: "drops the double sandboxed iframe requirement") allows three shapes: double iframe, a single sandboxed iframe with a shim that navigates to a `blob:` URL, or a host-served cross-origin endpoint with CSP headers. The document must be served by something the host controls, never by the MCP server [V].
- CSP: the host MUST build the policy from the declared domains and MUST NOT allow undeclared ones ("No Loosening"). Default when `csp` is omitted: `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'`. `object-src 'none'` always. Wildcard subdomains only in `resourceDomains` [V].
- Callbacks the UI may make: only the methods above. For non-`ui/` methods the host MAY forward, block, or require user approval. Hosts MUST validate View messages and SHOULD log View-initiated calls [V].
- Draft: saved view state must not be added to model context or sent to the server; app tool registrations must not persist across sessions; hosts should confirm app tools without `readOnlyHint: true` [V].

### SDKs

- `@modelcontextprotocol/ext-apps` (View: `App`, `PostMessageTransport`), `/react`, `/app-bridge` (host side), `/server` (register tools/resources) [V].
- `@mcp-ui/client` (`AppRenderer` React component) is named by the MCP docs as one of two ways to build a host; the other is App Bridge [V].
- A hand-rolled host is realistic: T3 Code depends on neither package and implements the host in about 580 lines (`packages/client-runtime/src/mcpApps/host.ts`) plus 320 lines of shared CSP and validation helpers [V, local].

### Adoption

- MCP docs list: Claude, Claude Desktop, VS Code GitHub Copilot, Microsoft 365 Copilot, Goose, Postman, MCPJam, Archestra.AI [V]. The ext-apps README adds ChatGPT, mcp-use, Alpic Playground [V]. Client matrix shows Kiro and Cherry Studio as partial [V].
- OpenAI: "ChatGPT implements the open MCP Apps standard" [V].
- T3 Code renders MCP Apps on web, desktop and mobile for Codex and Claude Code 2.1.301+ [V, local docs].

### Minimum correct implementation

Host (what Tabs would build)
1. Advertise `extensions["io.modelcontextprotocol/ui"] = { mimeTypes: ["text/html;profile=mcp-app"] }` on the MCP client.
2. On `tools/list`, read `_meta.ui.resourceUri` (and the deprecated flat key); hide tools whose `visibility` lacks `"model"` from the model.
3. When such a tool is called, `resources/read` the `ui://` URI from the same server; require the exact MIME type; cap the size (T3 uses 5 MB).
4. Serve the HTML from a host-controlled origin that is not the app's own origin, inside a sandboxed iframe, with a CSP built from `_meta.ui.csp` (restrictive default otherwise) and an `allow` attribute built from `permissions`.
5. Implement `ui/initialize`, wait for `ui/notifications/initialized`, then send `tool-input` and `tool-result` (or `tool-cancelled`).
6. Handle `tools/call` (same server only, `"app"` visibility only, through the normal approval gate), `resources/read`, `ui/open-link` (http/https only), `ui/message`, `ui/update-model-context`, `ui/request-display-mode`, `ping`, `size-changed`.
7. Send `ui/resource-teardown` before removing the frame; reply `-32601` to unknown methods.

Server (if Tabs or a Tabs plugin ships an app)
1. Register a `ui://` resource with `text/html;profile=mcp-app` and a single-file HTML bundle.
2. Put `_meta.ui.resourceUri` on the tool; declare `csp` and `permissions` on the resource.
3. Always return useful `content` text; put UI-only data in `structuredContent` / `_meta`.
4. Check the client capability first and degrade to text.

View
1. Send `ui/initialize` with `appCapabilities`, then `ui/notifications/initialized`.
2. Render from `tool-input` / `tool-result`; merge `host-context-changed`.
3. Report `size-changed`; answer `ui/resource-teardown`.
4. Feature-detect host capabilities; never assume a permission is granted.

---

## 2. MCP-UI

**What it is.** The community project that pioneered UI over MCP, now an SDK that implements MCP Apps. Its README says "The `@mcp-ui/*` packages implement the MCP Apps standard" and calls `@mcp-ui/client` "the recommended SDK for MCP Apps Hosts" [V].

- Packages: `@mcp-ui/client` (latest 7.1.1 [V]), `@mcp-ui/server`, Ruby gem `mcp_ui_server`, PyPI `mcp-ui-server` [V]. Repo: `MCP-UI-Org/mcp-ui` (the ext-apps README still links the older `idosal/mcp-ui`) [V].
- Wire format now: an embedded resource `{ type: "resource", resource: { uri: "ui://…", mimeType: "text/html;profile=mcp-app", text | blob } }` [V].
- Client components: `AppRenderer` for MCP Apps hosts (props include `client`, `toolName`, `sandbox`, `toolInput`, `toolResult`, `onOpenLink`, `onMessage`); `UIResourceRenderer` for legacy hosts (`resource`, `onUIAction`) [V].
- Legacy protocol: the iframe posts actions to `window.parent` with types `tool`, `prompt`, `link`, `notify`, `intent` [V]. Legacy MIME types were `text/html`, `text/uri-list` (external URL) and `application/vnd.mcp-ui.remote-dom` [R].
- Hosts: MCP Apps hosts listed are Claude, VS Code, Postman, Goose, MCPJam, LibreChat, mcp-use, Smithery; legacy hosts include Nanobot, fast-agent; ChatGPT needs the Apps SDK adapter [V].
- Security: sandboxed iframe for all content types [V].
- For Tabs: nothing separate to implement. Supporting MCP Apps covers current MCP-UI servers. Legacy `UIResource` actions are optional and fading [I].

Checklist: host = MCP Apps host (optionally render legacy `text/html` resources read-only). Server = use `@mcp-ui/server` or ext-apps `/server`; both emit the same thing.

---

## 3. OpenAI Apps SDK

**What it is.** OpenAI's kit for building apps that run inside ChatGPT: an MCP server plus an HTML widget. It now sits on MCP Apps, with ChatGPT-only extras layered on top.

- Positioning: "ChatGPT implements the open MCP Apps standard"; "use `window.openai` only for capabilities that the shared specification does not cover" [V].
- Standard keys it uses: `_meta.ui.resourceUri`, `_meta.ui.visibility`, `_meta.ui.csp`, `_meta.ui.domain`, `_meta.ui.prefersBorder`, MIME `text/html;profile=mcp-app` [V].
- ChatGPT aliases: `_meta["openai/outputTemplate"]` = `ui.resourceUri`; `window.openai.toolInput` = `ui/notifications/tool-input`; `toolOutput` = `tool-result`; `callTool` = `tools/call`; `sendFollowUpMessage` = `ui/message` [V].
- ChatGPT-only: `openai/widgetAccessible`, `openai/visibility`, `openai/toolInvocation/invoking|invoked` (≤ 64 chars), `openai/fileParams`, `openai/widgetCSP` (`connect_domains`, `resource_domains`, `frame_domains`, `redirect_domains`), `openai/widgetDomain`, `openai/widgetDescription`; `window.openai.requestCheckout`, `uploadFile`, `selectFiles`, `getFileDownloadUrl`, `requestModal`, `widgetState`/`setWidgetState`, `openExternal`; event `openai:set_globals` [V].
- Tool results: `structuredContent` and `content` go to both model and widget; `_meta` goes only to the widget [V].
- Legacy MIME `text/html+skybridge` no longer appears in the reference [V that it is absent; R that it existed]. Apps SDK launched October 2025 [R].
- The ext-apps repo ships a `migrate-oai-app` skill to convert an OpenAI app to MCP Apps [V].
- For Tabs: implement MCP Apps; optionally accept `openai/outputTemplate` as an alias and show `openai/toolInvocation/*` strings as status text. Do not emulate `window.openai` [I].

Checklist: host = MCP Apps host + (optional) the two aliases above. Server = write to the shared fields, feature-detect ChatGPT extras.

---

## 4. A2UI

**What it is.** A declarative generative-UI protocol: the agent streams JSON that names components from a catalog the client already has, and the client draws them with its own native widgets. No code crosses the wire, so the UI looks like the host app and cannot run scripts.

### Versions and dates

- v1.0 is current (spec page: created 2026-06-08, last updated 2026-12-15); v0.9.1 and v0.9 are "previous"; v0.8 is deprecated (`specification/versions.json`) [V].
- Repo `a2ui-project/a2ui`, Apache-2.0, about 19.9k stars [V]. Google origin per AG-UI docs [V-2nd]; first public release December 2025 at v0.8 under `google/A2UI` [R].

### Wire facts (v1.0)

- Each message is one JSON object with `"version": "1.0"` and exactly one operation key [V].
- Agent → renderer: `createSurface` (`surfaceId`, optional `catalogId`, `sendDataModel`, `components`, `dataModel`, `metadata`), `updateComponents` (`surfaceId`, flat `components` list), `updateDataModel` (`surfaceId`, `path` JSON Pointer default `/`, `value`; `null` deletes), `deleteSurface`, `callRendererFunction`, `agentFunctionResponse` [V].
- Renderer → agent: `action` (`name`, `surfaceId`, `sourceComponentId`, `timestamp`, `context`), `callAgentFunction`, `rendererFunctionResponse`, `error` [V].
- Components are a flat adjacency list: each has `id` and `component`; containers reference children by id; a component with id `"root"` must exist before anything renders [V].
- Data binding: `{"@path": "/…"}` (RFC 6901); function calls `{"@call": "…", "args": {…}}` [V].
- Basic catalog id: `https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`. A `catalogId` is an identifier, not a URL to fetch [V].
- Framing is the transport's job (JSONL lines, SSE events, WebSocket frames); delivery must be reliable and ordered [V].
- v0.9 → v1.0 renames: `callFunction` → `callRendererFunction`; new `callAgentFunction`, `agentFunctionResponse`, `rendererFunctionResponse`; `createSurface` lost `theme` and can carry initial `components`/`dataModel` [V]. v0.8 used `beginRendering`, `surfaceUpdate`, `dataModelUpdate`, `userAction` [R].

Example stream [V]:
```
{"version": "1.0", "createSurface":{"surfaceId":"contact_form_1","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}
{"version": "1.0", "updateDataModel":{"surfaceId":"contact_form_1","path":"/contact","value":{"firstName":"John"}}}
{"version": "1.0", "deleteSurface":{"surfaceId":"contact_form_1"}}
```
(The middle line is shortened from the spec's example.)

### Transport bindings

- A2A: extension URI `https://a2ui.org/a2a-extension/a2ui/v1.0`; A2UI travels as a `DataPart` with `metadata.mimeType = "application/a2ui+json"`; the renderer sends `message.metadata["a2uiRendererCapabilities"]` (keyed by version, with `supportedCatalogIds`) and optionally `a2uiRendererDataModel`; activation via the `X-A2A-Extensions` header [V].
- MCP: extension id `org.a2ui/ui`; `a2ui://` resources with MIME `application/a2ui+json`; tool `_meta["org.a2ui/ui"]` holds `resourceUri`, `mimeType`, `visibility`, `structuredContentSurfaceId`, `messages`; user input returns through reserved app-only tools `a2ui_action`, `a2ui_error`, `a2ui_call_function`, `a2ui_function_response`, which must be hidden from the model [V].
- MCP Apps: ship the A2UI runtime inside a `ui://` HTML bundle; tools return `application/a2ui+json` embedded resources; the host needs only MCP Apps [V].
- AG-UI: the v1.0 spec calls AG-UI the standard binding for agent-user interaction [V]. In CopilotKit's implementation the surface arrives as an AG-UI activity snapshot with `activityType: "a2ui-surface"` [V-2nd].

### Rendering, SDKs, security

- Renderers: React, Lit, Angular, Flutter, SwiftUI, Jetpack Compose; community Lynx, Svelte, Vue, Compose Multiplatform, Go TUI [V].
- Packages: `@a2ui/react` (0.17.1 [V]), `@a2ui/lit`, `@a2ui/angular`, `@a2ui/web_core`, `@a2ui/agent`, `@a2ui/catalog-mcp`; Dart `a2ui_flutter`, `a2ui_core`; Swift `A2UISwiftUI`; Python `a2ui-core`, `a2ui-agent-sdk`, `a2ui-a2a`, `a2ui-adk` [V].
- Security: only catalog components can be placed; messages carry no executable code, functions are referenced by name; agents can call only `agentOnly` / `rendererOrAgent` functions; functions needing user activation must be `rendererOnly`; with `sendDataModel` the data model goes only to the agent that created the surface and only on a user action; renderers cap nesting depth (50 structural, 100 expression); surfaces are isolated per (UI session, MCP server) [V].

### Minimum correct implementation

Renderer (client)
1. Parse the message stream; buffer until a `root` component exists.
2. Keep one component map and one data model per `surfaceId`; apply `updateComponents` and `updateDataModel` by JSON Pointer.
3. Render only components from catalogs you advertise; ignore unknown ones safely.
4. Send `action` on user events; send `error` on validation failures, with a bound on error loops.
5. Advertise supported catalog ids through the transport's capability slot.

Agent (server)
1. Send A2UI only when the client advertised version and catalogs.
2. Emit `createSurface` first, then components and data; include a text fallback.
3. Treat incoming `action` context as untrusted input.

---

## 5. Open-JSON-UI

**What it is.** A name in AG-UI's docs for "an open standardization of OpenAI's internal declarative Generative UI schema" [V-2nd]. I could not find a specification, repository, or OpenAI page for it today.

- Sources that mention it: `docs.ag-ui.com/concepts/generative-ui-specs` and `docs.ag-ui.com/agentic-protocols` (name and one sentence only) [V-2nd]. The CopilotKit pages at URLs ending `/open-json-ui` served A2UI content when fetched today [V].
- A search summary described a payload with `type: "open-json-ui"` and `spec.components`; I could not confirm it against any page [not verified].
- Closest real OpenAI artifact: ChatKit widgets, a JSON tree of typed nodes (`Card`, `ListView`, `Title`, `Button` …) served by the backend and drawn by the ChatKit client, with actions via `onClickAction` / `onSubmitAction` and a client `onAction` callback [V]. Whether Open-JSON-UI is that schema is not stated anywhere I read.
- Wire format, security model, SDKs, version: unknown.
- For Tabs: do not build. Revisit only if a primary spec appears [I].

---

## 6. Others worth knowing

- **OpenUI Lang (Thesys)** — a compact text language for LLM-generated UI, parsed into a typed tree against a component library. Tabs already uses it: `packages/protocol` depends on `@openuidev/lang-core` 1.0.1 and `packages/protocol/src/bui/` mirrors its AST for conformance tests [V, local]. This is Tabs' existing first-party answer to the "declarative UI" half of the problem.
- **AG-UI draft "Generative User Interfaces"** — a draft proposal for a `generateUserInterface` tool (`description`, `data`, `output`) where a second model produces the UI in a swappable format. Status: draft [V].
- **WebMCP** — the MCP Apps draft treats a View's `document.modelContext` tools and `App.registerTool` as equivalent surfaces [V].
- **T3 Code "visual replies"** — agent-authored self-contained HTML rendered sandboxed, separate from MCP Apps [V, local docs]. Tabs has comparable previews already [R, from project memory].
- **Vercel `json-render`** — appeared in search results only; not read [not verified].

## 7. How they relate to each other and to AG-UI

- MCP Apps is the convergence point for the iframe family: MCP-UI's patterns shaped it and its packages now implement it; ChatGPT implements it and keeps `window.openai` as an optional layer [V].
- A2UI is the declarative family. It does not compete with MCP Apps so much as nest with it: A2UI can ride inside an MCP App, and an A2UI surface can embed an MCP App through a sandboxed `McpApp` component [V].
- AG-UI is a different layer. MCP connects agents to tools, A2A connects agents to agents, AG-UI connects agents to user-facing apps [V]. AG-UI "natively supports" A2UI, Open-JSON-UI and MCP-UI by carrying them [V]; the carrier is the activity event family (`ACTIVITY_SNAPSHOT` with `activityType` and `content`; `ACTIVITY_DELTA` with an RFC 6902 patch) [V]. Published middleware: `@ag-ui/mcp-apps-middleware` 0.1.3 and `@ag-ui/a2ui-middleware` 0.0.16 [V versions; behaviour R]. `@ag-ui/core` latest is 1.0.5; spec 1.0 is current and 1.1 is a draft [V].
- Effect v4 (vendored in T3 Code's `.repos/effect`) ships experimental `effect/ai` `AgUi`, `AgUiSchema`, `AgUiServer` modules since 4.1.0. T3 Code's own apps do not use AG-UI or A2UI; the only matches are in that vendored copy [V, local].

## 8. Local evidence

T3 Code (`refs/t3code`, HEAD 338f08bc, 2026-12-19)
- `packages/shared/src/mcpApp.ts`: `MCP_APP_PROTOCOL_VERSION = "2026-01-26"`, `MCP_APP_MIME_TYPE = "text/html;profile=mcp-app"`, `MCP_APP_EXTENSION_ID = "io.modelcontextprotocol/ui"`, `ui://` scheme; 5 MB HTML cap; height clamp 80–2000 px; CSP builder with `default-src 'none'`, `connect-src 'none'` unless declared, `form-action 'none'`, `base-uri 'none'` unless declared; domain pattern limited to `http(s)`/`ws(s)` origins with optional `*.` prefix, at most 32 domains [V].
- `apps/web/src/components/chat/McpAppFrame.tsx:557`: `sandbox="allow-scripts allow-forms"`, no `allow-same-origin`, `referrerPolicy="no-referrer"`, `allow` built from declared permissions. Comment: "Omitting allow-same-origin isolates the app from the session." This is stricter than the spec's stated flags [V].
- The bridge is bound to the document, not the frame window: the injected first script hands the host a private `MessageChannel` port and the host answers only over it [V].
- `packages/client-runtime/src/mcpApps/host.ts`: the full host method set listed in section 1 [V].
- When the provider CLI owns the MCP connection, T3 reaches the server through the Claude Agent SDK: `mcpServerStatus()` for tool metadata, `readMcpResource(server, uri)` for the HTML, and a raw control request `mcp_call` for app-initiated tool calls, gated on capabilities from `system/init` [V].
- Product rules in `docs/user/html-renders.md`: T3 asks before an app runs non-read-only tools, posts to the thread, opens links (mobile) or saves files; navigating away stops the app; interaction needs a running agent session [V].

Tabs (`wt-base`)
- `@modelcontextprotocol/sdk` 1.32.1 (`packages/server/package.json`), protocol up to `2025-11-25`, `extensions` capability field present [V].
- MCP client declares no capabilities and no extensions [V].
- `@anthropic-ai/claude-agent-sdk` 0.3.307 is installed and already exposes `readMcpResource(serverName, uri)` and types `mcp_call` [V].
- No `ui://`, `mcp-app` or `io.modelcontextprotocol/ui` strings in `packages/server/src` [V].
- zod 3.25.76, so ext-apps 2.x (zod `^4.2`, SDK 2.x) does not drop in; ext-apps 1.7.5 or a hand-rolled host does [V versions; I conclusion].

## 9. What Tabs should do, in order

1. **MCP Apps host for Tabs' own MCP client** (Bots' direct MCP servers). Declare the extension, read tool meta, fetch `ui://`, render in a sandboxed frame in chat and in the Stage panel, wire the bridge to the existing tool gate. Hand-roll it on the T3 model or use ext-apps 1.x App Bridge. This is the highest-value step: one build, most of the ecosystem [I].
2. **MCP Apps for coding sessions** (Claude Code, Codex). Same frame and bridge, different back end: `mcpServerStatus()` / `readMcpResource()` / `mcp_call` through the Agent SDK, as T3 does [I].
3. **Accept the cheap aliases**: deprecated `ui/resourceUri`, `openai/outputTemplate`, `openai/toolInvocation/*` [I].
4. **Later, only on demand**: an A2UI renderer (`@a2ui/react`) for A2A agents that emit A2UI; Tabs as an MCP server exposing its own `ui://` apps to Claude or ChatGPT; AG-UI activities if Bots are exposed to third-party frontends [I].
5. **Not planned**: Open-JSON-UI, `window.openai` emulation, legacy MCP-UI remote-dom [I].

Moving the MCP client to protocol `2026-07-28` (SDK 2.x) is a separate job; it changes where the extension is declared but not the View protocol [V for the mechanism; I for the sequencing].

## 10. Security notes for a desktop host

Facts from the spec are in section 1. These are the Tabs-specific consequences [I unless marked]:

- The frame must not share an origin with Tabs' renderer or its local server. A same-origin frame could call the local API with the owner's session. T3's CSP comment says the same: "Block undeclared origins, including self, which would expose T3's API" [V, local].
- Electron: no `nodeIntegration`, no preload in the app frame, block `will-navigate` and `window.open`, and treat a navigation away from the served document as teardown (T3 does this [V, local]).
- Every app-initiated `tools/call` goes through the same approval gate as a model-initiated one, is limited to the server that supplied the UI, and is refused when the tool lacks `"app"` visibility [V for the last two].
- `ui/message` and `ui/update-model-context` are prompt-injection channels from third-party HTML. Mark the text as untrusted server content, cap its size, and ask before posting a message on the owner's behalf.
- `ui/open-link`: http and https only [V, T3], opened in the built-in browser under its normal site rules, never `file:` or custom schemes.
- `ui/download-file` (draft): owner confirmation and a save dialog.
- Never widen CSP beyond what the resource declared; show the declared external domains to the owner the first time an app from a server runs [V that hosts SHOULD warn].
- Cap HTML size, frame height, pending requests and message rate; drop malformed JSON-RPC [V that hosts MUST validate].
- Hide A2UI's reserved tools (`a2ui_action` etc.) and any `visibility: ["app"]` tool from the model [V].
- A2UI's safety depends on the catalog: every catalog function a renderer adds is new attack surface, so keep `rendererOnly` for anything that needs user activation [V].

## Sources

Primary, read today
- MCP Apps stable spec: https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx
- MCP Apps draft spec: https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx
- ext-apps repository and releases: https://github.com/modelcontextprotocol/ext-apps , https://api.github.com/repos/modelcontextprotocol/ext-apps/releases
- ext-apps npm metadata: https://registry.npmjs.org/@modelcontextprotocol/ext-apps
- MCP Apps overview: https://modelcontextprotocol.io/extensions/apps/overview
- MCP extension support matrix: https://modelcontextprotocol.io/extensions/client-matrix
- MCP versioning (current revision 2026-07-28): https://modelcontextprotocol.io/specification/versioning
- MCP-UI repository: https://github.com/MCP-UI-Org/mcp-ui
- npm dist-tags: https://registry.npmjs.org/-/package/@mcp-ui/client/dist-tags , https://registry.npmjs.org/-/package/@ag-ui/core/dist-tags , https://registry.npmjs.org/-/package/@a2ui/react/dist-tags , https://registry.npmjs.org/-/package/@ag-ui/mcp-apps-middleware/dist-tags , https://registry.npmjs.org/-/package/@ag-ui/a2ui-middleware/dist-tags
- OpenAI Apps SDK reference: https://developers.openai.com/apps-sdk/reference
- OpenAI, MCP Apps in ChatGPT: https://developers.openai.com/apps-sdk/mcp-apps-in-chatgpt
- OpenAI ChatKit widgets: https://developers.openai.com/api/docs/guides/chatkit-widgets
- A2UI site and v1.0 spec: https://a2ui.org/ , https://a2ui.org/specification/v1.0-a2ui/
- A2UI MCP extension: https://a2ui.org/specification/v1.0-mcp-extension-specification/
- A2UI A2A extension: https://a2ui.org/specification/v1.0-a2ui-extension-specification/
- A2UI evolution guide, roadmap, index: https://a2ui.org/specification/v1.0-evolution-guide/ , https://a2ui.org/roadmap/ , https://a2ui.org/llms.txt
- A2UI in MCP Apps guide: https://a2ui.org/guides/a2ui-in-mcp-apps/
- A2UI repository and version status: https://github.com/a2ui-project/a2ui , https://raw.githubusercontent.com/a2ui-project/a2ui/main/specification/versions.json
- AG-UI generative UI concept page: https://docs.ag-ui.com/concepts/generative-ui-specs
- AG-UI protocol comparison: https://docs.ag-ui.com/agentic-protocols
- AG-UI activity events (1.0): https://docs.ag-ui.com/spec/1.0/events/activity
- AG-UI changelog (1.0 and draft 1.1): https://docs.ag-ui.com/spec/draft/changelog
- AG-UI generative UI draft: https://docs.ag-ui.com/drafts/generative-ui

Secondary, read today
- CopilotKit docs (A2UI over AG-UI, `activityType: "a2ui-surface"`): https://docs.copilotkit.ai/ag2/generative-ui/open-json-ui , https://docs.copilotkit.ai/generative-ui-specs/open-json-ui

Not reachable
- https://www.npmjs.com/package/@ag-ui/mcp-apps-middleware (403)
- https://docs.showcase.copilotkit.ai/langroid/generative-ui/open-json-ui (404)

Local
- `/Users/natejly/Desktop/personal-agent/refs/t3code/packages/shared/src/mcpApp.ts`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/packages/client-runtime/src/mcpApps/host.ts`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/apps/web/src/components/chat/McpAppFrame.tsx`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/apps/server/src/mcpApps/McpAppRequests.ts`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/docs/user/html-renders.md`
- `/Users/natejly/Desktop/personal-agent/refs/t3code/.repos/effect/packages/effect/src/ai/AgUi.ts`
- `/Users/natejly/Desktop/personal-agent/wt-base/packages/server/src/plugins/mcp/servers.ts`
- `/Users/natejly/Desktop/personal-agent/wt-base/packages/server/package.json`
- `/Users/natejly/Desktop/personal-agent/wt-base/packages/protocol/src/bui/types.ts`
- `/Users/natejly/Desktop/personal-agent/wt-base/node_modules/.pnpm/@modelcontextprotocol+sdk@1.32.1_zod@3.25.76/node_modules/@modelcontextprotocol/sdk/dist/esm/types.js`
