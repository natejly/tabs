# Claude Code parity audit (2026-11-30)

How much of Claude Code's own actions, surfaces and controls a Boathouse coding session exposes. Read-only audit; no product code was changed.

## Summary

| Category | Rows | Full | Partial | Missing | N/A |
|---|---|---|---|---|---|
| Actions | 43 | 6 | 23 | 11 | 3 |
| Built-in slash commands | 6 | 0 | 5 | 0 | 1 |
| Surfaces | 35 | 11 | 13 | 11 | 0 |
| Controls | 38 | 7 | 13 | 14 | 4 |
| **Total** | **122** | **24** | **54** | **36** | **8** |

The basics work: start (by the Bot), steer, stop, resume, approvals, AskUserQuestion, plan approval, worktrees, a live terminal. The gaps are in four places:

- **Interrupt.** The owner cannot interrupt from the desktop. There is no button, and Esc in the Terminal view closes the view before it reaches the TUI.
- **What the summary view shows.** No token streaming, no thinking, no diffs, no todo list. Tool calls only appear in Dev mode, and only on the headless path.
- **Session controls.** There are no model, effort, plan-mode or mid-session permission-mode controls, and the Claude Code settings page is Dev mode only.
- **Claude Code's own management surfaces.** MCP, plugins, hooks, agents, rewind/checkpoints and fork are all missing.

Two session modes matter for every row:

- **Live TUI (the default** when auth is the Claude login, `cc/store.ts:24`, `cc/runner.ts:510`). This is the real `claude` in a pty. Boathouse learns about it through 8 injected hooks, and the owner can type into it from the Terminal view. Anything the TUI does is reachable there by typing, but Boathouse itself sees very little: no tool events, no cost.
- **Headless SDK.** Used when auth is the API key, when the live terminal is off, or when the pty can't launch. Boathouse drives `query()` from `@anthropic-ai/claude-agent-sdk` 0.3.307 and sees every SDK message it handles.

### Status legend

- **Full**: Boathouse offers it natively (route, Bot tool or UI), and it works on the default path.
- **Partial**: it exists but is limited. That covers a missing UI, one mode only, Dev mode only, the Bot only, or typing it into the live terminal by hand ("typed" below).
- **Missing**: no way to do or see it, beyond what the raw TUI might show.
- **N/A**: does not apply to an embedded host. The reason is given in the row.

### Path shorthand

- `cc/` = `packages/server/src/plugins/claude-code/`
- `ui/` = `packages/desktop/src/renderer/src/plugins/`
- `ToolCard.tsx` = `packages/desktop/src/renderer/src/components/entries/ToolCard.tsx`
- `sdk.d.ts`, `sdk-tools.d.ts` = `node_modules/@anthropic-ai/claude-agent-sdk@0.3.307/` type files (line numbers are from that version)
- `help` = `claude --help` / `claude <sub> --help` from the installed CLI **2.1.332**
- `init` = the `slash_commands` list in the SDK `system/init` message. It was captured by running one headless turn (`claude -p --output-format stream-json --verbose`, haiku, no tools). There were 71 entries, and `terminal_slash_commands` was `doctor, color, focus, reload-plugins`.

### How the inventory was built

- **CLI.** `claude --help` plus `--help` for `mcp`, `update`, `doctor`, `agents`, `plugin`, `install`, `setup-token`, `auth`, and the `mcp`/`plugin`/`auth` subcommands. `claude config` and `claude migrate-installer` are not subcommands in 2.1.332: both fall through to the top-level help.
- **SDK.** `Options` (`sdk.d.ts:1554-2493`), the `Query` control methods (`sdk.d.ts:2899-3300`), the `SDKMessage` union (`sdk.d.ts:5556`), `PermissionMode` (`sdk.d.ts:2532`), `HOOK_EVENTS` (`sdk.d.ts:977`, 33 events) and the session functions (`listSessions`, `forkSession`, `renameSession`, `deleteSession`, ...).
- **Slash commands.** Taken from `init`. TUI-only commands that are not in the `init` list (for example a rewind or memory command) were not verified for 2.1.332, so this audit does not rely on them.
- **Boathouse.** Read the whole `cc/` plugin (runner, interactive, prompts, perms, policy, tools, routes, termroutes, store, watch, cli, index) and the desktop `ui/coding/` and `ui/claude-code/`. The daemon has no Claude Code role. It only blocks agent reads of `~/.claude/.credentials` and `~/.claude.json` (`packages/daemon/src/deny.ts:19,21`). iOS draws the session and pick-repo cards (`ios/BoathouseKit/Sources/BoathouseKit/WidgetCards.swift:161,173`) and is otherwise out of scope.

## Traceability table

### Actions

