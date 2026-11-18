import path from 'node:path'

/** What the gate (canUseTool) is asked for one ACP tool call: the Claude tool the policy, cards and floors already know, with the exact command or absolute path. */
export interface GateCall { toolName: string; input: Record<string, unknown> }
/** ACP calls the file path the agent edited a "location"; a malformed list or title must never throw inside the engine (a throw there would be swallowed and the call would run unwatched). */
/** ACP's tool call statuses. Anything else is not a status. */
export const STATUSES = new Set(['pending', 'in_progress', 'completed', 'failed'])
export function validTool(u: unknown): u is AcpTool {
  if (!u || typeof u !== 'object' || Array.isArray(u)) return false
  const t = u as Record<string, unknown>
  const s = (v: unknown, n: number): boolean => v === undefined || (typeof v === 'string' && v.length <= n)
  if (typeof t.toolCallId !== 'string' || !t.toolCallId || t.toolCallId.length > 200) return false
  if (!s(t.title, 2000) || !s(t.kind, 40) || !(t.status === undefined || (typeof t.status === 'string' && STATUSES.has(t.status)))) return false
  if (t.locations !== undefined && (!Array.isArray(t.locations) || t.locations.length > 200 || !t.locations.every((l) => l && typeof l === 'object' && typeof (l as { path?: unknown }).path === 'string' && (l as { path: string }).path.length <= 4096))) return false
  if (t.content !== undefined) {
    if (!Array.isArray(t.content) || t.content.length > 200) return false
    for (const c of t.content) {
      if (!c || typeof c !== 'object') return false
      const x = c as Record<string, unknown>
      if (!s(x.type, 40) || !s(x.path, 4096) || !s(x.newText, 5_000_000) || !(x.oldText === undefined || x.oldText === null || (typeof x.oldText === 'string' && x.oldText.length <= 5_000_000))) return false
      if (x.content !== undefined && (!x.content || typeof x.content !== 'object' || !s((x.content as { text?: unknown }).text, 5_000_000))) return false
    }
  }
  return true
}

/** Kinds that cannot change anything or reach out. An allow-list: everything else (execute, edit, delete, move, fetch, other, switch_mode, a kind not in the spec, no kind) counts as mutating. `think` is only harmless with nothing to run. */
export const isMutating = (t: AcpTool): boolean => !(t.kind === 'read' || t.kind === 'search' || (t.kind === 'think' && t.rawInput === undefined && !(t.locations ?? []).length))

