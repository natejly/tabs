# Connections

[Guide](README.md) · Previous: [permissions](permissions.md) · Next: [browser](browser.md)

**Settings > Connections** is where you connect services.

Every Bot can use everything you connect, including Bots you made earlier and ones you make later. To keep one Bot off a connection, open that Bot's settings, then **More**, and clear it under **Apps this Bot can use**; that choice stays. Access is not approval: [permission cards](permissions.md) still apply.

- **Google Workspace**: Gmail, Calendar, Tasks, Drive, Docs and Sheets, with more than one account. It needs a Google sign-in client of your own the first time.
- **Coding agents**: Claude Code, Codex, Cursor and Grok. Choose which ones run in **Settings > Coding agents**.
- **Apps**: Notion, Linear, Sentry, Airtable, Context7, DeepWiki, Slack and others, or your own MCP server with **Add a custom server**. **Add a service** on that page is the catalogue; some entries are marked not available yet or unverified.
- **Messages** (Mac only): read texts, and send them after you approve each one.
- **Skills**: step-by-step instructions a Bot follows for a kind of task.
- **Vault** (**Settings > Safety > Secrets**): keys and passwords a Bot can use without seeing them. **Import logins…** there adds them from a password manager's CSV file; delete the file afterwards.

Coding sessions get MCP servers only if you turn on **Settings > Connections > Share with coding sessions**. Agents in your own terminal can use Tabs over MCP: connect one in **Settings > Coding agents > Outside agents**, or run `tabs mcp url` for the address.
