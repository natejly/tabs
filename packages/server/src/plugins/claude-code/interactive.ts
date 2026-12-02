import type { CodePermissions } from '@boathouse/protocol'

/**
 * Configured permission mode -> the CLI's --permission-mode. Never bypassPermissions from config: not for 'skipPermissions' either (only a session the owner's bypass switch allowed, via claudeArgs `bypass`).
 * ponytail: 'allowed' (a tool allowlist) has no CLI flag equivalent here, so it runs as 'default' and the owner approves in the terminal.
 */
export const CLI_MODE: Record<CodePermissions['mode'], 'default' | 'acceptEdits'> = { ask: 'default', auto: 'acceptEdits', allowed: 'default' }

/** Appended to every Bot-launched session's system prompt: each shell command is its own owner approval card. */
export const CARD_HINT = 'Tabs asks the owner before each shell command, so every Bash call is a separate approval card. Combine related checks into ONE Bash command (e.g. `which pandoc; pandoc --version; ls ~/Downloads`) instead of several, and prefer the Read, Glob and Grep tools for files inside the working directory.'

/** Interactive `claude` argv: the prompt is the positional argument, so the TUI starts working at once. */
export function claudeArgs(o: { prompt: string; mode: CodePermissions['mode']; model?: string; effort?: string; cont?: boolean; resume?: string; /** With `resume`: `--fork-session`, a new session id (an adopted native session). */ fork?: boolean; settings?: string; addDirs?: string[]; /** The owner's global Claude Code setup is wanted (the global-setup switch on the Claude Code app page). Default: project and local sources only, no MCP servers from user config. */ global?: boolean; /** Owner-started session: no appended system prompt. */ plain?: boolean; /** Tabs's own MCP server (browsermcp.ts): a 0600 file, never the bearer in argv. */ mcpConfig?: string; /** The session's own Claude Code mode (ccopts.ts); wins over the configured one. */ ccMode?: string; /** The session's system prompt option already carries the card hint (ccopts.ccArgs). */ noHint?: boolean; /** The session's other Claude Code flags (ccopts.ccArgs). */ extra?: string[]; /** The owner's bypass switch allowed this session (bypass.ts): ccMode may be bypassPermissions. */ bypass?: boolean }): string[] {
  const again = o.resume && /^[\w-]{8,64}$/.test(o.resume) ? ['--resume', o.resume, ...(o.fork ? ['--fork-session'] : [])] : o.cont ? ['--continue'] : []
  const args = ['--permission-mode', o.ccMode ?? CLI_MODE[o.mode] ?? 'default', ...(o.model ? ['--model', o.model] : []), ...(o.effort ? ['--effort', o.effort] : []), ...again, ...(o.addDirs ?? []).flatMap((d) => ['--add-dir', d]), ...(o.settings ? ['--settings', o.settings] : []), ...(o.global ? [] : ['--setting-sources', 'project,local', '--strict-mcp-config']), ...(o.mcpConfig ? ['--mcp-config', o.mcpConfig] : []), ...(o.plain || o.noHint ? [] : ['--append-system-prompt', CARD_HINT]), ...(o.extra ?? []), '--', o.prompt]
  assertSafeArgs(args, o.bypass)
  return args
}

/** Should the pty start with `--continue`? Not after /clear (clearctx.ts): that would pick the folder's last conversation back up. */
export const continuesFolder = (s: { startedAt?: number; cleared?: true }): boolean => !!s.startedAt && !s.cleared

/** Same anti-goal as the SDK path's assertSafe, for argv. `bypass`: the one allowed form is `--permission-mode bypassPermissions` (never the dangerously flags). */
export function assertSafeArgs(args: string[], bypass = false): void {
  const head = args.slice(0, args.indexOf('--') < 0 ? args.length : args.indexOf('--'))
  const ok = (a: string, i: number): boolean => bypass && a === 'bypassPermissions' && head[i - 1] === '--permission-mode'
  if (head.some((a, i) => /dangerously-skip-permissions|allow-dangerously|bypassPermissions/i.test(a) && !ok(a, i))) throw new Error('bypassPermissions is not allowed')
}
