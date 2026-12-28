// Claude Code's own session surfaces: what it reports it offers, its own options and its mid-session controls.

/** What Claude Code itself reports for a session or a folder (system/init, supportedModels/Commands/Agents, mcpServerStatus, initializationResult). Never a hard-coded list. */
export interface CodeCaps {
  models?: { id: string; label: string; description?: string; efforts?: string[]; /** The exact model the row runs when its id is a short name ("default", "opus"). */ resolved?: string }[]
  commands?: { name: string; description?: string; hint?: string }[]
  agents?: { name: string; description?: string; model?: string }[]
  mcp?: { name: string; status: string; scope?: string; error?: string; tools?: number }[]
  tools?: string[]
  skills?: string[]
  plugins?: { name: string; path?: string; version?: string }[]
  outputStyle?: string
  outputStyles?: string[]
  /** The CLI's version, from init or the probe. */
  version?: string
  /** Where the answer came from: the live session, or an idle probe of the folder. */
  from: 'session' | 'probe'
  at: number
}

/** Claude Code's own permission modes Tabs runs. bypassPermissions and auto are never passed: both approve calls without Tabs' gate. */
export const CODE_CC_MODES = ['default', 'acceptEdits', 'plan', 'dontAsk'] as const
export type CodeCcMode = (typeof CODE_CC_MODES)[number]
export const CODE_CC_MODE_LABELS: Record<CodeCcMode, string> = { default: 'Normal', acceptEdits: 'Auto-accept edits', plan: 'Plan mode', dontAsk: "Don't ask" }
export const CODE_CC_MODE_HINTS: Record<CodeCcMode, string> = {
  default: 'Claude Code asks before edits and commands (through your Tabs cards)',
  acceptEdits: 'Claude Code accepts file edits on its own; commands still ask',
  plan: 'Claude Code plans first and changes nothing until you accept the plan',
  dontAsk: 'Anything not already allowed is denied without asking',
}

/** Claude Code's bypassPermissions (the CLI's --dangerously-skip-permissions): run only while the owner's `allowBypass` setting is on. Kept out of CODE_CC_MODES so no start option or settings file can reach it. auto stays refused. */
export const CODE_BYPASS_MODE = 'bypassPermissions' as const
export const CODE_BYPASS_LABEL = 'Full access'
export const CODE_BYPASS_HINT = 'Claude Code runs commands and edits without asking; Tabs\'s deny list still applies'

export const CODE_SETTING_SOURCES = ['user', 'project', 'local'] as const
export type CodeSettingSource = (typeof CODE_SETTING_SOURCES)[number]

/**
 * Per-session Claude Code options: the flags `claude` takes. Each one maps to an SDK option and to the live terminal's argv (claude-code/ccopts.ts).
 * The owner sets any of them when starting a session; a Bot may set only the ones that narrow what a session can do (ccopts.ts BOT_OK).
 */
export interface CodeCcOptions {
  mode?: CodeCcMode
  thinking?: { type: 'adaptive' | 'enabled' | 'disabled'; budgetTokens?: number }
  fallbackModel?: string
  /** Built-in tools the session may use (names like Read, Edit, Bash). Empty = no built-in tools. */
  tools?: string[]
  /** More tools to deny, in Claude Code rule syntax (`Bash(rm *)`, `WebFetch`). Added to Tabs's own deny list. */
  disallowedTools?: string[]
  systemPrompt?: { mode: 'append' | 'replace'; text: string }
  /** A custom agent (from .claude/agents or ~/.claude/agents) to run the main thread as. */
  agent?: string
  settingSources?: CodeSettingSource[]
  /** Extra folders the session may work in (absolute paths). */
  addDirs?: string[]
  /** Extra environment variables (names like FOO_BAR; credential-like names are refused). */
  env?: Record<string, string>
  maxTurns?: number
  /** Claude Code writes a debug log the session's Details can show. */
  debug?: boolean
  /** Claude Code's sandbox for Bash (file and network isolation). */
  sandbox?: boolean
  bare?: boolean
  restricted?: boolean
  safeMode?: boolean
  disableSlashCommands?: boolean
  /** Plugin folders (or .zip files) loaded for this session only. */
  pluginDirs?: string[]
  /** The SendUserMessage tool (--brief). */
  brief?: boolean
  outputStyle?: string
  /** An MCP config file for this session (absolute path), and whether only its servers load. */
  mcpConfig?: string
  strictMcp?: boolean
  /** A settings file for this session (absolute path). */
  settings?: string
  /** Claude Code suggests the next prompt after each turn (an extra model call per turn). */
  promptSuggestions?: boolean
  /** Subagents' own text and thinking show in the transcript. */
  forwardSubagentText?: boolean
  /** Auto-compact window: 'auto' or a token count. */
  autocompact?: 'auto' | number
  /** Start by continuing the most recent Claude Code conversation in this folder (as a fork, so it is never appended to). */
  continueLatest?: boolean
}

