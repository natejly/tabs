## MCP-APPS: MCP Apps host (spec 2026-01-26, extension io.modelcontextprotocol/ui)

Server UIs inside chat, all inside the `mcp` plugin (no core edits).

### Behaviour and how it is handled
- Client declares `extensions["io.modelcontextprotocol/ui"] = {mimeTypes:["text/html;profile=mcp-app"]}` on connect.
- `tools/list`: reads `_meta.ui.resourceUri`, the deprecated flat `ui/resourceUri`, and the Apps SDK alias `openai/outputTemplate` (only `ui://`), plus `_meta.ui.visibility`. Tools without `"model"` are hidden from the Bot. The tool hash includes the ui link, so a changed link re-asks.
- After a call, the `ui://` resource is fetched with `resources/read` (exact MIME type, 5 MB cap); an embedded `ui://` resource in the result (MCP-UI form) also works. The HTML, declared CSP (`_meta.ui.csp` or `openai/widgetCSP`) and permissions stay server-side in the `mcp_apps` collection; the chat widget entry carries only `{ref,title}` (16 KB cap respected).
- Frame: owner-only route returns the document with a CSP `<meta>` ahead of author markup (spec default; a declared domain widens only its own directive; undeclared domains never allowed; frame-src none, base-uri self, object-src none), rendered as `srcdoc` in an iframe with `sandbox="allow-scripts allow-forms"` (opaque origin: no cookies, no local API reach).
- Bridge: postMessage JSON-RPC bound to that frame (`e.source` check; a second `load` drops the bridge). Methods: ui/initialize, initialized, tool-input, tool-result, tool-cancelled, tools/call, resources/read, ui/open-link (http/https only), ui/message, ui/update-model-context, ui/request-display-mode (inline), size-changed, request-teardown, host-context-changed, ping, ui/resource-teardown awaited before removal, -32601 for the rest. Flood and size caps.
- Gate: a view's `tools/call` goes through `ctx.gate.ask` like a model call (same server only, `app`-visible only, Ask by default, Skip does not waive it) and is audited as `mcp_app_call`. `ui/message` asks first (strict) and reaches the Bot as scripted, tainted text. `ui/update-model-context` is capped, stored, and shown to the Bot labelled untrusted.
- Dropped: `ui/download-file` (not in 2026-01-26). Hand-rolled instead of `@modelcontextprotocol/ext-apps` (needs zod 4 / SDK 2). No T3 code copied verbatim, so no notice added. MessageChannel replaced by a source-checked window bridge plus a one-load rule.

### Tests
- `packages/server/src/mcp-apps.test.ts` (13 tests): end to end against a fixture MCP server built with the installed SDK that serves a `ui://` app and has the view call a tool (gate card, allow, deny, Skip, app-only visibility, aliases, context, message).
- `packages/desktop/src/test/mcpHost.test.ts` (11 tests): bridge protocol.
- Fixture for manual runs: `plugins/mcp/testdata/app-fixture.mjs`.

### Commands run
- `tsx --test src/mcp-apps.test.ts`, `src/mcp.test.ts`, `src/mcphooks.test.ts`: all pass (13/16/9). `tsx --test src/test/mcpHost.test.ts` (desktop): 11 pass. `stdio.test.ts` fails 1 test, "creation paths", already failing in baseline/test-server.log.
- `pnpm --filter @boathouse/server typecheck`: only baseline errors (cli-chat/client.test.ts). `pnpm --filter @boathouse/desktop typecheck`: only baseline errors (cli-chat, ModelSelect).
- After merging origin/build: server typecheck shows only baseline errors; mcp-apps (13) and mcphooks (9) pass; mcp.test.ts "approve stores the server" fails the same on clean origin/build (OAuth probe), not from this change.
- Not run (QA skip): Electron, e2e, screenshots. Frame rendering in the real app is unverified.
