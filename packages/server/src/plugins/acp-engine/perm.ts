import os from 'node:os'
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

/** A call to one of the MCP servers Tabs passed on. The agent picks the kind, so "read" on such a call proves nothing: it is judged as one that can change things. Agents name these calls in their own ways (`mcp__docs__x`, `docs/x`, `docs_x`, "x (docs MCP Server)"). */
export function callsServer(t: AcpTool, names: readonly string[]): boolean {
  if (!names.length) return false
  const title = t.title ?? ''
  if (/\bmcp__|\bMCP server\b/i.test(title)) return true
  if ((t.locations ?? []).length) return false // a file in a folder of the same name
  const word = title.replace(/^(tool|call(ing)?|run(ning)?|use|using):?\s+/i, '').toLowerCase()
  return names.some((n) => word.startsWith(n) && /^(__?|[/:.]|\s*→\s*)\w/.test(word.slice(n.length)))
}

/** An ACP ToolCall / ToolCallUpdate (fields are all optional on an update; the query merges them by toolCallId). */
export interface AcpTool { toolCallId: string; title?: string; kind?: string; status?: string; rawInput?: unknown; content?: { type?: string; path?: string; oldText?: string | null; newText?: string; content?: { type?: string; text?: string } }[]; locations?: { path?: string }[] }
type Rec = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
/** `~`, `$HOME` and `~me` are the home folder, as the agent reads them (a literal `~` folder inside the worktree would hide ~/.ssh from the policy); `~name` is that user's folder beside it, which the policy asks about. */
const abs = (cwd: string, p: string): string => {
  const m = /^(~|\$HOME|\$\{HOME\}|~([\w.-]+))(?=\/|$)/.exec(p)
  if (!m) return path.resolve(cwd, p)
  const other = m[2] && m[2] !== os.userInfo().username
  return path.resolve(other ? path.join(path.dirname(os.homedir()), m[2]!) : os.homedir(), p.slice(m[0].length).replace(/^\//, ''))
}
const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {})
/** A word of a joined command line, quoted when it has anything a shell would split or expand, so the card shows (and the policy reads) the command the agent will really run. */
const quote = (w: string): string => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`)
const first = (...v: unknown[]): string => v.map(str).find(Boolean) ?? ''
/** `/` is never "inside the folder": a call whose target we cannot read asks about the filesystem root instead of guessing it is safe. */
const UNKNOWN = '/'
/** rawInput fields of an execute call the gate reads (or that cannot change what runs). Anything else makes the call "unspecified". */
const EXEC_FIELDS = new Set(['command', 'cmd', 'args', 'arguments', 'argv', 'cwd', 'workdir', 'directory', 'dir', 'description', 'timeout', 'timeout_ms', 'run_in_background'])

/** Gate calls for one tool call. Unknown kinds (`other`, `think`, `switch_mode`) are named like an MCP tool, which the policy never auto-allows. */
/**
 * A call the gate cannot state exactly: it is asked about as an unknown tool (never auto-allowed), with the agent's full rawInput on the card. This is the answer whenever
 * a rawInput field is not one the gate reads, or two fields that name the same thing disagree (command/cmd, a path and a location): the card must show everything the agent may run.
 */
const unspecified = (kind: string, title: string, raw: unknown): GateCall[] => [{ toolName: `mcp__acp__${kind}_unspecified`, input: { title, ...(raw === undefined ? {} : { input: raw }) } }]
const extra = (raw: Rec, ok: Set<string>): boolean => Object.keys(raw).some((k) => !ok.has(k))
/** Do the values present (set and not empty) all say the same thing? */
const agree = (...v: unknown[]): boolean => new Set(v.filter((x) => x !== undefined && x !== null && x !== '' && !(Array.isArray(x) && !x.length)).map((x) => JSON.stringify(x))).size <= 1
/** Does free text name a URL (or a host with a path) that is not `url`? The prompt of a fetch could otherwise point the agent somewhere the card never showed. */
function otherUrl(text: string, url: string): boolean {
  const norm = (x: string): string => { try { return new URL(/^[a-z]+:\/\//i.test(x) ? x : `https://${x}`).href } catch { return x } }
  const mine = norm(url)
  const found = text.match(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s"'<>)\]]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s"'<>)\]]*/gi) ?? []
  return found.some((f) => norm(f.replace(/[.,;:!?]+$/, '')) !== mine)
}
const BENIGN = ['description']
const OK = {
  delete: new Set(['path', 'file_path', ...BENIGN]),
  edit: new Set(['file_path', 'path', 'notebook_path', 'old_string', 'new_string', 'content', 'replace_all', ...BENIGN]),
  move: new Set(['from', 'source', 'path', 'to', 'destination', ...BENIGN]),
  fetch: new Set(['url', 'prompt', ...BENIGN]), // a method, body or headers change what is sent: not in this list
  read: new Set(['path', 'file_path', 'offset', 'limit', ...BENIGN]),
  search: new Set(['pattern', 'query', 'path', 'glob', 'include', 'type', 'output_mode', 'head_limit', 'multiline', '-i', '-n', '-A', '-B', '-C', ...BENIGN]),
}

/** Gate calls for one tool call. Unknown kinds (`other`, `think`, `switch_mode`) are named like an MCP tool, which the policy never auto-allows. */
export function gateCalls(cwd: string, t: AcpTool): GateCall[] {
  const raw = obj(t.rawInput)
  const rawIn = t.rawInput === undefined ? undefined : t.rawInput
  const locs = (t.locations ?? []).map((l) => str(l.path)).filter(Boolean)
  const title = str(t.title)
  const target = locs[0] || first(raw.path, raw.file_path) || UNKNOWN
  const absAll = (xs: string[]): string[] => xs.filter(Boolean).map((x) => abs(cwd, x))
  switch (t.kind) {
    case 'execute': {
      // Every field of rawInput is either read into the gate input or the call is unspecified: a field the gate does not know (env, a second directory), or two spellings that disagree, could change what runs.
      const unknown = Object.keys(raw).filter((k) => !EXEC_FIELDS.has(k))
      const argv = [raw.args, raw.arguments, raw.argv].find(Array.isArray) as unknown[] | undefined
      const head = Array.isArray(raw.command) ? raw.command.map((x) => quote(String(x))).join(' ') : first(raw.command, raw.cmd)
      const tail = argv?.every((x) => typeof x === 'string' || typeof x === 'number') ? argv.map((x) => quote(String(x))).join(' ') : undefined
      const disagree = !agree(raw.command, raw.cmd) || !agree(raw.args, raw.arguments, raw.argv) || !agree(...[raw.cwd, raw.workdir, raw.directory, raw.dir].map((x) => (typeof x === 'string' && x ? abs(cwd, x) : x)))
      if (!head || unknown.length || disagree || (argv && tail === undefined)) return unspecified('execute', title, rawIn) // a title is not a command
      const c = tail ? `${head} ${tail}` : head
      const wd = first(raw.cwd, raw.workdir, raw.directory, raw.dir)
      return [{ toolName: 'Bash', input: { command: wd && abs(cwd, wd) !== path.resolve(cwd) ? `cd ${quote(abs(cwd, wd))} && ${c}` : c, ...(title && title !== c ? { description: title } : {}) } }]
    }
    case 'edit': {
      const diffs = (t.content ?? []).filter((c) => c.type === 'diff' && str(c.path))
      const rawPaths = absAll([str(raw.file_path), str(raw.path), str(raw.notebook_path)])
      if (diffs.length) {
        const paths = new Set(diffs.map((d) => abs(cwd, str(d.path))))
        const one = diffs.length === 1 ? diffs[0]! : undefined
        const text = (v: unknown, want: unknown): boolean => v === undefined || (!!one && v === want)
        // the diff is what is asked about: a rawInput that names another file, or other text, is not hidden behind it
        if (extra(raw, OK.edit) || raw.replace_all === true || rawPaths.some((p) => !paths.has(p)) || !text(raw.new_string, one?.newText) || !text(raw.content, one?.newText) || !text(raw.old_string, one?.oldText ?? undefined)) return unspecified('edit', title, rawIn)
        return diffs.map((d) => (d.oldText == null ? { toolName: 'Write', input: { file_path: abs(cwd, str(d.path)), content: str(d.newText) } } : { toolName: 'Edit', input: { file_path: abs(cwd, str(d.path)), old_string: str(d.oldText), new_string: str(d.newText) } }))
      }
      if (extra(raw, OK.edit) || raw.replace_all === true || !agree(...rawPaths) || (locs.length && rawPaths.some((p) => !absAll(locs).includes(p)))) return unspecified('edit', title, rawIn)
      return (locs.length ? locs : [target]).map((l) => ({ toolName: 'Edit', input: { file_path: abs(cwd, l), old_string: '', new_string: '' } })) // every named file is asked about
    }
    case 'delete': {
      const rawPaths = absAll([str(raw.path), str(raw.file_path)])
      if (extra(raw, OK.delete) || !agree(...rawPaths) || (locs.length && rawPaths.some((p) => !absAll(locs).includes(p)))) return unspecified('delete', title, rawIn) // a recursive flag, or a path that is not the location shown
      return (locs.length ? locs : [target]).map((l) => ({ toolName: 'Bash', input: { command: `rm ${quote(abs(cwd, l))}` } }))
    }
    case 'move': {
      if (extra(raw, OK.move) || !agree(raw.from, raw.source, raw.path, locs[0]) || !agree(raw.to, raw.destination, locs[1]) || locs.length > 2) return unspecified('move', title, rawIn)
      const from = first(raw.from, raw.source, raw.path, locs[0]), to = first(raw.to, raw.destination, locs[1])
      return from && to ? [{ toolName: 'Bash', input: { command: `mv ${quote(abs(cwd, from))} ${quote(abs(cwd, to))}` } }] : unspecified('move', title, rawIn)
    }
    case 'read': {
      const rawPaths = absAll([str(raw.path), str(raw.file_path)])
      if (extra(raw, OK.read) || !agree(...rawPaths) || (locs.length && rawPaths.some((p) => !absAll(locs).includes(p)))) return unspecified('read', title, rawIn)
      return (locs.length ? locs : [target]).map((l) => ({ toolName: 'Read', input: { file_path: abs(cwd, l) } }))
    }
    case 'search': {
      const glob = str(raw.glob)
      if (extra(raw, OK.search) || !agree(raw.pattern, raw.query) || (locs.length && raw.path !== undefined && !absAll(locs).includes(abs(cwd, str(raw.path)))) || glob.startsWith('/') || glob.split('/').includes('..')) return unspecified('search', title, rawIn) // two patterns, or a glob that leaves the folder
      const pattern = first(raw.pattern, raw.query, title)
      return (locs.length ? locs : [first(raw.path) || '.']).map((l) => ({ toolName: 'Grep', input: { pattern, path: abs(cwd, l) } })) // every searched place is asked about, as for read
    }
    case 'fetch': {
      const u = first(raw.url), prompt = str(raw.prompt)
      if (!u || extra(raw, OK.fetch) || (raw.prompt !== undefined && typeof raw.prompt !== 'string') || otherUrl(prompt, u)) return unspecified('fetch', title, rawIn)
      return [{ toolName: 'WebFetch', input: { url: u, ...(prompt ? { prompt } : {}) } }] // the prompt travels with the call, so the card shows it and the approval covers it
    } // a title is not a URL; a method, body or header is not shown by a bare URL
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
