# Grok CLI as a coding engine

Plugin `plugins/grok-cli/`, plugin id `grok-cli`, engine id `grok`, label "Grok". It drives the `grok` binary (xAI's Grok Build CLI, checked against 2.0.15) in headless mode, the way `plugins/cursor-cli` drives `cursor-agent`. It adds no dependency. It is a coding engine only: there is no chat-model provider for it (nothing like `plugins/claude-plan/client.ts`), and chat stays on the existing providers.

The plugin id must stay `grok-cli`. The agents migration (`plugins/agents/index.ts`, `gone`) strips the plugin ids `cursor` and `codex` from stored Bot plugin lists; `grok` is not in that set and must not be added. `knownEngine('grok')` is `'grok'`; the word "grok" in `intent.ts` `mapEngine` selects it, and "cursor" still selects `cursor-cli`.

## Design

One `grok` process per user message, in the session's folder and its own process group:

```
grok -p --output-format streaming-messages-json --cwd <dir> [--model m] [--resume id] (--allow 'Edit(./**)' | --deny Edit | --always-approve) -- "<prompt>"
```

`--` keeps a prompt such as "update the changelog" from being read as the `update` subcommand. `streaming-messages-json` is Claude-shaped (`system`/`init`, `assistant` with `tool_use`, `user` with `tool_result`, `result`), so `parse.ts` mostly passes it through and renames tools: `read_file` -> Read, `write` -> Write, `search_replace` (and `hashline_edit`, `StrReplace`) -> Edit, `run_terminal_command` (and `run_terminal_cmd`, `Shell`) -> Bash, `Delete` -> Bash `rm <abs path>`, `list_dir` -> LS, `grep` -> Grep, `glob` -> Glob, `todo_write` -> TodoWrite. Paths are made absolute against the session folder. Anything else becomes `mcp__grok__<name>` (web search and fetch, subagents, the user's own MCP tools). Grok's tagged JSON tool results (`ReadFile`, `Bash`, `SearchReplace`) are unwrapped to their text.

Env: `childEnv` (drops anything with KEY/TOKEN/SECRET in its name) minus every `XAI_*`, `CURSOR_*` and `GROK_*` variable except `GROK_HOME`, plus `GROK_DISABLE_AUTOUPDATER=1`. The owner's own `grok login` is the credential and no API key is ever passed, so the engine is `attendedOnly: true`. `enforcesAsk: false` (headless grok has no approval hook; the app shows its one owner card at start, then the tripwire), `shipsItself: false` (Tabs commits and opens the PR).

Status (`GET /api/grok/status`, owner only): `grok --version`, `grok whoami` ("✓ Logged in as <email>"), models from `grok models`, cached 60 s. Not installed says `The grok CLI is not installed. Install it with `curl -fsSL https://x.ai/cli/install.sh | bash` in Terminal, then run `grok login`.`

Models: `grok models` prints prose headers and `- id` / `* id (default)` lines; `parseModels` reads the bullets, marks the starred one as the default and skips the rest. `default` is grok's own pointer to its default model and passes no `--model`. Empty parse falls back to `[{ id: 'default', label: 'Default' }]`. A wanted model (the start's, else the Bot's `codingModel`, else its chat `model`) is passed only when grok lists it: a `grok:` prefix is stripped; `anthropic:`, `openai:`, `claude-cli:`, `cursor:` ids, Claude aliases (`opus`, `sonnet`) and ids grok does not list (a Cursor id such as `grok-4.7-high`) fall through to grok's own default.

## Permissions

What was checked live on grok 2.0.15 (headless, native route):

- `--permission-mode acceptEdits` does NOT apply edits in `-p`: the Write came back "No one can approve this action in a non-interactive session" and the run ended `cancelled`. So it is not used.
- `--allow 'Edit(./**)'` does: edits under the working folder (`./**` is grok's own spelling for it) run, and so do read-only shell commands (`ls`). Edits elsewhere and every other shell command are refused by grok, and stderr says `permission required: Write ... was not run, as a headless run cannot ask for approval`. The result is then `error_during_execution` with `errors: ["cancelled"]`; the engine turns that into one short sentence naming the call, and keeps grok's own line on stderr.

| Reaches the engine | Access | argv |
| --- | --- | --- |
| `rec.startMode` ask or review, or `options.permissionMode` plan | read-only | `--deny Edit` |
| nothing, or `act` (the normal case) | edits in the session folder | `--allow 'Edit(./**)'` |
| `rec.startMode` skip, `rec.bypassPermissions`, or bypass with `allowDangerouslySkipPermissions` | everything | `--always-approve` |

`--yolo` / `--always-approve` is passed only for Skip permissions. As with Cursor, the tripwire runs in every mode: `afterthefact.ts` `needsHuman` is asked about each tool call as it starts, and a hit kills the process group (SIGKILL) and stores `Grok stopped this turn: <why>.` (one line, at most 160 characters, no "error"). That detects; it cannot prevent. `mcp__grok__*` tools pass only for the `grok` engine (and `mcp__cursor__*` only for `cursor-cli`), judged by the path tokens in their input; every other `mcp__` tool still stops the session. Grok's own `use_tool` / `search_tool` (its MCP gateway) are `mcp__grok__*` too, so the owner's grok MCP servers are not policed beyond the paths they name.

## Remote

`runsRemote: true`, `remoteBin: 'grok'`. This is a thin copy of the Cursor path (`remote.ts` asks the other computer for its `grok` path and `grok models` once, 10-minute cache; `query.ts` hands the same argv to `startRemoteEngine`): that computer's own `grok` and sign-in, started over the existing bridge. There is no new protocol and no sign-in probe from here.

## Bot coding model

`Agent.codingModel` (optional, `''` clears, like `codingEngine`) is the model a Bot's coding sessions use when the start names none: `options.model ?? agent.codingModel ?? agent.model` in `cursor-cli`, `codex-cli` and `grok-cli`. Claude Code (`runner.ts`, `claudemodel.ts`) uses it only when it is a Claude alias or `claude-*` id and the Bot's coding engine is Claude Code or unset. The Bot editor shows a Model select next to Coding engine, filled from the start-engines list the New tab uses; changing the engine clears a model the new engine does not list.

## Not done

- No status page beyond the Settings > Models card (`plugins/grok-cli` in the desktop renderer, a copy of the Cursor one).
- Mid-session model switch, native session import and engine profiles stay Claude Code and Codex only, as for Cursor.
- A usage limit on grok gets no reset time (the CLI's text is not parsed); a failure longer than 160 characters is cut to its first sentence and the whole text goes to stderr, so the app does not hide it as "Something went wrong.".

## Tabs' own tools (browser, delegate, send a file): off

`hostTools` is unset, so a Grok session gets no tool host.

- **No way to add one server for one run.** Grok's MCP guide and headless guide (`xai-org/grok-build`, read 2026-12-25) list no flag or variable for it: only `grok mcp add` or a config file.
- **Other servers cannot be left out.** Grok also loads `~/.grok/config.toml`, `~/.claude.json`, Cursor's `mcp.json` files and the project's `.grok/config.toml` and `.mcp.json`. Adding ours means writing a file with the bearer token into the owner's repo (Tabs commits this engine's work) or into the owner's own config.
- **No approval hook.** After a page read the session is tainted and its shell must ask; a headless run cannot ask. The tripwire only notices after a command has started.

The host's handler would still gate every call, so the blockers are loading and the shell, not the host. A Grok set up under "Other agents" (ACP, `grok agent stdio`) does get the host when it says it takes HTTP MCP servers; neither that launch line nor what else that grok loads has been checked.
