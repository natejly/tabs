// Groups, folds and labels the work in a coding session: Boathouse's own implementation over its CodeEvent log. See THIRD_PARTY_NOTICES.md.
import { mcpToolLabel, type CodeAttachmentRef, type CodeEvent } from '@boathouse/protocol'
import { queuedLast } from '../../../lib/queueOrder'
import { boundaries, buildRows, drawable, type Row, type ToolRow } from './model'
import type { DiffLine } from '../diffModel'
import { foldAsks, settleAsks } from './asks'

/** Pure view model of the coding transcript: events to the rows the tab draws. The components decide nothing. */

export type Tone = 'command' | 'edit' | 'read' | 'search' | 'web' | 'tool' | 'agent' | 'thought'
export type Status = 'running' | 'ok' | 'error' | 'stopped'

export interface Work {
  seq: number
  id: string
  tone: Tone
  /** Collapsed one-line label, in the tense of the status. */
  label: string
  status: Status
  at: number
  end?: number
  /** Raw tool name (key/value body of an MCP call, the group icon). */
  name?: string
  command?: string
  file?: string
  paths?: string[]
  /** The row's verb ("Read") and what it acted on (a basename, a command's description or first line), drawn apart; `range` is a file read's line span. */
  verb?: string
  target?: string
  range?: string
  add?: number
  del?: number
  diff?: DiffLine[]
  input?: Record<string, unknown>
  output?: string
  exit?: number
  /** A thought's text. */
  text?: string
  /** A subagent's own message (not thinking): WorkRow shows it open, as markdown. */
  reply?: boolean
  /** Subagent card: what it was asked to do, and the calls made inside it. */
  detail?: string
  children?: Work[]
  /** Subagent card: the model its own messages reported (the first that said). */
  model?: string
  /** A background agent still running after its launch result: it lives until its task ends. */
  bg?: true
  /** A call made by a subagent that did not nest (no card found). */
  agent?: string
  /** Approval and automation notes folded into this call: a quiet line each under the row. */
  notes?: string[]
  /** Skip-permissions audit lines folded into this call: the row's tooltip. */
  audit?: string[]
  /** Whole lines of output the server left out before `output` (it keeps only the end). */
  cut?: number
  partial?: boolean
  /** Pictures the tool returned: thumbnails under the row. */
  images?: CodeAttachmentRef[]
}

export interface Approval { title: string; command?: string }
/** One file's net edits over a turn (Claude Code's Changes card). */
export interface FileChange { file: string; add: number; del: number; edits: number; diff: DiffLine[] }
export interface Changes { files: FileChange[]; add: number; del: number }
export type Item =
  | { kind: 'row'; seq: number; row: Row }
  | { kind: 'work'; seq: number; w: Work }
  | { kind: 'group'; seq: number; works: Work[]; label: string; failed: boolean; tone: Tone; add?: number; del?: number }
  | { kind: 'agents'; seq: number; agents: Work[]; label: string; status: string; active: boolean; failed: boolean; at: number; end?: number }
  | { kind: 'live'; seq: number; latest: Work; works: Work[]; thought?: string; /** When the open turn's first entry landed: the live row's elapsed clock. */ since?: number }
  | { kind: 'fold'; seq: number; label: string; items: Item[]; /** Tool calls behind the fold (thoughts not counted). */ calls?: number }
  | { kind: 'changes'; seq: number; c: Changes }
  | { kind: 'approval'; seq: number; a: Approval }

export interface Opts { engine?: string; /** The session is running a turn right now (drives the live row). */ live?: boolean; /** The session process is open (idle between turns too): background agents keep running. */ open?: boolean; /** The session waits on an approval; the call that raised it is drawn as the approval row, not as a tool. */ approval?: Approval; waitingPlan?: string; /** The question card the session waits on. */ asking?: string; paused?: boolean }