/** Mid-session controls: one shape for the route, the Bot's code tool and the tab. */
export type CodeControl =
  | { op: 'mode'; value: CodeCcMode | typeof CODE_BYPASS_MODE }
  | { op: 'thinking'; value: number | null }
  | { op: 'outputStyle'; value: string }
  | { op: 'fast'; value: boolean }
  | { op: 'autocompact'; value: boolean }
  | { op: 'compact' }
  | { op: 'background'; value?: string }
  | { op: 'stopTask'; value: string }
  | { op: 'mcpToggle'; name: string; enabled: boolean }
  | { op: 'mcpReconnect'; name: string }
  | { op: 'reloadPlugins' }
  | { op: 'addDir'; value: string }
  | { op: 'refreshCaps' }
export type CodeControlOp = CodeControl['op']
export interface CodeControlRes { ok: true; applied: 'now' | 'typed' | 'next-start'; result?: unknown }

/** A Claude Code background task or subagent run the session reported (task_* messages, Task hooks). */
export interface CodeTask { id: string; description: string; status: string; kind?: string; /** The Agent/Bash call that started it (task_started carries it): how a background agent's card learns it really ended. */ toolUseId?: string; /** A workflow run's script name (task_type local_workflow): the tab shows it as one "Workflow" row with Stop entire workflow. */ workflow?: string; /** The task whose agent launched this one: how agents group under their workflow. */ parentId?: string; /** Started by the Monitor tool: the CLI reports it as an ordinary shell. */ monitor?: true; /** Its tool call waits for it, so nothing runs behind the conversation. Gone once it moves to the background. */ foreground?: true; /** The CLI's own housekeeping or a live-update watcher: not activity. */ ambient?: true; /** When this run began (`at` is the last word on it). */ startedAt?: number; at: number }

/** An MCP server asks the owner for input (elicitation): a form, or a link to open (sign-in). */
export interface CodeElicit { id: string; server: string; message: string; mode: 'form' | 'url'; url?: string; fields?: { name: string; label: string; type: 'string' | 'number' | 'boolean' | 'enum'; options?: string[]; required?: boolean; description?: string }[] }
export interface CodeElicitAnswer { id: string; action: 'accept' | 'decline' | 'cancel'; content?: Record<string, string | number | boolean> }

/** The Claude Code setup a session runs with, for the tab's Setup view: memory files, hooks, permission rules, agents, plugins and MCP servers. Read from the settings files themselves. */
export interface CodeSetup {
  memory: { scope: 'user' | 'project' | 'local'; path: string; exists: boolean; bytes?: number; editable: boolean }[]
  hooks: { scope: 'user' | 'project' | 'local' | 'session'; event: string; matcher?: string; command: string }[]
  rules: { scope: 'user' | 'project' | 'local' | 'session'; kind: 'allow' | 'ask' | 'deny'; rule: string }[]
  agents: { scope: 'user' | 'project'; name: string; path: string; description?: string }[]
  statusLine?: string
}

/** Claude Code management outside a session: its MCP servers, plugins, background sessions, health and sign-in. */
export interface CodeCliPlugin { id: string; name: string; enabled: boolean; scope?: string; version?: string; marketplace?: string }
export interface CodeCliAgent { id: string; name?: string; cwd?: string; status?: string; startedAt?: string }
