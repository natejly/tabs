# Connections

[Guide](README.md) · Previous: [permissions](permissions.md) · Next: [browser](browser.md)

**Settings > Connections** is where you connect services and choose what Bots can use.

<!-- check: every Bot can use everything in Connections by default (changed by another worker) -->
Every Bot can use everything you connect by default. Access is not approval: [permission cards](permissions.md) still apply.

- **Google Workspace**: Gmail, Calendar, Tasks, Drive, Docs and Sheets, with more than one account. It needs a Google sign-in client of your own the first time.
- **Coding agents**: Claude Code, Codex, Cursor and Grok.
- **Apps**: Notion, Linear, Sentry, Airtable, Context7, DeepWiki, Slack and others, or your own MCP server with **Add a custom app**. **Settings > Integrations** shows the catalogue; some entries are marked not available yet or unverified.
- **Messages** (Mac only): read texts, and send them after you approve each one.
- **Skills**: step-by-step instructions a Bot follows for a kind of task.
- **Vault** (**Settings > Safety > Secrets**): keys and passwords a Bot can use without seeing them.

Coding sessions get MCP servers only if you turn on sharing in **Settings > Tools**. Other apps can use Tabs over MCP: copy the address in **Settings > Serving**, or run `tabs mcp url`.