| # | Category | Claude Code item | Source of truth | Boathouse location | Status | Notes |
|---|---|---|---|---|---|---|
| A01 | Actions | Start a session with a prompt | help `[prompt]`; `sdk.d.ts:3305` `query()` | `cc/tools.ts:46-84`; `cc/runner.ts:721-754`; `cc/pickrepo.ts:37` | Partial | Only the Bot starts sessions (tool, or the Choose-repo card). There is no owner "New session" UI and no create route; `ui/claude-code/CodeAppView.tsx:28` says "Your Bot starts Claude Code sessions from chat". |
| A02 | Actions | Send a message mid-turn / wake an idle session | `sdk.d.ts:3273` `streamInput`, `SDKUserMessage` | `cc/runner.ts:762-790`; `cc/routes.sessions.ts:85-91`; `ui/coding/CodeSessionPage.tsx:151-157,181`; `cc/tools.ts:109-131` | Full | Headless pushes into the open input queue (`cc/runner.ts:779-781`). The live TUI types the text, then Enter (`cc/runner.ts:773-777`). |
| A03 | Actions | Queue a message for after the current turn | `SDKUserMessage.priority` `'next'` | `cc/routes.sessions.ts:32`; `cc/runner.ts:781`; `cc/runner.ts:807-813` (`claude_code_note`) | Partial | API and Bot only. The desktop input always sends `now`, and the live TUI ignores priority. |
| A04 | Actions | Interrupt the current turn | `sdk.d.ts:2913` `interrupt()`; TUI Esc | `cc/runner.ts:792-804`; `cc/routes.sessions.ts:92-97`; `cc/tools.ts:132-144` | Partial | The owner has no Interrupt control: `ui/claude-code/api.ts:11-27` has no interrupt call. In the Terminal view, `useDetach` catches Esc on `window` in the capture phase and closes the view (`ui/coding/CodeSessionPage.tsx:97-104`), so Esc never reaches the TUI. Only the Bot tool and Stop all (`cc/runner.ts:831-840`) can interrupt. |
| A05 | Actions | Stop / end a session | `sdk.d.ts:1559` `abortController`; `Query.close` | `cc/runner.ts:815-825`; `ui/coding/CodeSessionPage.tsx:84,170`; `ui/claude-code/widgets.tsx:26`; `cc/tools.ts:233-244` | Full | |
| A06 | Actions | Resume a session by id | help `-r/--resume`; `sdk.d.ts:2121` `resume` | `cc/runner.ts:517,846-853`; `cc/interactive.ts:14`; `cc/routes.sessions.ts:99-104`; `ui/coding/CodeSessionPage.tsx:85,170` | Full | The Resume button shows for idle and stopped sessions, not failed ones (`CodeSessionPage.tsx:170`). The Bot can resume any of them. |
| A07 | Actions | Continue the most recent conversation | help `-c/--continue`; `sdk.d.ts:1627` | `cc/interactive.ts:14` | Partial | Used internally as the live-TUI fallback when no session id is known. Not an owner choice. |
| A08 | Actions | Resume picker / list Claude Code sessions | help `--resume` with no value; `sdk.d.ts:1124` `listSessions()`, `:920` `getSessionMessages()` | `cc/tools.ts:57,65-66` | Partial | The Bot can adopt a terminal session by UUID. There is no list of `~/.claude` sessions, and the SDK session APIs are unused. |
| A09 | Actions | Fork a session | help `--fork-session`; `sdk.d.ts:1743`, `:856` `forkSession()` | — | Missing | |
| A10 | Actions | Rewind / restore a file checkpoint | `sdk.d.ts:1727` `enableFileCheckpointing`, `:3188` `rewindFiles()` | — | Missing | Checkpointing is not enabled on the headless path. In the live TUI, the double-Esc rewind can't be pressed (Esc is captured, see A04). |
| A11 | Actions | Compact the conversation | init `compact`; `sdk.d.ts:3819` `SDKCompactBoundaryMessage` | typed: `cc/runner.ts:773-777,781` | Partial | Text is forwarded as typed, so `/compact` reaches Claude Code (not exercised in this audit). There is no button, and `compact_boundary` is not handled in `cc/runner.ts:226-264`. |
| A12 | Actions | Clear the conversation | init `clear`; `sdk.d.ts:5343` `SDKConversationResetMessage` | typed | Partial | Same as A11. `conversation_reset` is not handled, so Boathouse's activity log keeps the old turns. |
| A13 | Actions | Switch model mid-session | init `model`; `sdk.d.ts:2949` `setModel()` | `cc/tools.ts:56` (at start only) | Partial | The model is fixed at start. Changing it means typing `/model`. |
| A14 | Actions | Switch permission mode mid-session | `sdk.d.ts:2920` `setPermissionMode()`; TUI Shift+Tab | — | Missing | The mode is global config, applied at spawn (`cc/runner.ts:518`, `cc/interactive.ts:15`). |
| A15 | Actions | Accept / reject a plan (ExitPlanMode) | `sdk-tools.d.ts:14` `ExitPlanModeInput` | `cc/prompts.ts:195,234-242,262,268`; `cc/perms.ts:43`; `cc/policy.ts:368-371` | Partial | Approve/Deny card showing the plan (capped at 4 KB). There is no "approve and auto-accept edits" choice. A chat reply denies the plan but its text is not passed to Claude (`cc/prompts.ts:298`). |
| A17 | Actions | Add working directories | help `--add-dir`; `sdk.d.ts:1564` `additionalDirectories` | `cc/runner.ts:497,517,846`; `cc/interactive.ts:15` | Partial | Only crash recovery passes extra dirs. Neither the owner nor the Bot can add one. |
| A18 | Actions | Answer AskUserQuestion | `sdk-tools.d.ts:31` | `cc/prompts.ts:99-148,316-361`; `ui/claude-code/widgets.tsx:57` | Full | Multi-select and free-text "other". The Bot auto-answers at high autonomy. The card survives a restart. |
| A19 | Actions | Approve / deny a tool call | `sdk.d.ts:1622` `canUseTool`; `PermissionRequest` hook | `cc/prompts.ts:186-299`; `cc/policy.ts:357-375`; `ui/coding/CodeSessionPage.tsx:46-66`; `cc/index.ts:74-75` | Full | |
| A20 | Actions | "Always allow" (persist a rule) | `canUseTool` suggestions / `updatedPermissions` | `cc/prompts.ts:39-53,269,291`; `ui/coding/CodeSessionPage.tsx:61` | Partial | Boathouse remembers it for this session only, and only as program-level keys. It is never written to Claude Code's settings, and the SDK's permission suggestions are ignored. |
| A21 | Actions | Deny with feedback | `canUseTool` deny `message` | `cc/prompts.ts:296-298` | Partial | Claude gets the gate's reason. A chat reply is not forwarded as feedback. |
| A22 | Actions | `/init` (write CLAUDE.md) | init `init` | typed | Partial | |
| A23 | Actions | View / edit memory (CLAUDE.md) | init field `memory_paths` | — | Missing | No Boathouse view of the session's memory files. |
| A24 | Actions | Code review (`/code-review`, `/security-review`, `/ultrareview`, `claude ultrareview`) | init; help `ultrareview` | typed; `cc/merge.ts:93,180`; `cc/tools.ts:245-265` | Partial | Only by typing it. Boathouse's QA-and-merge job runs the repo's QA command; that is not a review. |
| A25 | Actions | Background tasks / background Bash, stop a task | `sdk.d.ts:3293` `backgroundTasks()`, `:3278` `stopTask()`, `:6319` `SDKTaskStartedMessage` | `cc/runner.ts:502-503` | Missing | Off by design (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`), because a turn's end closes Bot-run sessions and would lose the work. |
| A26 | Actions | Custom subagents / pick an agent | help `--agents`, `--agent`; `sdk.d.ts:1593,1609` | — | Missing | The built-in Agent tool works (approval surface `subagent`, `cc/perms.ts:20`). There is no way to define or select agents. |
| A27 | Actions | MCP management (add/list/get/remove/enable, reconnect, status) | help `mcp add/add-json/list/get/remove/reset-project-choices/serve`; `sdk.d.ts:3078` `mcpServerStatus`, `:3216`, `:3224`, `:3266` | — | Missing | Every `mcp__` tool call asks the owner (`cc/prompts.ts:219`). |
| A28 | Actions | MCP OAuth login / logout | help `mcp login`, `mcp logout` | — | Missing | |
| A29 | Actions | Hooks (view / configure; 33 events) | `sdk.d.ts:977` `HOOK_EVENTS`, `:1764` `hooks` | `cc/runner.ts:552,636`; `cc/runner.ts:462-469,508` | Partial | Boathouse injects 8 hooks (SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, Notification, Stop, StopFailure) for its own tracking. Repo hooks still run and add a warning note. Hooks can't be viewed or edited. |
| A30 | Actions | Plugins (install/enable/disable/update/marketplace, reload) | help `plugin install/list/enable/disable/uninstall/update/marketplace/configure/details/prune`; `sdk.d.ts:2069` `plugins`, `:3154` `reloadPlugins()` | — | Missing | Installed plugins presumably load through `settingSources` (not verified). |
| A31 | Actions | Edit Claude Code permission rules | settings `permissions`; help `--allowedTools/--disallowedTools` | `ui/claude-code/ReposSettings.tsx:128-144`; `cc/runner.ts:459` | Partial | Boathouse has its own modes and allow list. Claude Code's own allow/deny rules are neither shown nor edited. |
| A33 | Actions | Discover slash commands (list / autocomplete) | `sdk.d.ts:3060` `supportedCommands()`; init `slash_commands` | `ui/coding/command.ts:10-12` | Missing | Boathouse's `/code` only opens the Coding pane. |
| A34 | Actions | Rename a session | help `-n/--name`; `sdk.d.ts:3316` `renameSession()`; init `rename` | `cc/runner.ts:729` | Partial | The title is set once at start, can't be edited, and is not passed as `--name`. |
| A35 | Actions | Delete a session / purge its data | `sdk.d.ts:690` `deleteSession()`; help `purge` | `cc/routes.sessions.ts:105-111` | Partial | The route deletes the Boathouse record and events only. There is no UI for it (`ui/claude-code/api.ts` has no delete), and the Claude Code transcript stays on disk. |
| A36 | Actions | Attach images / files to a prompt | `SDKUserMessage` content blocks | `cc/routes.sessions.ts:32`; `cc/runner.ts:128` | Missing | Steer takes plain text only, up to 4000 chars. |
| A37 | Actions | `@`-mention files | control `file_suggestions` (`sdk.d.ts:4008`) | typed (live TUI) | Partial | No suggestions in the Boathouse input. |
| A38 | Actions | Bash mode (`!` prefix) | TUI input | typed (live TUI) | Partial | |
| A39 | Actions | Run in a git worktree | help `-w/--worktree` | `cc/runner.ts:730-747`; `cc/tools.ts:54-55` | Full | Boathouse creates its own worktree (a new one by default) instead of using the flag. |
| A40 | Actions | Health check (`doctor`) | help `doctor`; init `doctor` (terminal-only) | `cc/runner.ts:46-48,649-650`; `cc/cli.ts:29-45` | Partial | Boathouse only detects a missing CLI or a signed-out session. |
| A41 | Actions | Sign in / out / status, long-lived token | help `auth login/logout/status`, `setup-token` | `ui/claude-code/ReposSettings.tsx:58-59`; `cc/runner.ts:187-195,650`; `cc/index.ts:81-84` | Partial | The owner can choose the Claude login or an API key. A signed-out session tells the owner to run `claude` in Terminal; there is no in-app sign-in. |
| A42 | Actions | Update / install the CLI | help `update`, `install` | `cc/cli.ts:41-44` | N/A | Boathouse prefers the SDK's bundled binary, which ships with the app. |
| A43 | Actions | Background sessions (`--bg`, `agents`, `attach`, `logs`, `stop`, `rm`, `respawn`) | help | `cc/watch.ts:11-23`; `cc/termroutes.ts:61-107`; `cc/tools.ts:219-244` | Partial | Boathouse's own sessions run in the background and have attach (Terminal view), logs and stop equivalents. It reads `claude agents --json` only to watch its own sessions, and can't see sessions started elsewhere. |
| A44 | Actions | Cloud, teleport, remote control, desktop, IDE, Chrome | help `--cloud`, `--teleport`, `--environment`, `--remote-control`, `--desktop`, `--ide`, `--chrome` | — | N/A | These hand the session to another host; Boathouse is the host. |
| A45 | Actions | `import`, `gateway`, `auto-mode`, plugin authoring (`plugin init/eval/tag/test/validate`) | help | — | N/A | Setup and authoring tools, not part of a coding session. |

(A16 "enter plan mode" is tracked as control C03. A32 "skills" is tracked as slash row SL06.)

### Built-in slash commands

Every `init` command can be typed into the live terminal, or sent as message text. On the headless path, Boathouse drops `local_command_output` (`sdk.d.ts:5496`), so local commands give no visible reply there (see S25). `/model`, `/rename`, `/init`, `/doctor`, `/compact`, `/clear` and the review commands have their own rows above.

| # | Category | Claude Code item | Source of truth | Boathouse location | Status | Notes |
|---|---|---|---|---|---|---|
| SL01 | Slash | `/context`, `/usage`, `/extra-usage`, `/usage-credits`, `/insights`, `/recap` (reports) | init | typed | Partial | No native equivalents (S12-S15). |
| SL02 | Slash | `/config`, `/output-style`, `/autocompact`, `/effort`, `/fast` (session settings) | init | typed | Partial | No Boathouse controls (C12, C22, C30). |
| SL03 | Slash | `/mcp`, `/agents`, `/list-agents`, `/reload-plugins`, `/reload-skills`, `/skill-doctor` | init (`reload-plugins` is terminal-only) | typed | Partial | |
| SL04 | Slash | `/goal`, `/advisor`, `/team-onboarding`, `/import`, `/auto-mode-setup` | init | typed | Partial | |
| SL05 | Slash | `/color`, `/focus`, `/heapdump` | init (`color`, `focus` are terminal-only) | — | N/A | Terminal cosmetics and diagnostics. |
| SL06 | Slash | Bundled and user skills and custom commands (e.g. `simplify`, `debug`, `verify`, `batch`, `loop`, `schedule`, plugin skills) | init | `cc/runner.ts:520` | Partial | Loaded via `settingSources` and invoked by typing. There is no list or picker. |

### Surfaces

| # | Category | Claude Code item | Source of truth | Boathouse location | Status | Notes |
|---|---|---|---|---|---|---|
| S01 | Surfaces | Token streaming | help `--include-partial-messages`; `sdk.d.ts:1896` | `cc/runner.ts:518` (`includePartialMessages: false`); `ui/coding/hooks.ts:44-69` | Partial | The summary view updates once per finished message, polled every 1.5 s. Only the live terminal streams. |
| S02 | Surfaces | Assistant text | `SDKAssistantMessage` | `cc/runner.ts:239-241,598-601`; `ui/claude-code/events.ts:16`; `ui/coding/ActivityStream.tsx:36-41` | Full | On the live TUI path only the last message of each turn is recorded (Stop hook). |
| S03 | Surfaces | Thinking | `sdk.d.ts:1940` `thinking`; `:6390` `SDKThinkingTokensMessage` | `cc/runner.ts:238-248` | Partial | Thinking blocks are dropped from the summary. They are visible only in the live terminal. |
| S04 | Surfaces | Tool calls | `tool_use` blocks | `cc/runner.ts:242-248`; `ui/claude-code/events.ts:25-28`; `ui/coding/ActivityStream.tsx:24` | Partial | Hidden unless Dev mode is on. The live TUI path records no tool events (`cc/runner.ts:578-585` only sets the step line). |
| S05 | Surfaces | Tool results | `tool_result` blocks | `cc/runner.ts:252-255`; `ui/claude-code/events.ts:29-34` | Partial | Last 2 KB only, Dev mode only, headless only. |
| S06 | Surfaces | Diffs for Edit / Write / MultiEdit | edit tool inputs (`sdk-tools.d.ts`) | `cc/perms.ts:36-38`; `ToolCard.tsx:132` | Partial | The approval card shows 200-char old/new excerpts, and ToolCard shows raw JSON. Nothing renders an actual diff. |
| S07 | Surfaces | Files edited | `tool_use_result.filePath`; edit tool inputs | `cc/runner.ts:213-216,246-247,256-257,582-583`; `ui/claude-code/widgets.tsx:23` | Full | |
| S08 | Surfaces | Todo list (TodoWrite) | `sdk-tools.d.ts:28` | — | Missing | It appears only as a generic tool call, in Dev mode. |
| S09 | Surfaces | Permission prompt | `canUseTool` / `PermissionRequest` | `cc/prompts.ts:266-281`; `ui/coding/CodeSessionPage.tsx:46-66,172`; `cc/index.ts:74-75` | Full | Shown as a card in chat and a banner on the session page, with a phone push (`cc/prompts.ts:279`). |
| S10 | Surfaces | AskUserQuestion | `sdk-tools.d.ts:31` | `cc/prompts.ts:119-123`; `ui/claude-code/widgets.tsx:57` | Full | |
| S11 | Surfaces | Plan approval | `ExitPlanMode` | `cc/prompts.ts:262,268`; `cc/perms.ts:43` | Full | |
| S12 | Surfaces | Cost | `SDKResultMessage.total_cost_usd` | `cc/runner.ts:361-370`; `ui/claude-code/events.ts:24`; `ui/claude-code/widgets.tsx:24` | Partial | Dev mode only. Live TUI sessions have no cost at all ("cost n/a", `cc/tools.ts:26`). |
| S13 | Surfaces | Token usage | `ModelUsage` | `cc/runner.ts:267-306` | Partial | Recorded for usage and the budget, but not shown in the session UI. |
| S14 | Surfaces | Context window % | `sdk.d.ts:3089` `getContextUsage()`; init `context` | — | Missing | |
| S15 | Surfaces | Rate limits / plan usage | `sdk.d.ts:5870` `SDKRateLimitEvent`; init `usage` | `cc/runner.ts:603-608` | Partial | On the live TUI, a StopFailure becomes "Claude usage limit reached". The SDK's `rate_limit_event` is ignored, and there is no usage meter. |
| S16 | Surfaces | Status line | `statusLine` setting | `cc/runner.ts:204-212`; `ui/claude-code/widgets.tsx:22`; `ui/coding/CodeDockHost.tsx:4-8` | Partial | Boathouse shows its own step text. Claude Code's statusLine shows only in the Terminal view. The dock is deliberately cleared. |
| S17 | Surfaces | Notifications | `sdk.d.ts:5701` `SDKNotificationMessage`; `Notification` hook | `cc/runner.ts:589-594`; `cc/prompts.ts:77-81`; `cc/runner.ts:333-336` | Partial | Only `permission_prompt` notifications are acted on. |
| S18 | Surfaces | Turn errors | result error subtypes; `StopFailure` | `cc/runner.ts:371-377,412-416,603-614`; `ui/coding/CodeSessionPage.tsx:171` | Full | |
| S19 | Surfaces | API retry status | `sdk.d.ts:3649` `SDKAPIRetryMessage` | — | Missing | Retries look like silence, and the watchdog may then fail the session as stalled (`cc/watch.ts:71`). |
| S20 | Surfaces | Background shell output | `BashOutput`, `task_*` messages | — | Missing | Background tasks are off (A25). |
| S21 | Surfaces | Subagent activity | `parent_tool_use_id`; `SubagentStart/Stop`; help `--forward-subagent-text`; `sdk.d.ts:2116` | `cc/runner.ts:210`; `cc/perms.ts:20` | Partial | Shows only a "Delegating" step. Subagent messages are not grouped under their parent. |
| S22 | Surfaces | Tool progress (elapsed) | `sdk.d.ts:6403` `SDKToolProgressMessage` | `cc/runner.ts:259-261` | Full | Headless only. |
| S23 | Surfaces | Session init details (tools, MCP servers, commands, agents) | `system/init` message | `cc/runner.ts:229-234` | Partial | Keeps only the session id and model. |
| S24 | Surfaces | Compaction marker | `sdk.d.ts:3819` | — | Missing | |
| S25 | Surfaces | Local slash-command output | `sdk.d.ts:5496` `SDKLocalCommandOutputMessage` | — | Missing | On the headless path, typed `/context`, `/usage` and similar commands return nothing visible. |
| S26 | Surfaces | Prompt suggestions | help `--prompt-suggestions`; `sdk.d.ts:2106,5860` | — | Missing | |
| S27 | Surfaces | Permission denied by Claude Code (rules, auto mode) | `sdk.d.ts:5753` | — | Missing | Only Boathouse's own denials are noted (`cc/prompts.ts:206,296`). |
| S28 | Surfaces | Model refusal / fallback | `sdk.d.ts:5648` | — | Missing | |
| S29 | Surfaces | The TUI itself | interactive `claude` | `cc/runner.ts:623-710`; `cc/termroutes.ts:61-107`; `ui/coding/TermView.tsx:13-139` | Full | xterm over a websocket. Only the owner can type. Headless sessions get a read-only scrollback instead. |
| S30 | Surfaces | Session list and states | `/resume` list, `claude agents` | `cc/routes.sessions.ts:83-84`; `ui/coding/BotCoding.tsx:24-58`; `ui/coding/rows.ts:67-93` | Full | |
| S31 | Surfaces | Images in tool results | `tool_result` image blocks | `cc/runner.ts:221` | Missing | `textOf` keeps only the text blocks. |
| S32 | Surfaces | MCP elicitation / resources | `sdk.d.ts:1785` `onElicitation`, `:5371`, `:3237` | — | Missing | No elicitation handler. |
| S33 | Surfaces | Auth status / signed out | `sdk.d.ts:3762` `SDKAuthStatusMessage` | `cc/runner.ts:649-650,693,705` | Partial | Sign-in screens are detected by scraping the terminal text. |
| S34 | Surfaces | Workspace trust prompt | help `-p` note on the trust dialog | `cc/runner.ts:657-663` | Full | Detected; the session goes to waiting and the owner is pointed to the terminal. |
| S35 | Surfaces | Running / waiting / idle state | `session_state_changed` (`sdk.d.ts:6119`) | `cc/runner.ts:161-170`; `ui/coding/CodeSessionPage.tsx:169` | Full | Derived from SDK messages and hooks. |

### Controls

| # | Category | Claude Code item | Source of truth | Boathouse location | Status | Notes |
|---|---|---|---|---|---|---|
| C01 | Controls | Permission mode `default` | help `--permission-mode`; `sdk.d.ts:2532` | `cc/interactive.ts:7`; `cc/runner.ts:518` | Full | The "Ask" setting maps to `default`. |
| C02 | Controls | Permission mode `acceptEdits` | `sdk.d.ts:2532` | `cc/interactive.ts:7`; `cc/perms.ts:87`; `ui/claude-code/permissions.ts:5` | Full | "Auto" maps to `acceptEdits` in the TUI. Headless keeps `default` and auto-allows edits inside the session folder. |
| C03 | Controls | Permission mode `plan` / enter plan mode | help `--permission-mode plan`; `sdk-tools.d.ts:35` | `cc/interactive.ts:7`; `cc/runner.ts:518` | Missing | Modes map only to default and acceptEdits. Claude can still call EnterPlanMode on its own. |
| C04 | Controls | `bypassPermissions`, `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions` | help; `sdk.d.ts:2040` | `cc/runner.ts:174-178`; `cc/interactive.ts:21-24` | N/A | Forbidden by design. The Bot's Skip permissions covers attended sessions instead (`cc/prompts.ts:157-160`). |
| C05 | Controls | Permission mode `dontAsk` | `sdk.d.ts:2532` | — | Missing | |
| C06 | Controls | Permission mode `auto` (classifier) | help `--permission-mode auto`, `auto-mode` | `cc/prompts.ts:227-259` | Partial | Never passed to Claude Code. Boathouse's own autonomy judge plays that role. |
| C07 | Controls | Allowed tools | help `--allowedTools`; `sdk.d.ts:1617` | `cc/perms.ts:82-93`; `ui/claude-code/ReposSettings.tsx:134-144`; `cc/runner.ts:177` | Partial | Boathouse keeps its own allow list. The SDK option is refused because it bypasses `canUseTool`, and the list doesn't use Claude Code's rule syntax (`Bash(git *)`). |
| C08 | Controls | Disallowed tools | help `--disallowedTools`; `sdk.d.ts:1637` | `cc/runner.ts:459,518,636` | Partial | A fixed deny list (force push, hard reset, mail, Stripe) that can't be configured. |
| C09 | Controls | Built-in tool set | help `--tools`; `sdk.d.ts:1674` | — | Missing | |
| C10 | Controls | Model | help `--model`; `sdk.d.ts:1996`, `:3066` `supportedModels()` | `cc/store.ts:30,45`; `cc/tools.ts:56`; `cc/runner.ts:509,517`; `cc/interactive.ts:15` | Partial | Not on the desktop Claude Code page (`cc/store.ts:36`; `ReposSettings.tsx` has no model field). The schema field is free text, which breaks the "known set means select" UI rule. No model list. |
| C11 | Controls | Fallback model | help `--fallback-model`; `sdk.d.ts:1718` | — | Missing | |
| C12 | Controls | Effort | help `--effort`; `sdk.d.ts:1947`; init `effort` | — | Missing | |
| C13 | Controls | Thinking budget / display | `sdk.d.ts:1940,1956,2976` | — | Missing | |
| C14 | Controls | Max turns | `sdk.d.ts:1961` | `cc/store.ts:42`; `cc/watch.ts:70` | Partial | Boathouse caps minutes per turn, not the number of turns. |
| C15 | Controls | Max budget (USD) | help `--max-budget-usd` (print only); `sdk.d.ts:1966` | `cc/runner.ts:518,372,489-494`; `ui/claude-code/ReposSettings.tsx:51` | Partial | Enforced only on the headless path. The live TUI (the default) gets no budget flag, only Boathouse's usage check when a session starts or resumes. |
| C16 | Controls | Append to the system prompt | help `--append-system-prompt`; `sdk.d.ts:2451` | `cc/interactive.ts:10,15`; `cc/runner.ts:515` | Partial | Only Boathouse's fixed CARD_HINT. Headless sends it in the first message instead. |
| C17 | Controls | Replace the system prompt | help `--system-prompt` | — | Missing | |
| C18 | Controls | Setting sources | help `--setting-sources`; `sdk.d.ts:2300` | `cc/runner.ts:520` | Partial | Always user + project + local; not configurable. |
| C19 | Controls | MCP servers from the owner's config | `settingSources`; `mcp list` | `cc/runner.ts:520`; `cc/prompts.ts:219` | Partial | *Corrected in the spot-check, was Full.* The cited line only sets `settingSources`. Whether user and `.mcp.json` servers actually connect (including project approval) was not verified, and no status is shown. |
| C20 | Controls | MCP config / strict MCP | help `--mcp-config`, `--strict-mcp-config`; `sdk.d.ts:1991,2349` | — | Missing | |
| C21 | Controls | Extra settings file | help `--settings`; `sdk.d.ts:2260` | `cc/runner.ts:625,636,640` | Partial | Used only for Boathouse's own hooks and deny list. |
| C22 | Controls | Output style | init `output-style` | typed | Partial | |
| C24 | Controls | Environment variables | `sdk.d.ts:1694` | `cc/runner.ts:187-195,503` | Partial | The env has credentials stripped. The owner can't add variables. |
| C25 | Controls | Working directory | `sdk.d.ts:1631` | `cc/runner.ts:517,642,731-744` | Full | |
| C26 | Controls | Claude executable path | `sdk.d.ts:2013` | `cc/cli.ts:29-45`; `cc/runner.ts:520`; `ui/claude-code/ReposSettings.tsx:64-65` | Full | |
| C27 | Controls | Auth: API key vs Claude login | help `auth`, `setup-token`, `--bare` | `cc/runner.ts:187-195`; `cc/store.ts:44`; `ui/claude-code/ReposSettings.tsx:58-59` | Full | API-key mode always runs headless (`cc/runner.ts:510`). |
| C28 | Controls | Permission prompt handler | help `--permission-prompts`; `sdk.d.ts:1622,2045` | `cc/perms.ts:96-98`; `cc/runner.ts:518`; `cc/policy.ts:357-387` | Full | `canUseTool` on the headless path; PermissionRequest/PreToolUse hooks on the live TUI. |
| C29 | Controls | Verbose / debug | help `--verbose`, `-d/--debug`, `--debug-file`; `sdk.d.ts:2331,2336` | `cc/runner.ts:519` | Partial | The stderr tail is kept and shown in the log. There is no verbose or debug switch. |
| C30 | Controls | Autocompact window | help `--autocompact`; init `autocompact` | — | Missing | |
| C31 | Controls | Sandbox | `sdk.d.ts:2242` | — | Missing | |
| C32 | Controls | `--bare`, `--safe-mode`, `--restricted` | help | — | Missing | `--restricted` fits Boathouse's safety stance (code-running tools off by default, file tools confined to the working dirs). |
| C33 | Controls | Session persistence / fixed session id | help `--no-session-persistence`, `--session-id` | — | N/A | Boathouse needs persisted sessions in order to resume them. |
| C34 | Controls | Scripting formats | help `--json-schema`, `--output-format`, `--input-format`, `--replay-user-messages`; `sdk.d.ts:2009` | — | N/A | Scripting interfaces; Boathouse drives the SDK directly. |
| C35 | Controls | Cache, accessibility and host flags | help `--exclude-dynamic-system-prompt-sections`, `--system-prompt-snapshot`, `--ax-screen-reader`, `--betas`, `--file`, `--tmux` | — | N/A | Prompt-cache tuning, screen-reader rendering, cloud file download and tmux layout don't apply to an embedded host. |
| C36 | Controls | Disable slash commands | help `--disable-slash-commands` | — | Missing | |
| C37 | Controls | Per-session plugin dir / URL | help `--plugin-dir`, `--plugin-url` | — | Missing | |
| C38 | Controls | SendUserMessage tool | help `--brief` | — | Missing | |
| C39 | Controls | Run mode: live TUI vs headless (`-p`) | help `-p/--print` | `cc/runner.ts:510,623-710`; `cc/store.ts:24`; `ui/claude-code/ReposSettings.tsx:61-62` | Full | The setting's hint is out of date for Claude Code: it says approvals happen in the terminal and the Bot only hears back when the CLI exits. In fact PermissionRequest goes to Boathouse cards and each Stop reports a turn. |

(C23 "worktree" is tracked as action A39.)

## Top 10 gaps worth closing

1. **Interrupt from the desktop (A04).** Add an Interrupt button on the session page that calls the existing `POST /sessions/:id/interrupt`. Let Esc through to xterm while the Terminal view has focus, and move detach to the close button or another key.
2. **Show what the session is doing (S04-S06, S08).** Record `tool_use`/`tool_result` events from the PreToolUse/PostToolUse hooks on the live TUI path. Show tool rows outside Dev mode, render Edit/Write/MultiEdit as diffs, and render TodoWrite as a checklist.
3. **Owner-started sessions (A01).** Add `POST /api/claude-code/sessions` (repo select, prompt, worktree) and a "New session" action in the Coding tab that calls `create()`.
4. **Stop dropping SDK messages (S19, S24, S25, S15, S17).** In `cc/runner.ts` `handle()`, add `local_command_output`, `compact_boundary`, `api_retry`, `rate_limit_event` and `notification` as session notes. This also makes typed slash commands useful on the headless path, and stops retries from looking like a stall.
5. **Model and effort (C10, C12, A13).** Add a model select (`supportedModels()` or a fixed list) and an effort select to the Claude Code page and to `claude_code_start`. Pass `--effort`/`effort`, and use `setModel()` on headless sessions.
6. **Plan mode and per-session permission mode (C03, A14, A15).** Add `plan` to `CLI_MODE` and to the modes select. Offer a per-session mode switch through `setPermissionMode()` (headless), and add an "approve and auto-accept edits" option to the plan card.
7. **Budget on the live TUI (C15).** At each Stop hook, price `s.tokens` and stop the session once it passes `maxBudgetUsd`. Until then, label the setting as headless-only.
8. **Cost, tokens and context outside Dev mode (S12-S14).** Show cost and tokens on the session header for everyone, and add context % from `getContextUsage()` (headless) or the transcript's last usage line (TUI).
9. **Attachments (A36).** Accept images and files in `SessionInput` (paste or drop), and send them as SDK content blocks. For the TUI, write them to the worktree and mention the path.
10. **Rewind and fork (A10, A09).** Set `enableFileCheckpointing` and add "Rewind to here" on owner messages via `rewindFiles()`, plus "Branch from here" via `forkSession`/`--fork-session`.

Also worth noting:

- The whole Claude Code settings page, including the permission mode, budget and auth, renders only in Dev mode (`ui/claude-code/CodeAppView.tsx:30`).
- MCP status and management (A27, C19, C20) is the largest missing management area after the ten above.
- The "Session terminal" hint (C39) is out of date.

## Spot-check

16 of the 24 rows first marked Full were picked at random (Python `random.sample`, seed 20261130): A02, A05, A06, A18, A19, A39, C02, C19, C25, C26, C27, S10, S11, S18, S30, S35. Their cited lines were re-opened and checked against the claim.

- **15 confirmed** as cited.
- **1 corrected:** C19, "MCP servers from config", went from Full to Partial. `cc/runner.ts:520` shows that `settingSources` is set, not that MCP servers connect, and nothing in Boathouse shows their status.
- S35's citation was tightened from `rows.ts` to `cc/runner.ts:161-170` plus `CodeSessionPage.tsx:169`. Its status did not change.
- After the check, one Full row was added (C39). The final count is 24 Full rows.

## Limits of this audit

- **Not run:** no Boathouse server, Electron app or session was started. Statuses come from reading the code.
- **Typed slash commands on the headless path:** said to reach Claude Code because steer forwards text verbatim, but not exercised.
- **TUI-only commands:** commands outside the `init` list (rewind, memory, permissions, hooks UIs) were not checked against 2.1.332.
- **Other CLI agents:** Cursor and Codex sessions share the session page but were not audited.

## After (branch close-all-claude-code-aff1)

| | Full | Partial | Missing | N/A |
|---|---|---|---|---|
| Before | 24 | 54 | 36 | 8 |
| After | 59 | 43 | 12 | 8 |

The target was 0 Missing and 0 Partial. It was not reached; the rows below say what is left. Every row has one test in `cc/parity.test.ts`, driven through the routes, the Bot tools, the SDK fake or the fake pty plus hooks file. UI evidence is in `packages/desktop/src/test/codeParity.test.ts`. `parity S00` covers the generic fallback: any unknown SDK message becomes a visible note.

| # | Before | After | Evidence; what is left |
|---|---|---|---|
| A01 | Partial | **Full** | `parity A01` (parity.test.ts:114); POST /api/claude-code/sessions + New session form (CodeAppView) |
| A02 | Full | **Full** | `parity A02` (parity.test.ts:115) |
| A03 | Partial | **Partial** | `parity A03` (parity.test.ts:116); API and Bot only; the desktop input still sends now |
| A04 | Partial | **Full** | `parity A04` (parity.test.ts:117); Interrupt button; Esc reaches xterm while the terminal has focus |
| A05 | Full | **Full** | `parity A05` (parity.test.ts:118) |
| A06 | Full | **Full** | `parity A06` (parity.test.ts:119) |
| A07 | Partial | **Partial** | `parity A07` (parity.test.ts:120); internal fallback, not an owner choice |
| A08 | Partial | **Partial** | `parity A08` (parity.test.ts:121); no list of ~/.claude sessions |
| A09 | Missing | **Full** | `parity A09` (parity.test.ts:122); SDK forkSession on both paths; Branch / Branch from here |
| A10 | Missing | **Full** | `parity A10` (parity.test.ts:127); enableFileCheckpointing + rewindFiles; Rewind to here; terminal: Esc Esc now reaches the TUI |
| A11 | Partial | **Full** | `parity A11` (parity.test.ts:133); control compact + compact_boundary note |
| A12 | Partial | **Full** | `parity A12` (parity.test.ts:134); control clear + conversation_reset note |
| A13 | Partial | **Full** | `parity A13` (parity.test.ts:135); setModel / typed /model; Model select |
| A14 | Missing | **Full** | `parity A14` (parity.test.ts:136); setPermissionMode / Shift+Tab; mode select |
| A15 | Partial | **Partial** | `parity A15` (parity.test.ts:140); plan mode works; no approve-and-accept-edits choice on the plan card |
| A17 | Partial | **Partial** | `parity A17` (parity.test.ts:141); recovery only |
| A18 | Full | **Full** | `parity A18` (parity.test.ts:142) |
| A19 | Full | **Full** | `parity A19` (parity.test.ts:143) |
| A20 | Partial | **Partial** | `parity A20` (parity.test.ts:144); session-only; SDK updatedPermissions unused |
| A21 | Partial | **Partial** | `parity A21` (parity.test.ts:145); chat reply not forwarded as feedback |
| A22 | Partial | **Partial** | `parity A22` (parity.test.ts:146); typed |
| A23 | Missing | **Missing** | `parity A23` (parity.test.ts:147); no memory view |
| A24 | Partial | **Partial** | `parity A24` (parity.test.ts:148); typed |
| A25 | Missing | **Partial** | `parity A25` (parity.test.ts:149); owner sessions: background on, backgroundTasks/stopTask, task list (CLAUDE_CODE_DISABLE_BACKGROUND_TASKS stays on: a turn end must mean the work is done) |
| A26 | Missing | **Partial** | `parity A26` (parity.test.ts:153); agents discovered (supportedAgents); no picker / --agent |
| A27 | Missing | **Partial** | `parity A27` (parity.test.ts:154); status, toggle, reconnect; no add/remove |
| A28 | Missing | **Missing** | `parity A28` (parity.test.ts:158); no MCP OAuth |
| A29 | Partial | **Partial** | `parity A29` (parity.test.ts:159); 16 hooks injected, hook errors noted; no editor |
| A30 | Missing | **Partial** | `parity A30` (parity.test.ts:160); reloadPlugins only; no install/enable UI |
| A31 | Partial | **Partial** | `parity A31` (parity.test.ts:161); fixed deny list |
| A33 | Missing | **Partial** | `parity A33` (parity.test.ts:162); discovered via supportedCommands / probe; no autocomplete menu yet |
| A34 | Partial | **Partial** | `parity A34` (parity.test.ts:163); PATCH title; not written to Claude Code |
| A35 | Partial | **Partial** | `parity A35` (parity.test.ts:164); route only, transcript stays |
| A36 | Missing | **Full** | `parity A36` (parity.test.ts:165); images/PDFs as content blocks; other files (all files on the terminal) saved in .boathouse-attachments and named |
| A37 | Partial | **Partial** | `parity A37` (parity.test.ts:172); typed |
| A38 | Partial | **Partial** | `parity A38` (parity.test.ts:173); typed |
| A39 | Full | **Full** | `parity A39` (parity.test.ts:174) |
| A40 | Partial | **Partial** | `parity A40` (parity.test.ts:175); missing-CLI detection only |
| A41 | Partial | **Partial** | `parity A41` (parity.test.ts:176); no in-app sign-in |
| A42 | N/A | **N/A** | `parity A42` (parity.test.ts:177); bundled binary ships with the app |
| A43 | Partial | **Partial** | `parity A43` (parity.test.ts:178); own sessions only |
| A44 | N/A | **N/A** | `parity A44` (parity.test.ts:179); hands the session to another host; Boathouse is the host |
| A45 | N/A | **N/A** | `parity A45` (parity.test.ts:180); setup and authoring tools, not a coding session |
| SL01 | Partial | **Full** | `parity SL01` (parity.test.ts:182); local_command_output is the visible reply; native cost/tokens/context |
| SL02 | Partial | **Partial** | `parity SL02` (parity.test.ts:183); model/effort/mode selects; fast/autocompact via settings control, no UI |
| SL03 | Partial | **Partial** | `parity SL03` (parity.test.ts:184); reload + discovery; rest typed |
| SL04 | Partial | **Partial** | `parity SL04` (parity.test.ts:185); typed |
| SL05 | N/A | **N/A** | `parity SL05` (parity.test.ts:186); terminal cosmetics and diagnostics |
| SL06 | Partial | **Partial** | `parity SL06` (parity.test.ts:187); discovered; no picker |
| S01 | Partial | **Full** | `parity S01` (parity.test.ts:189); includePartialMessages + stream_event -> partial text |
| S02 | Full | **Full** | `parity S02` (parity.test.ts:190) |
| S03 | Partial | **Full** | `parity S03` (parity.test.ts:191); thinking events, collapsible |
| S04 | Partial | **Full** | `parity S04` (parity.test.ts:192); every owner; PreToolUse on the terminal |
| S05 | Partial | **Full** | `parity S05` (parity.test.ts:193); PostToolUse on the terminal; 2 KB tail |
| S06 | Partial | **Full** | `parity S06` (parity.test.ts:194); DiffView |
| S07 | Full | **Full** | `parity S07` (parity.test.ts:195) |
| S08 | Missing | **Full** | `parity S08` (parity.test.ts:196); TodoList checklist |
| S09 | Full | **Full** | `parity S09` (parity.test.ts:197) |
| S10 | Full | **Full** | `parity S10` (parity.test.ts:198) |
| S11 | Full | **Full** | `parity S11` (parity.test.ts:199) |
| S12 | Partial | **Full** | `parity S12` (parity.test.ts:200); every owner; terminal cost priced from the transcript (est.) |
| S13 | Partial | **Full** | `parity S13` (parity.test.ts:201); SessionStats |
| S14 | Missing | **Full** | `parity S14` (parity.test.ts:202); getContextUsage / last usage; transcript on the terminal |
| S15 | Partial | **Full** | `parity S15` (parity.test.ts:203); rate_limit_event note + header |
| S16 | Partial | **Partial** | `parity S16` (parity.test.ts:204); Claude Code's statusLine only in the Terminal view |
| S17 | Partial | **Full** | `parity S17` (parity.test.ts:205); notification messages noted |
| S18 | Full | **Full** | `parity S18` (parity.test.ts:206) |
| S19 | Missing | **Full** | `parity S19` (parity.test.ts:207); api_retry noted, step shows the retry |
| S20 | Missing | **Full** | `parity S20` (parity.test.ts:208); task_* notes, task list |
| S21 | Partial | **Full** | `parity S21` (parity.test.ts:209); parent_tool_use_id tag + Subagent badge; Subagent hooks |
| S22 | Full | **Full** | `parity S22` (parity.test.ts:210) |
| S23 | Partial | **Full** | `parity S23` (parity.test.ts:211); init tools/MCP/commands kept as caps |
| S24 | Missing | **Full** | `parity S24` (parity.test.ts:212) |
| S25 | Missing | **Full** | `parity S25` (parity.test.ts:213) |
| S26 | Missing | **Partial** | `parity S26` (parity.test.ts:214); handled, but promptSuggestions stays off (it costs a model call per turn) |
| S27 | Missing | **Full** | `parity S27` (parity.test.ts:215); permission_denied + PermissionDenied hook |
| S28 | Missing | **Full** | `parity S28` (parity.test.ts:216) |
| S29 | Full | **Full** | `parity S29` (parity.test.ts:217); terminal look unchanged |
| S30 | Full | **Full** | `parity S30` (parity.test.ts:218) |
| S31 | Missing | **Partial** | `parity S31` (parity.test.ts:219); images counted, not drawn |
| S32 | Missing | **Missing** | `parity S32` (parity.test.ts:220); no onElicitation handler |
| S33 | Partial | **Full** | `parity S33` (parity.test.ts:221); auth_status errors noted |
| S34 | Full | **Full** | `parity S34` (parity.test.ts:222) |
| S35 | Full | **Full** | `parity S35` (parity.test.ts:223) |
| C01 | Full | **Full** | `parity C01` (parity.test.ts:226) |
| C02 | Full | **Full** | `parity C02` (parity.test.ts:227); per-session control too |
| C03 | Missing | **Full** | `parity C03` (parity.test.ts:228); plan in settings, --permission-mode plan, control |
| C04 | N/A | **N/A** | `parity C04` (parity.test.ts:229); kept refused by design (anti-goal enforced in assertSafe): it approves without the owner; Skip permissions covers attended sessions |
| C05 | Missing | **Full** | `parity C05` (parity.test.ts:230); control on SDK sessions; terminal 409: not in the Shift+Tab cycle |
| C06 | Partial | **Partial** | `parity C06` (parity.test.ts:231); refused like bypass; Boathouse judge plays that role |
| C07 | Partial | **Partial** | `parity C07` (parity.test.ts:232); Boathouse list |
| C08 | Partial | **Partial** | `parity C08` (parity.test.ts:233); fixed list |
| C09 | Missing | **Missing** | `parity C09` (parity.test.ts:234) |
| C10 | Partial | **Full** | `parity C10` (parity.test.ts:235); supportedModels/probe -> Model select |
| C11 | Missing | **Missing** | `parity C11` (parity.test.ts:236) |
| C12 | Missing | **Full** | `parity C12` (parity.test.ts:237); settings, --effort/effort, applyFlagSettings, /effort |
| C13 | Missing | **Partial** | `parity C13` (parity.test.ts:241); setMaxThinkingTokens via route/Bot; no UI; terminal 409 |
| C14 | Partial | **Partial** | `parity C14` (parity.test.ts:242); minutes cap |
| C15 | Partial | **Full** | `parity C15` (parity.test.ts:243); terminal budget priced at each Stop |
| C16 | Partial | **Partial** | `parity C16` (parity.test.ts:250); fixed hint |
| C17 | Missing | **Missing** | `parity C17` (parity.test.ts:251) |
| C18 | Partial | **Partial** | `parity C18` (parity.test.ts:252); fixed |
| C19 | Partial | **Partial** | `parity C19` (parity.test.ts:253); status discovered, not drawn |
| C20 | Missing | **Missing** | `parity C20` (parity.test.ts:254) |
| C21 | Partial | **Partial** | `parity C21` (parity.test.ts:255); Boathouse hooks only |
| C22 | Partial | **Partial** | `parity C22` (parity.test.ts:256); control/typed; no UI |
| C24 | Partial | **Partial** | `parity C24` (parity.test.ts:257); not editable |
| C25 | Full | **Full** | `parity C25` (parity.test.ts:258) |
| C26 | Full | **Full** | `parity C26` (parity.test.ts:259) |
| C27 | Full | **Full** | `parity C27` (parity.test.ts:260) |
| C28 | Full | **Full** | `parity C28` (parity.test.ts:261) |
| C29 | Partial | **Partial** | `parity C29` (parity.test.ts:262); stderr tail |
| C30 | Missing | **Partial** | `parity C30` (parity.test.ts:263); settings control; no UI |
| C31 | Missing | **Missing** | `parity C31` (parity.test.ts:264) |
| C32 | Missing | **Missing** | `parity C32` (parity.test.ts:265) |
| C33 | N/A | **N/A** | `parity C33` (parity.test.ts:266); Boathouse needs persisted sessions to resume |
| C34 | N/A | **N/A** | `parity C34` (parity.test.ts:267); scripting interfaces; Boathouse drives the SDK |
| C35 | N/A | **N/A** | `parity C35` (parity.test.ts:268); prompt-cache, screen-reader and tmux flags |
| C36 | Missing | **Missing** | `parity C36` (parity.test.ts:269) |
| C37 | Missing | **Missing** | `parity C37` (parity.test.ts:270) |
| C38 | Missing | **Missing** | `parity C38` (parity.test.ts:271) |
| C39 | Full | **Full** | `parity C39` (parity.test.ts:272); hint fixed: approvals come to cards, each turn reports |

## T3 Code comparison

T3 Code (github.com/pingdotgg/t3code, HEAD 6c54e7d, read only) drives Claude Code through the Agent SDK (0.3.321): one long-lived `query()` per thread, a capability probe that calls `initializationResult()`, and `canUseTool` always on.

What T3 Code had that Boathouse lacked, now closed here: token and thinking streaming, `api_retry` and `rate_limit_event` items, image attachments as base64 blocks plus other files as saved paths, branching with SDK `forkSession`, live `setModel` and effort through `applyFlagSettings`, the TodoWrite list, `task_*` subagent events with `stopTask` and `backgroundTasks`, a context meter, and discovery by an idle probe (`probe()` in `cc/runner.ts`, which follows the same approach).

Still only in T3 Code:
- **Full access (`bypassPermissions`) and `auto` mode.** Refused here by design (C04, C06).
- **Per-turn git checkpoints and turn diffs.** T3 Code keeps refs and diffs between them. Boathouse uses SDK `rewindFiles` and per-edit diffs instead.
- **Edit from here.** T3 Code rolls the conversation back with `resumeSessionAt`. Boathouse offers Branch from here (fork) and Rewind to here (files).
- **Approval extras.** A typed reply declines with feedback (A21), and session-allow is written as SDK `updatedPermissions` (A20).
- **MCP extras.** MCP OAuth (A28) and an elicitation handler (S32).
- **A slash menu.** T3 Code merges the init commands with its own (A33: discovered here, no menu yet).
- **Prompt suggestions.** On in T3 Code; off here because each one is an extra model call (S26).
- **Other.** Multi-account through `CLAUDE_CONFIG_DIR`, AI-written commit and PR text, and side chats (`/btw`).
