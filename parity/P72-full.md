## P72 Provider accounts, env and subagent approvals (rest, full)

### Rows built
- **providers-02**: account colour (named set, token-backed) and initials badge, editable per account (PATCH `/api/claude-code/profiles/:id`), shown in Settings > Models and the "Continue on" account picker. API-key and endpoint instances are accounts whose environment carries `ANTHROPIC_API_KEY`/`ANTHROPIC_BASE_URL` (or the OpenAI pair); the account status check uses that environment.
- **providers-03**: per-engine and per-account environment list, launch arguments and CLI path (`enginelaunch.ts`, GET/PUT `/api/claude-code/engine-launch`, owner only). Sensitive values are sealed and never returned; a value may be `{{vault:name}}` to read a vault secret at launch. Applies to Claude Code, Codex, Cursor and Grok. Loader, `PATH`, `HOME` and account-folder variables and bypass/permission/sandbox flags are refused.
- **providers-42**: Codex sub-agent approvals now carry the spawn call, so the card reads `Codex (subagent "name")` like Claude's (Claude already did).

### Left out
- providers-02 (separate sign-in folders for Cursor and Grok): reason 2, no documented config-dir variable for `cursor-agent` or `grok` in the refs; they get the per-engine environment (API key / endpoint) instead.

### Settings
No registry settings; data in the `engine_launch` collection. UI is in the Models card (Environment button per account, and one section each for Cursor and Grok).

### QA should check
- Real Claude/Codex session on an account with an API key env (status, start, key never in logs/transcript).
- `{{vault:name}}` resolution, removed secret error text, 1Password entries refused.
- Launch args reach Claude (`extraArgs`; interactive terminal mode gets env and path only), Codex (app-server `-c`), Cursor/Grok (before `--`).
- Codex sub-agent approval card text on a real spawn.
- Badge/colour in light and dark.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
