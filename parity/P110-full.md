## P110-full MCP Apps inside coding sessions (second pass, feat/parity-p110-rest)

**Rows built in this pass** (composer-chat-60, browser-preview-54, automation-60; first pass was #1601)
- Panel tab: a session's app view opens as its own Stage tab beside the session (`app:<session>:<view>` codeview, `appTab.ts`, `ViewTab.tsx`), from an "Open in panel" button under the transcript card.
- Codex sessions: the Codex query now answers `mcpServerStatus`, `readMcpResource` and a `mcp_call` request through the app-server (`mcpServerStatus/list`, `mcpServer/resource/read`, `mcpServer/tool/call`, per thread). The runner no longer skips engine sessions; Codex's JSON tool result is read into blocks (`blocksOf`).
- `ui/message` from a session view: `/mcp-app/:ref/message` asks the owner through the session approval card, then sends the text to the session labelled as third-party.
- `ui/update-model-context`: `/mcp-app/:ref/context` keeps the capped text per session; it rides the owner's next message once as labelled data (never starts a turn).

**Left out**
- P110: reason 2, views from a past run after a server restart cannot call tools or read resources: the MCP connection belongs to the live CLI/app-server process, so `call` and `read` return 409 (the stored HTML still renders). No API reconnects a dead session's servers.

**Settings added**: none.

**QA later**: real Codex thread with an MCP Apps server (does `mcpServerStatus/list` with `threadId` and `mcpServer/resource/read` match the fake); Open in panel tab look (glass/dark); ui/message card wording and that the sent text lands as one labelled owner message; ui/update-model-context shows in the next reply; mcp_call request shape against the real Claude CLI is still unverified.

**Tests**: mcpapps.test.ts (blocksOf, context labelling), appTab.test.ts, codex.test.ts "MCP Apps" (fakecodex). Typechecks: server and desktop show only the baseline errors (cli-chat client.test, ModelSelect).
