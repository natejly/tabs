import path from 'node:path'

/** What the gate (canUseTool) is asked for one ACP tool call: the Claude tool the policy, cards and floors already know, with the exact command or absolute path. */
export interface GateCall { toolName: string; input: Record<string, unknown> }
/** An ACP ToolCall / ToolCallUpdate (fields are all optional on an update; the query merges them by toolCallId). */
export interface AcpTool { toolCallId: string; title?: string; kind?: string; status?: string; rawInput?: unknown; content?: { type?: string; path?: string; oldText?: string | null; newText?: string; content?: { type?: string; text?: string } }[]; locations?: { path?: string }[] }
type Rec = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const abs = (cwd: string, p: string): string => path.resolve(cwd, p)
const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {})
const first = (...v: unknown[]): string => v.map(str).find(Boolean) ?? ''
/** `/` is never "inside the folder": a call whose target we cannot read asks about the filesystem root instead of guessing it is safe. */
const UNKNOWN = '/'

/** Gate calls for one tool call. Unknown kinds (`other`, `think`, `switch_mode`) are named like an MCP tool, which the policy never auto-allows. */
export function gateCalls(cwd: string, t: AcpTool): GateCall[] {
  const raw = obj(t.rawInput)
  const locs = (t.locations ?? []).map((l) => str(l.path)).filter(Boolean)
  const title = str(t.title)
  const target = locs[0] || first(raw.path, raw.file_path) || UNKNOWN
  switch (t.kind) {
    case 'execute': {
      const c = Array.isArray(raw.command) ? raw.command.map(String).join(' ') : first(raw.command, raw.cmd)
      if (!c) return [{ toolName: 'mcp__acp__execute_unspecified', input: { title } }] // the agent's title is a label, not the command: never let the policy read it as one
      const wd = first(raw.cwd, raw.workdir)
      return [{ toolName: 'Bash', input: { command: wd && abs(cwd, wd) !== path.resolve(cwd) ? `cd ${abs(cwd, wd)} && ${c}` : c, ...(title && title !== c ? { description: title } : {}) } }]
    }
    case 'edit': {
      const diffs = (t.content ?? []).filter((c) => c.type === 'diff' && str(c.path))
      if (diffs.length) return diffs.map((d) => (d.oldText == null ? { toolName: 'Write', input: { file_path: abs(cwd, str(d.path)), content: str(d.newText) } } : { toolName: 'Edit', input: { file_path: abs(cwd, str(d.path)), old_string: str(d.oldText), new_string: str(d.newText) } }))
      return [{ toolName: 'Edit', input: { file_path: abs(cwd, target), old_string: '', new_string: '' } }]
    }
    case 'delete': return [{ toolName: 'Bash', input: { command: `rm ${abs(cwd, target)}` } }]
    case 'move': {
      const from = first(raw.from, raw.source, raw.path, locs[0]), to = first(raw.to, raw.destination, locs[1])
      return from && to ? [{ toolName: 'Bash', input: { command: `mv ${abs(cwd, from)} ${abs(cwd, to)}` } }] : [{ toolName: 'Edit', input: { file_path: UNKNOWN, old_string: '', new_string: title } }]
    }
    case 'read': return [{ toolName: 'Read', input: { file_path: abs(cwd, target) } }]
    case 'search': return [{ toolName: 'Grep', input: { pattern: first(raw.pattern, raw.query, title), path: abs(cwd, locs[0] || first(raw.path) || '.') } }]
    case 'fetch': return [{ toolName: 'WebFetch', input: { url: first(raw.url, title) } }]
    default: return [{ toolName: `mcp__acp__${title.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 48) || 'tool'}`, input: { ...(t.rawInput ? { input: t.rawInput } : {}), title } }]
  }
}

/** The transcript's tool_use blocks for a tool call (one per gate call; several for a multi-file edit, ids `<id>:<n>`). */
export function toolUse(cwd: string, t: AcpTool): { id: string; name: string; input: Rec }[] {
  const g = gateCalls(cwd, t)
  return g.map((c, i) => ({ id: g.length === 1 ? t.toolCallId : `${t.toolCallId}:${i}`, name: c.toolName, input: c.input }))
}

export type PermOption = { optionId: string; kind?: string; name?: string }
/**
 * The agent's own option for an allow or a deny. Allow is only ever `allow_once`: `allow_always` makes the agent remember a rule and stop asking, which would turn one approval into a standing
 * one that skips our gate (Boathouse's "Always allow" lives in its own policy). No suitable option = undefined, and the caller answers `cancelled` (a denial).
 */
export const pickOption = (options: PermOption[] | undefined, allow: boolean): PermOption | undefined => (options ?? []).find((o) => o.kind === (allow ? 'allow_once' : 'reject_once'))

/** Text of a tool result: the `content` blocks of a completed update. */
export const resultText = (t: AcpTool): string => (t.content ?? []).map((c) => (c.type === 'content' ? str(c.content?.text) : c.type === 'diff' ? `Edited ${str(c.path)}` : c.type === 'terminal' ? '' : '')).filter(Boolean).join('\n')
