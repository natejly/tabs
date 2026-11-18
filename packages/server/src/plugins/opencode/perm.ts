import path from 'node:path'

/** One OpenCode tool call as the event stream described it (`session.tool.called`). */
export interface Call { name: string; input: Record<string, unknown> }
/** `permission.asked` data. */
export interface Asked { id: string; sessionID: string; action: string; resources: string[]; metadata?: Record<string, unknown>; source?: { type?: string; id?: string } }
export interface Rule { action: string; resource: string; effect: 'allow' | 'deny' | 'ask' }

/** OpenCode tool -> the Claude Code tool name that policy.ts, perms.ts and the approval cards already know. Gating then needs no second rulebook. */
const NAME: Record<string, string> = { shell: 'Bash', edit: 'Edit', write: 'Write', read: 'Read', glob: 'Glob', grep: 'Grep', webfetch: 'WebFetch', websearch: 'WebSearch' }
/** MCP tools are `<server>_<tool>`: gated like Claude's mcp__ tools (never auto-allowed). Anything else unknown keeps its own name and so lands on the shell surface. */
export const claudeName = (n: string): string => NAME[n] ?? (/^[a-z0-9-]+_.+/i.test(n) && !/^(opencode|experimental)_/.test(n) ? `mcp__${n.replace('_', '__')}` : n)

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const abs = (cwd: string, p: string): string => path.resolve(cwd, p)

/** The tool's input in Claude's field names (file_path, command, old_string...). Paths are made absolute against the session folder so the policy's "inside the worktree" check sees the real target. */
export function claudeInput(cwd: string, name: string, i: Record<string, unknown>): Record<string, unknown> {
  switch (name) {
    case 'shell': {
      const wd = str(i.workdir)
      const command = str(i.command)
      // The command runs in `workdir`, which can be anywhere: say so in the text the policy and the card read.
      return { command: wd && abs(cwd, wd) !== path.resolve(cwd) ? `cd ${abs(cwd, wd)} && ${command}` : command, ...(str(i.description) ? { description: str(i.description) } : {}) }
    }
    case 'edit': return { file_path: abs(cwd, str(i.path)), old_string: str(i.oldString), new_string: str(i.newString), ...(i.replaceAll === true ? { replace_all: true } : {}) }
    case 'write': return { file_path: abs(cwd, str(i.path)), content: str(i.content) }
    case 'read': return { file_path: abs(cwd, str(i.path) || '.') }
    case 'glob': return { pattern: str(i.pattern), path: abs(cwd, str(i.path) || '.') }
    case 'grep': return { pattern: str(i.pattern), path: abs(cwd, str(i.path) || '.') }
    case 'webfetch': return { url: str(i.url) }
    case 'websearch': return { query: str(i.query) }
    default: return i
  }
}

/** What to ask our gate for one OpenCode permission request. The tool call (when the stream told us about it) gives the exact command and path; otherwise the request's own resources do. */
export function toGateCall(cwd: string, a: Asked, call?: Call): { toolName: string; input: Record<string, unknown> } {
  if (call) return { toolName: claudeName(call.name), input: claudeInput(cwd, call.name, call.input) }
  const r = a.resources
  switch (a.action) {
    case 'shell': return { toolName: 'Bash', input: { command: r.join(' && ') } }
    case 'edit': return { toolName: 'Edit', input: { file_path: abs(cwd, r[0] ?? '') } }
    case 'read': case 'glob': case 'grep': return { toolName: claudeName(a.action), input: { file_path: abs(cwd, r[0] ?? '.'), path: abs(cwd, r[0] ?? '.') } }
    case 'external_directory': return { toolName: 'Read', input: { file_path: r[0] ?? '/' } } // the directory glob ("/etc/*"): outside the folder, so it always asks
    case 'webfetch': return { toolName: 'WebFetch', input: { url: r[0] ?? '' } }
    case 'websearch': return { toolName: 'WebSearch', input: { query: r[0] ?? '' } }
    default: return { toolName: claudeName(a.action), input: { resources: r } }
  }
}

/**
 * The ruleset a session is created with. Rules are last-match-wins and a session's rules sit above the agent's and the owner's config (the default `build` agent allows
 * everything), so `* ask` first puts every tool behind us. The denies remove what we cannot gate: Code Mode (`execute`) runs scripts with a bare `fetch`, subagents
 * run in child sessions with their own rules, and `question` would wait for a person we do not show. `deny` rules from Boathouse's floor (force push, hard reset...) come last.
 */
export function sessionRules(disallowed: readonly string[] = []): Rule[] {
  const floor: Rule[] = disallowed.flatMap((d) => { const m = /^Bash\((.+)\)$/.exec(d); return m ? [{ action: 'shell', resource: m[1]!, effect: 'deny' as const }] : [] })
  return [{ action: '*', resource: '*', effect: 'ask' }, ...['execute', 'subagent', 'question'].map((action) => ({ action, resource: '*', effect: 'deny' as const })), ...floor]
}

/** A Bot's model turn through OpenCode: every OpenCode tool is denied (shell, edit, read, web, subagents, Code Mode, the owner's own MCP servers), except our MCP server's tools, which only park a call for the agent loop. Last match wins. */
export const botRules = (server: string): Rule[] => [{ action: '*', resource: '*', effect: 'deny' }, { action: `${server}_*`, resource: '*', effect: 'allow' }]