// ---------- small helpers ----------
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const one = (s: string, n = 200): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }
const ESC = String.fromCharCode(27)
// eslint-disable-next-line no-control-regex -- the point is to match escape sequences
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}\\][^\\u0007]*(?:\\u0007|${ESC}\\\\)`, 'g')
export const stripAnsi = (s: string): string => s.replace(ANSI, '')
const base = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p
/** A long name keeps its start and its end (the extension), the middle becomes an ellipsis; the row's tooltip carries the whole path. */
export const mid = (n: string, max = 36): string => { const a = [...n]; if (a.length <= max) return n; const tail = Math.floor((max - 1) / 2); return `${a.slice(0, max - 1 - tail).join('')}\u2026${a.slice(-tail).join('')}` }
const nameOf = (p: string): string => mid(base(p))
const lines = (s: string): string[] => { const l = s.split('\n'); if (l.at(-1) === '') l.pop(); return l }
const plural = (n: number, w: string, many = `${w}s`): string => `${n} ${n === 1 ? w : many}`

/** `bash -lc "pnpm test"` shows as `pnpm test`. */
export function commandText(c: string): string {
  const m = /^(?:\/\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1\s*$/.exec(c.trim())
  return (m ? m[2]! : c).trim()
}
/** "42s", "3m 05s", "1h 02m". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

const SEARCH = /^(Grep|Glob|LS|ls|find|search|ListDir|list_dir|grep|glob)$/
const WEB = /^(WebFetch|WebSearch|web_search|web_fetch)$/i
const READ = /^(Read|NotebookRead|read|view)$/

/** The tool name of an MCP call as people say it (protocol mcpToolLabel): Tabs' session tools in plain verbs, `mcp__github__create_issue` as "Create issue (github)". */
export function toolTitle(name: string): string {
  return mcpToolLabel(name) ?? name
}

function toneOf(r: ToolRow): Tone {
  if (r.name === 'Task' || r.name === 'Agent') return 'agent'
  if (r.command) return 'command'
  if (r.file) return 'edit'
  if (READ.test(r.name)) return 'read'
  if (SEARCH.test(r.name)) return 'search'
  if (WEB.test(r.name)) return 'web'
  return 'tool'
}

/** Added and removed lines of an edit call, with the lines themselves when the input survived the server's 2 KB cap (a cut input is a string). */
function editDiff(i: Record<string, unknown>): { add: number; del: number; diff: DiffLine[] } | undefined {
  const pairs: [string, string][] = Array.isArray(i.edits) ? i.edits.map((e) => [str(obj(e).old_string) ?? '', str(obj(e).new_string) ?? ''] as [string, string]) : [[str(i.old_string) ?? '', str(i.new_string) ?? str(i.content) ?? str(i.new_source) ?? '']]
  if (!pairs.some(([a, b]) => a || b)) return undefined
  const diff: DiffLine[] = []
  let add = 0
  let del = 0
  for (const [a, b] of pairs) {
    if (diff.length) diff.push({ kind: 'hunk', text: '…' })
    for (const l of a ? lines(a) : []) { del++; diff.push({ kind: 'del', text: l }) }
    for (const l of b ? lines(b) : []) { add++; diff.push({ kind: 'add', text: l }) }
  }
  return { add, del, diff: diff.slice(0, 60) }
}

/** A capitalised first word: the description is its own sentence, so no "Ran" in front. */
const IMPERATIVE = /^[A-Z][a-z]+(?:\s|$)/
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)
/** "lines 10-59" for a Read of a slice. */
export const readRange = (offset?: number, limit?: number): string => (offset !== undefined && limit !== undefined ? `lines ${offset}\u2013${offset + limit - 1}` : offset !== undefined ? `from line ${offset}` : `lines 1\u2013${limit}`)
const VERB: Record<'command' | 'edit' | 'read' | 'search' | 'web' | 'tool', [string, string, string]> = {
  command: ['Running', 'Ran', 'Failed'], edit: ['Editing', 'Edited', 'Failed to edit'], read: ['Reading', 'Read', 'Failed to read'],
  search: ['Searching', 'Searched', 'Search failed'], web: ['Fetching', 'Fetched', 'Failed to fetch'], tool: ['Using', 'Used', 'Failed'],
}

function workOf(r: ToolRow, at: number, end: number | undefined): Work {
  const tone = toneOf(r)
  const i = obj(r.input)
  const status: Status = r.status
  const w: Work = { seq: r.seq, id: r.id, tone, label: '', status, at, name: r.name, ...(end !== undefined ? { end } : {}), ...(r.agent ? { agent: r.agent } : {}), ...(r.notes?.length ? { notes: r.notes } : {}), ...(r.audit?.length ? { audit: r.audit } : {}), ...(r.cut !== undefined ? { cut: r.cut } : {}), ...(r.partial ? { partial: true } : {}), ...(r.images?.length ? { images: r.images } : {}) }
  const v = (k: 0 | 1 | 2) => VERB[tone === 'agent' || tone === 'thought' ? 'tool' : tone][k]
  const verb = status === 'running' ? v(0) : status === 'error' ? v(2) : v(1)
  const path = str(i.file_path) ?? str(i.path) ?? str(i.notebook_path) ?? str(i.filePath)
  const what = (s: string, target = s) => { w.verb = verb; w.target = target; return `${verb} ${s}` }
  if (r.tail) { w.output = stripAnsi(r.tail); const m = /^Exit code (\d+)/.exec(w.output); if (m) w.exit = Number(m[1]) }
  if (tone === 'command') { w.command = commandText(r.command!); const d = str(i.description)?.trim(); if (d && IMPERATIVE.test(d)) w.label = one(d, 100); else w.label = what(one(w.command), d ? one(d, 100) : one(w.command)) } // a description that already opens with a verb ("Run the tests") stands alone
  else if (tone === 'edit') {
    w.file = r.file
    w.label = what(nameOf(r.file!))
    const d = editDiff(i)
    if (d) { w.add = d.add; w.del = d.del; w.diff = d.diff }
  } else if (tone === 'read') { w.paths = path ? [path] : []; w.label = what(path ? nameOf(path) : 'a file'); const o = num(i.offset), n = num(i.limit); if (o !== undefined || n !== undefined) w.range = readRange(o, n) }
  else if (tone === 'search') {
    const q = str(i.pattern) ?? str(i.query) ?? str(i.glob)
    const where = path ? nameOf(path) : undefined
    w.label = what(`${q ? one(q, 60) : 'files'}${where ? ` in ${where}` : ''}`)
  } else if (tone === 'web') { const t = str(i.url) ?? str(i.query); w.label = what(t ? one(t.replace(/^https?:\/\//, ''), 80) : 'the web') }
  else if (tone === 'agent') {
    const t = str(i.description) ?? str(i.subagent_type) ?? 'Subagent'
    w.label = one(t, 80)
    const d = str(i.prompt)
    if (d) w.detail = d
  } else { w.label = name(r); w.input = i }
  if (tone !== 'tool') w.input = i
  return w
}
const name = (r: ToolRow): string => {
  const i = obj(r.input)
  const run = r.status === 'running'
  if (r.name === 'EnterWorktree') { const n = str(i.name) ?? (str(i.path) ? base(str(i.path)!) : undefined); return `${run ? 'Creating' : 'Created'} worktree${n ? ` ${n}` : ''}` }
  if (r.name === 'ExitWorktree') return run ? 'Leaving the worktree' : 'Left the worktree'
  const mcp = mcpToolLabel(r.name)
  return mcp ?? `${run ? 'Using' : 'Used'} ${r.name}` // an MCP label is already a phrase ("Start a helper"); a plain tool id follows Using/Used
}

/** Notes the server writes around a gated call. Folded into the call's row; the audit log keeps them as events. */
const DECISION = [
  { re: /^Waiting for approval: (\S+)/, say: () => null },
  { re: /^Approved: (\S+)/, say: () => 'Approved' },
  { re: /^Denied: (\S+)/, say: () => 'Denied' },
  { re: /^Skipped: (\S+) \(you steered\)/, say: () => 'Skipped: you steered' },
  { re: /^Auto-approved(?: by ([^:]+))?: (\S+)[^\n]*?(?: [\u2014-] ([^\n]+))?$/, say: (m: RegExpExecArray) => `Auto-approved${m[1] ? ` by ${m[1]}` : ''}${m[3] ? `: ${m[3]}` : ''}` },
]
const SHIPS = /^(?:Ships as a branch only|Not pushed: |Will go up as a pull request)/ // the old wording stays for sessions recorded before the plain one
/** Auto-approval audit notes: the server words them "Skip permissions: <what> (<detail>)" or "Skip permissions: approved <Tool>"; the tool name is not always in them, so they fold into the nearest call not yet claimed. */
const SKIP = /^(?:Skip permissions|Approved at start): (?:approved (\S+)$)?/
const NEAR = 3 // a note folds into a call at most this many rows away
/** Every wording of an auto-approval note. One that finds no call is dropped, never drawn: an orchestrating session logs these for subagent calls that have no row in the main transcript (hundreds of them), and the audit log keeps every one as an event. */
const AUTO = /^(?:Skip permissions|Approved at start): |^Auto-approved(?: by [^:]+)?: /

/** Folds approval notes ("Waiting for approval: X", "Approved: X", "Auto-approved by Bot: X ...") and the branch-only note into the tool row they are about, so the transcript shows work, not bookkeeping. An auto-approval note with no matching call is dropped; any other note with no call stays a plain row. A question's notes fold into its own row (asks.ts). */
export function foldNotes(rows: Row[]): Row[] {
  rows = foldAsks(rows)
  const tools = rows.map((r, i) => (r.kind === 'tool' ? i : -1)).filter((i) => i >= 0)
  if (!tools.length) return rows.some((r) => r.kind === 'note' && AUTO.test(r.text)) ? rows.filter((r) => !(r.kind === 'note' && AUTO.test(r.text))) : rows
  const drop = new Set<number>()
  const taken = new Set<number>()
  const nearest = (from: number, ok: (r: ToolRow, i: number) => boolean): number | undefined => tools.filter((i) => ok(rows[i] as ToolRow, i)).sort((a, b) => Math.abs(a - from) - Math.abs(b - from) || a - b)[0]
  const put = (i: number, line: string | null) => { if (line) { const t = rows[i] as ToolRow; t.notes = [...(t.notes ?? []), line] } }
  rows = rows.map((r) => (r.kind === 'tool' ? { ...r } : r)) // never mutate the rows the caller keeps
  rows.forEach((r, i) => {
    if (r.kind !== 'note') return
    const sk = SKIP.exec(r.text)
    if (sk) {
      const t = nearest(i, (x, k) => !taken.has(k) && Math.abs(k - i) <= NEAR && (!sk[1] || x.name === sk[1]))
      if (t === undefined) { drop.add(i); return }
      taken.add(t)
      const row = rows[t] as ToolRow
      row.audit = [...(row.audit ?? []), r.text.replace(/^Skip permissions: /, 'Skip permissions \u00b7 ')]
      drop.add(i)
      return
    }
    for (const d of DECISION) {
      const m = d.re.exec(r.text)
      if (!m) continue
      const name = m[m.length > 3 ? 2 : 1]!
      const t = nearest(i, (x, k) => x.name === name && (d.say(m) === null || !taken.has(k)))
      if (t === undefined) { if (AUTO.test(r.text)) drop.add(i); return }
      if (d.say(m) !== null) taken.add(t)
      put(t, d.say(m))
      drop.add(i)
      return
    }
    if (SHIPS.test(r.text)) { const t = nearest(i, (x) => x.name === 'EnterWorktree'); if (t !== undefined) { put(t, r.text); drop.add(i) } }
  })
  return rows.filter((_, i) => !drop.has(i))
}

// ---------- summary ----------
type Cls = 'command' | 'edit' | 'read' | 'search' | 'web' | 'other'
const clsOf = (t: Tone): Cls => (t === 'command' || t === 'edit' || t === 'read' || t === 'search' || t === 'web' ? t : 'other')
const PRIORITY: Cls[] = ['command', 'edit', 'read', 'search', 'web', 'other']
const clause = (c: Cls, ws: Work[]): string =>
  c === 'command' ? `Ran ${plural(ws.length, 'command')}`
    : c === 'edit' ? `Changed ${plural(new Set(ws.map((w) => w.file)).size, 'file')}`
    : c === 'read' ? `Read ${plural(ws.length, 'file')}`
    : c === 'search' ? `Searched code ${plural(ws.length, 'time')}`
    : c === 'web' ? `Searched the web ${plural(ws.length, 'time')}`
    : `Used ${plural(ws.length, 'tool')}`

/** "Ran 3 commands and read 5 files, performed 2 other actions": at most two clauses, the busiest kinds first, kept in the order they first happened. */
export function summarizeWorks(works: Work[]): string {
  const real = works.filter((w) => w.tone !== 'thought')
  if (!real.length) { const n = works.length; return n === 1 ? 'Thought' : `Thought (×${n})` }
  const by = new Map<Cls, Work[]>()
  for (const w of real) { const c = clsOf(w.tone); by.set(c, [...(by.get(c) ?? []), w]) }
  const order = [...by.keys()]
  const picked = PRIORITY.filter((c) => by.has(c)).slice(0, 2).sort((a, b) => order.indexOf(a) - order.indexOf(b))
  const left = real.filter((w) => !picked.includes(clsOf(w.tone))).length
  const parts = picked.map((c, i) => { const s = clause(c, by.get(c)!); return i ? s[0]!.toLowerCase() + s.slice(1) : s })
  return parts.join(' and ') + (left ? `, performed ${plural(left, 'other action')}` : '')
}

/** Per-file +/- of the edits in a run of work, subagents' included, in the order files were first touched. Only finished edits count: a failed or cut-off one may not have landed. */
export function changesOf(works: Work[]): Changes | undefined {
  const by = new Map<string, FileChange>()
  const walk = (ws: Work[]) => {
    for (const w of ws) {
      if (w.children) walk(w.children)
      if (w.tone !== 'edit' || !w.file || w.status !== 'ok') continue
      const f = by.get(w.file) ?? { file: w.file, add: 0, del: 0, edits: 0, diff: [] }
      f.add += w.add ?? 0; f.del += w.del ?? 0; f.edits++
      if (w.diff?.length) f.diff = [...f.diff, ...(f.diff.length ? [{ kind: 'hunk' as const, text: '…' }] : []), ...w.diff].slice(0, 200)
      by.set(w.file, f)
    }
  }
  walk(works)
  if (!by.size) return undefined
  const files = [...by.values()]
  return { files, add: files.reduce((n, f) => n + f.add, 0), del: files.reduce((n, f) => n + f.del, 0) }
}
/** Tool calls in a run, a subagent counting as one (its own calls are inside its card). */
export const callCount = (works: Work[]): number => works.filter((w) => w.tone !== 'thought').length

// ---------- building ----------
const isWork = (it: Work | Row): it is Work => 'tone' in it
const GROUPABLE = (w: Work): boolean => w.tone !== 'agent'

/** "2 done, 1 working", or "all done": the counts of a subagent group. */
export function summarizeAgents(agents: Work[]): string {
  const n = (s: Status) => agents.filter((a) => a.status === s).length
  if (n('ok') === agents.length) return 'all done'
  return ([[n('ok'), 'done'], [n('running'), 'working'], [n('error'), 'failed'], [n('stopped'), 'stopped']] as const).filter(([c]) => c).map(([c, l]) => `${c} ${l}`).join(', ')
}
/** Subagents launched side by side (consecutive, nothing between them) read as one card. */
function agentGroup(agents: Work[]): Item {
  const active = agents.some((a) => a.status === 'running')
  const ends = agents.map((a) => a.end)
  return { kind: 'agents', seq: agents[0]!.seq, agents, label: `${agents.length} subagents`, status: summarizeAgents(agents), active, failed: !active && agents.some((a) => a.status === 'error'), at: Math.min(...agents.map((a) => a.at)), ...(!active && ends.every((e) => e !== undefined) ? { end: Math.max(...(ends as number[])) } : {}) }
}

/** Consecutive work entries into groups of 2+ and plain rows. Consecutive subagents form their own group card; a lone one keeps its card. */
export function buildGroups(works: Work[]): Item[] {
  const out: Item[] = []
  let run: Work[] = []
  const flush = () => {
    if (run.length === 1) out.push({ kind: 'work', seq: run[0]!.seq, w: run[0]! })
    else if (run.length) { const last = run.filter((w) => w.tone !== 'thought').at(-1); const c = changesOf(run); out.push({ kind: 'group', seq: run[0]!.seq, works: run, label: summarizeWorks(run), failed: last?.status === 'error', tone: toneOfGroup(run), ...(c ? { add: c.add, del: c.del } : {}) }) }
    run = []
  }
  let agents: Work[] = []
  const flushAgents = () => { if (agents.length === 1) out.push({ kind: 'work', seq: agents[0]!.seq, w: agents[0]! }); else if (agents.length) out.push(agentGroup(agents)); agents = [] }
  for (const w of works) { if (GROUPABLE(w)) { flushAgents(); run.push(w) } else { flush(); agents.push(w) } }
  flush()
  flushAgents()
  return out
}
function toneOfGroup(ws: Work[]): Tone {
  const real = ws.filter((w) => w.tone !== 'thought')
  if (!real.length) return 'thought'
  const first = real[0]!.tone
  return real.every((w) => w.tone === first) ? first : 'tool'
}

type Entry = Work | Row
/** Consecutive work entries merge into groups; anything else (a message, a plan, an approval) breaks the run. */
function groupEntries(entries: Entry[]): Item[] {
  const out: Item[] = []
  let run: Work[] = []
  const flush = () => { out.push(...buildGroups(run)); run = [] }
  for (const e of entries) { if (isWork(e)) run.push(e); else { flush(); out.push({ kind: 'row', seq: e.seq, row: e }) } }
  flush()
  return out
}

export function buildTimeline(events: CodeEvent[], o: Opts = {}): Item[] {
  const rows = settleAsks(foldNotes(drawable(buildRows(events, { engine: o.engine, paused: o.paused }), o.waitingPlan)), o)
  const at = new Map(events.map((e) => [e.seq, e.at]))
  const dur = new Map(events.flatMap((e) => (e.kind === 'result' ? [[e.seq, { ms: e.durationMs, ok: e.subtype === 'success' }] as const] : [])))
  const cards = new Map<string, Work>()
  const entries: Entry[] = []
  const { dead } = boundaries(events) // an agent launched before the process died is gone, whatever its log says
  const settledBefore = rows.findLastIndex((r) => r.kind === 'turn') // work before the last finished turn that never got a result was cut off
  rows.forEach((r, idx) => {
    if (r.kind === 'tool') {
      const w = workOf(r, at.get(r.seq) ?? 0, r.endSeq !== undefined ? at.get(r.endSeq) : undefined)
      const bg = r.launched && o.open && r.seq > dead // a launched background agent outlives the turn: it ends with its task_end, not with the turn
      if (bg) w.bg = true
      if (w.status === 'running' && !bg && (!(o.live || o.approval) || idx < settledBefore)) w.status = 'stopped' // no result and nothing running: it was cut off
      if (w.tone === 'agent') { w.children = []; cards.set(w.id, w) }
      const host = r.agent || r.parent ? cardFor(cards, r.parent, r.agent) : undefined
      if (host) { host.children!.push(w); if (r.model && !host.model) host.model = r.model }
      else entries.push(w)
    } else if (r.kind === 'thought') {
      const w: Work = { seq: r.seq, id: `th${r.seq}`, tone: 'thought', label: one(r.text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#>~]+/g, ''), 160), status: 'ok', at: at.get(r.seq) ?? 0, text: r.text, ...(r.reply ? { reply: true } : {}), ...(r.agent ? { agent: r.agent } : {}) }
      const host = r.agent || r.parent ? cardFor(cards, r.parent, r.agent) : undefined
      if (host) { host.children!.push(w); if (r.model && !host.model) host.model = r.model }
      else entries.push(w)
    } else entries.push(r.kind === 'ask' ? { ...r, at: at.get(r.seq) } : r)
  })
  // A pending approval is its own row at the foot, in place of the call it raised.
  let tailApproval: Item | undefined
  if (o.approval) {
    const i = entries.findLastIndex((e) => isWork(e) && e.status === 'running' && e.tone !== 'agent')
    if (i >= 0) entries.splice(i, 1)
    tailApproval = { kind: 'approval', seq: Number.MAX_SAFE_INTEGER, a: o.approval }
  }
  // A cut-off card has no result: it ended with its last child.
  for (const c of cards.values()) { if (c.status === 'running' && !o.live && !c.bg) c.status = 'stopped'; const last = c.children!.at(-1); if (last && c.end === undefined && c.status !== 'running') c.end = last.end ?? last.at }
  const out: Item[] = []
  // Split into turns at each 'turn' row.
  let seg: Entry[] = []
  const settle = (turn: Row | undefined) => {
    const items = foldTurn(seg, turn && dur.get(turn.seq), turn ? at.get(turn.seq) : undefined)
    out.push(...items)
    const c = turn ? changesOf(seg.filter(isWork)) : undefined // what the finished turn changed, under its last words
    if (turn && c) out.push({ kind: 'changes', seq: turn.seq, c })
    if (turn) out.push({ kind: 'row', seq: turn.seq, row: turn })
    seg = []
  }
  for (const e of entries) { if (!isWork(e) && e.kind === 'turn') settle(e); else seg.push(e) }
  // The open segment: a live trailing run becomes one live row.
  const live = o.live ? liveTail(seg) : undefined
  if (live) { const since = turnStart(seg, at); out.push(...groupEntries(live.head), since ? { ...live.item, since } : live.item) }
  else out.push(...groupEntries(seg))
  const ordered = agentsLast(out)
  if (tailApproval) ordered.push(tailApproval)
  return queuedLast(ordered, (it) => it.kind === 'row' && it.row.kind === 'owner' && (it.row.queued || !!it.row.undelivered)) // an undelivered one keeps its place with its Retry; held messages sit below the live tail until delivered
}

const working = (it: Item): boolean => (it.kind === 'work' && it.w.tone === 'agent' && it.w.status === 'running') || (it.kind === 'agents' && it.active)
/** A subagent that is still running keeps its card at the foot of the transcript, below the rows that came after it; once it finishes it is no longer moved, so it settles where it started. Stable otherwise: the order of everything else is untouched. */
export function agentsLast(items: Item[]): Item[] {
  const run = items.filter(working)
  return run.length && run.length < items.length ? [...items.filter((i) => !working(i)), ...run] : [...items]
}

const sameLabel = (a: unknown, b: string | undefined): boolean => typeof a === 'string' && !!b && a.replace(/\s+/g, ' ').trim().slice(0, 40) === b
/** The subagent card a child call belongs to: by the Task call's id when the event has it, else (older logs) the running card of that subagent type. */
function cardFor(cards: Map<string, Work>, parent: string | undefined, agent: string | undefined): Work | undefined {
  if (parent && cards.has(parent)) return cards.get(parent)
  const all = [...cards.values()]
  const mine = all.filter((c) => sameLabel(c.input?.subagent_type, agent) || sameLabel(c.input?.description, agent))
  return mine.findLast((c) => c.status === 'running') ?? mine.at(-1) ?? all.findLast((c) => c.status === 'running') ?? all.at(-1)
}

/** After a turn settles, everything but its final assistant message (the work, the thoughts, the text before it) sits behind "Worked for 22s". Failed and cut-off turns stay open. */
function foldTurn(seg: Entry[], res: { ms: number; ok: boolean } | undefined, endAt: number | undefined): Item[] {
  const finalIdx = seg.findLastIndex((e) => !isWork(e) && e.kind === 'text')
  const stays = (e: Entry, i: number) => i === finalIdx || (!isWork(e) && e.kind !== 'text' && e.kind !== 'note') // the final text, the owner's messages and plans
  const first = seg.findIndex((e, i) => !stays(e, i))
  const hidden = seg.filter((e, i) => !stays(e, i))
  if (!res?.ok || finalIdx < 0 || !hidden.some(isWork) || hidden.some((e) => isWork(e) && e.tone === 'agent' && e.status === 'running')) return groupEntries(seg) // a subagent still running keeps its turn open
  const firstAt = Math.min(...hidden.map((e) => (isWork(e) ? e.at : Infinity)))
  const ms = res.ms > 0 ? res.ms : endAt && Number.isFinite(firstAt) ? endAt - firstAt : 0
  const label = ms > 0 ? `Worked for ${duration(ms)}` : 'Worked'
  const shown = seg.filter((e, i) => i > first && stays(e, i))
  return [...groupEntries(seg.slice(0, first)), { kind: 'fold', seq: hidden[0]!.seq, label, items: groupEntries(hidden), calls: callCount(hidden.filter(isWork)) }, ...groupEntries(shown)]
}

/** When the open turn began: the message that started it (Claude Code counts from the prompt), else its first entry. A held message is not a start. */
function turnStart(seg: Entry[], at: Map<number, number>): number | undefined {
  const first = seg.find((e) => isWork(e) || !(e.kind === 'owner' && (e.queued || e.undelivered)))
  return first && (isWork(first) ? first.at : at.get(first.seq)) || undefined
}

function liveTail(seg: Entry[]): { head: Entry[]; item: Extract<Item, { kind: 'live' }> } | undefined {
  let i = seg.length
  while (i > 0 && isWork(seg[i - 1]!) && (seg[i - 1] as Work).tone !== 'agent') i-- // a running subagent is its own card, not a line of the live row
  const works = seg.slice(i) as Work[]
  if (!works.length) return undefined
  const latest = works.findLast((w) => w.status === 'running') ?? works.at(-1)!
  const thought = latest.tone === 'thought' ? undefined : works.findLast((w) => w.tone === 'thought' && w.seq > (works.find((x) => x.tone !== 'thought')?.seq ?? 0) - 1)?.text
  return { head: seg.slice(0, i), item: { kind: 'live', seq: works[0]!.seq, latest, works, ...(thought ? { thought } : {}) } }
}


/**
 * "Show tool calls" off: drops the work (single calls, groups, subagent cards) and keeps everything else: messages, media, plans, approvals, turn ends.
 * A "Worked for 22s" fold is opened so the narration text inside it reads as plain text. The live row stays: it is the one activity line while a turn runs.
 */
export function withoutWork(items: Item[], keepFailed = false): Item[] {
  return items.flatMap((it): Item[] => {
    if (it.kind === 'work') return keepFailed && it.w.status !== 'ok' && it.w.status !== 'stopped' ? [it] : [] // "Hide successful": a call that failed (or still runs) stays
    if (it.kind === 'group') return keepFailed && it.failed ? [it] : []
    if (it.kind === 'agents') return keepFailed && it.failed ? [it] : []
    return it.kind === 'fold' ? withoutWork(it.items, keepFailed) : [it] // the Changes card stays: it is the turn's outcome, not its steps
  })
}

/** Zen for a coding transcript: of the assistant's text rows between two owner messages only the last stays. */
export function zenItems(items: Item[]): Item[] {
  const drop = new Set<number>()
  let seen = false
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!
    if (it.kind !== 'row') continue
    if (it.row.kind === 'owner') seen = false
    else if (it.row.kind === 'text') { if (seen) drop.add(i); else seen = true }
  }
  return drop.size ? items.filter((_, i) => !drop.has(i)) : items
}
