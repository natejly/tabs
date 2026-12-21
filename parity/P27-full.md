# P27 MCP server management for coding sessions (full pass)

Branch feat/parity-p27, PR into build. First round left no PR or work (branch was at origin/build). Whole package built here.

## Rows built
- automation-51 (user MCP servers for coding sessions): new plugin `plugins/code-mcp` + Settings > Tools. Owner-approved servers reach Claude Code sessions as a 0600 `--mcp-config` file (SDK path and the TUI pty path) and Codex threads as `mcp_servers` thread config. Per-server switch, per-project list (repo ids), per-thread switch (row 59). Gate: `plugins['code-mcp'].share`, default off, paired devices cannot turn it on. strictMcpConfig is unchanged: the file is the only source.
- automation-52 (secrets and ${VAR}): env and header values can be marked Secret (sealed, never returned: `valueRedacted`); `${NAME}`, `${NAME:-default}`, `${env:NAME}` are filled at session start from the server process env and the login shell (macOS/Linux, read once a minute). A server naming an unset variable is left out with a session note.
- automation-53 (import "Found in your agents"): reads Claude (~/.claude.json user and project servers), Codex (config.toml, own small TOML reader), Cursor, Kiro, Antigravity config files, read-only. References travel, written secrets are left for the owner to type again, SSE flagged unsupported, "leave out of my sessions" switch for Claude's own servers (owner sessions).
- automation-54 (OAuth sign-in state and refresh): http servers sign in through plugins/mcp/oauth.ts (records with ids `cm-` live in `code_mcp_servers`; oauth.ts picks the store by prefix). Per-server state (Signed in, Needs sign-in, Needs more access), Sign in / Sign out / Check again, a Needs attention list, a user-registered OAuth client, and a 30 s background refresh that renews tokens five minutes ahead of expiry. A session note says when a server was left out for a sign-in (can be muted per server).
- automation-59 (per-thread MCP and skill switches): `GET/PUT /api/code-mcp/threads/:sid`; server on/off/follow, skills off become `Skill(name)` deny rules. UI: Settings > Tools > One session.
- providers-65 (sign in to an agent's MCP server): Claude's existing `mcp login` job plus a new Codex path (`codex mcp login`), a list of agent servers that need sign-in, and Finish sign-in (Claude: job input; Codex: pasted loopback redirect URL fetched locally, loopback and code only).

## Approval (Q5)
Sharing is off by default. A server must be approved by an owner click that names the server, what it runs (command line or URL) and, for a URL, the tools it offers. The approval is a hash of what runs (command, args, URL, non-secret values, names); changing any of those voids it, rotating a secret does not. Tool calls on these servers ask like any unknown tool (mode decides; a tainted session asks every call).

## Left out
None.

## Settings added
- `plugins['code-mcp'].share` boolean, default false (Settings > Tools > Share MCP servers with coding sessions).
- New Settings page Tools (between Models and Safety); registry ids tools.share, tools.servers, tools.found, tools.signins, tools.thread.

## QA later
- Live Claude and Codex session with a stdio and an http server: tools appear, calls ask, file removed at session end.
- Real OAuth server sign-in, sign-out, token refresh while a session runs (a running session keeps the token it started with; a long session may need a restart after a refresh).
- ${VAR} from the login shell with the packaged app (minimal PATH), and Codex `mcp list --json` auth field names (guessed, unverified).
- Codex ignores a server it refuses (retry drops it with a stderr line).
- Settings > Tools in light and glass; Needs attention appearance.
- Pre-existing test failures seen on this base (not P27): settingsRegistry (devices.server, labels, React not defined), settingsPages, settingsFreeze shortcuts, tools.ts TS2366, cli-chat/client.test TS errors.