/** An ACP ToolCall / ToolCallUpdate (fields are all optional on an update; the query merges them by toolCallId). */
export interface AcpTool { toolCallId: string; title?: string; kind?: string; status?: string; rawInput?: unknown; content?: { type?: string; path?: string; oldText?: string | null; newText?: string; content?: { type?: string; text?: string } }[]; locations?: { path?: string }[] }
type Rec = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const abs = (cwd: string, p: string): string => path.resolve(cwd, p)
const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {})
/** A word of a joined command line, quoted when it has anything a shell would split or expand, so the card shows (and the policy reads) the command the agent will really run. */
const quote = (w: string): string => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`)
const first = (...v: unknown[]): string => v.map(str).find(Boolean) ?? ''
/** `/` is never "inside the folder": a call whose target we cannot read asks about the filesystem root instead of guessing it is safe. */
const UNKNOWN = '/'
/** rawInput fields of an execute call the gate reads (or that cannot change what runs). Anything else makes the call "unspecified". */
const EXEC_FIELDS = new Set(['command', 'cmd', 'args', 'arguments', 'argv', 'cwd', 'workdir', 'directory', 'dir', 'description', 'timeout', 'timeout_ms', 'run_in_background'])

/** Gate calls for one tool call. Unknown kinds (`other`, `think`, `switch_mode`) are named like an MCP tool, which the policy never auto-allows. */
export function gateCalls(cwd: string, t: AcpTool): GateCall[] {
  const raw = obj(t.rawInput)
  const locs = (t.locations ?? []).map((l) => str(l.path)).filter(Boolean)
  const title = str(t.title)
  const target = locs[0] || first(raw.path, raw.file_path) || UNKNOWN
  switch (t.kind) {
    case 'execute': {
      // Every field of rawInput is either read into the gate input or the call is gated as unspecified with the raw input on the card: a field the gate does not know (args, env, a second directory) could change what runs.
      const unknown = Object.keys(raw).filter((k) => !EXEC_FIELDS.has(k))
      const argv = [raw.args, raw.arguments, raw.argv].find(Array.isArray) as unknown[] | undefined
      const head = Array.isArray(raw.command) ? raw.command.map((x) => quote(String(x))).join(' ') : first(raw.command, raw.cmd)
      const tail = argv?.every((x) => typeof x === 'string' || typeof x === 'number') ? argv.map((x) => quote(String(x))).join(' ') : undefined
      if (!head || unknown.length || (argv && tail === undefined)) return [{ toolName: 'mcp__acp__execute_unspecified', input: { title, ...(t.rawInput === undefined ? {} : { input: t.rawInput }) } }] // a title is not a command, and unknown fields are shown, not guessed
      const c = tail ? `${head} ${tail}` : head
      const wd = first(raw.cwd, raw.workdir, raw.directory, raw.dir)
      return [{ toolName: 'Bash', input: { command: wd && abs(cwd, wd) !== path.resolve(cwd) ? `cd ${quote(abs(cwd, wd))} && ${c}` : c, ...(title && title !== c ? { description: title } : {}) } }]
    }
    case 'edit': {
      const diffs = (t.content ?? []).filter((c) => c.type === 'diff' && str(c.path))
      if (diffs.length) return diffs.map((d) => (d.oldText == null ? { toolName: 'Write', input: { file_path: abs(cwd, str(d.path)), content: str(d.newText) } } : { toolName: 'Edit', input: { file_path: abs(cwd, str(d.path)), old_string: str(d.oldText), new_string: str(d.newText) } }))
      return (locs.length ? locs : [target]).map((l) => ({ toolName: 'Edit', input: { file_path: abs(cwd, l), old_string: '', new_string: '' } })) // every named file is asked about
    }
    case 'delete': return (locs.length ? locs : [target]).map((l) => ({ toolName: 'Bash', input: { command: `rm ${quote(abs(cwd, l))}` } }))
    case 'move': {
      const from = first(raw.from, raw.source, raw.path, locs[0]), to = first(raw.to, raw.destination, locs[1])
      return from && to ? [{ toolName: 'Bash', input: { command: `mv ${quote(abs(cwd, from))} ${quote(abs(cwd, to))}` } }] : [{ toolName: 'Edit', input: { file_path: UNKNOWN, old_string: '', new_string: title } }]
    }
    case 'read': return (locs.length ? locs : [target]).map((l) => ({ toolName: 'Read', input: { file_path: abs(cwd, l) } }))
    case 'search': return [{ toolName: 'Grep', input: { pattern: first(raw.pattern, raw.query, title), path: abs(cwd, locs[0] || first(raw.path) || '.') } }]
    case 'fetch': { const u = first(raw.url); return u ? [{ toolName: 'WebFetch', input: { url: u } }] : [{ toolName: 'mcp__acp__fetch_unspecified', input: { title } }] } // a title is not a URL: with none, never auto-allowed
    default: return [{ toolName: `mcp__acp__${title.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 48) || 'tool'}`, input: { ...(t.rawInput ? { input: t.rawInput } : {}), title } }]
  }
}

/** The transcript's tool_use blocks for a tool call (one per gate call; several for a multi-file edit, ids `<id>:<n>`). */
export function toolUse(cwd: string, t: AcpTool): { id: string; name: string; input: Rec }[] {
  const g = gateCalls(cwd, t)
  return g.map((c, i) => ({ id: g.length === 1 ? t.toolCallId : `${t.toolCallId}:${i}`, name: c.toolName, input: c.input }))
}

/** What an approval is bound to: the tool and its exact inputs (not the agent's changing label). */
export const keyOf = (calls: GateCall[]): string => JSON.stringify(calls.map((c) => ({ toolName: c.toolName, input: Object.fromEntries(Object.entries(c.input).filter(([k]) => k !== 'description')) })))

export type PermOption = { optionId: string; kind?: string; name?: string }
/**
 * The agent's own option for an allow or a deny. Allow is only ever `allow_once`: `allow_always` makes the agent remember a rule and stop asking, which would turn one approval into a standing
 * one that skips our gate (Boathouse's "Always allow" lives in its own policy). No suitable option = undefined, and the caller answers `cancelled` (a denial).
 */
export const pickOption = (options: PermOption[] | undefined, allow: boolean): PermOption | undefined => (options ?? []).find((o) => o.kind === (allow ? 'allow_once' : 'reject_once'))

/** Text of a tool result: the `content` blocks of a completed update. */
export const resultText = (t: AcpTool): string => (t.content ?? []).map((c) => (c.type === 'content' ? str(c.content?.text) : c.type === 'diff' ? `Edited ${str(c.path)}` : c.type === 'terminal' ? '' : '')).filter(Boolean).join('\n')
