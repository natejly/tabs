# Integrations: audit of today (2026-12-20)

P = /Users/natejly/Desktop/personal-agent. CODE = P/wt.noindex/int-base-1220, which is origin/build f1961cda9.
- CODE is read only. Never edit, build, test or run anything in it.
- In-flight work to read as well:
  - P/audit-1219/recovery/PACKAGES-R1.md (QF-E2 plugins core, MA-4 MCP image parts);
  - P/audit-1219/DECISIONS.md.

The owner asked on 2026-12-20: "also can we add integrations to slack, notion, linear, etc?" This audit finds what Tabs already has. Answer every point with file:line in CODE.

1. **The MCP client:**
   - transports: stdio, SSE and streamable HTTP;
   - OAuth: PKCE, dynamic client registration, client ID metadata documents, protected resource metadata discovery, resource indicators, token refresh and revoke;
   - where tokens and secrets are stored and how they are sealed; owner-only routes;
   - per-Bot enablement and tool allow-lists;
   - approvals and taint for MCP tool calls and results; elicitation; MCP apps (UI resources); images in results;
   - the settings UI for adding a server, and any import from Claude Desktop, Cursor or VS Code configs.
2. **Plugins:**
   - how a plugin contributes tools, cards, settings and routes;
   - the first-party integrations that exist today, such as the Google Workspace email cards, a calendar, GitHub through gh, and any "connectors" idea;
   - how each one signs in.
3. **Limits from past decisions:**
   - the 2026-11-28 feature cut (PR #1263, "no pasted API keys") and DECISIONS.md;
   - say whether any of them limits integrations, and how.
4. **Approvals:**
   - how a tool's write actions are classified (send, post, delete, payment, login, invite);
   - per-action approval, Skip permissions and owner control;
   - how a third-party write tool, such as Slack "send message" or Linear "create issue", would be classified today, including MCP tool annotations (readOnlyHint, destructiveHint, openWorldHint).
5. **The gaps** between today and a one-click "Connect Slack / Notion / Linear" experience, ordered by size.

Write the report with the Write tool to P/audit-1219/design/integrations-1220/1-today.md. Then return the structured result.
