import type { Agent, AgentStatus, Entry, EntryBody } from '@boathouse/protocol'
import { botToolKind } from './exchanges'

/** An ask_bot card entry carrying the tool calls that ran inside it (their `via` is its toolUseId). */
export type WithNested = Entry & { nested?: Entry[] }
export type RenderItem =
  | { type: 'entry'; entry: WithNested }
  | { type: 'tools'; entries: Entry[]; summary: string; note?: string }
  | { type: 'subagent'; taskId: string; title: string; entries: Entry[] }

type ToolBody = Extract<EntryBody, { kind: 'tool_call' }>
const isTool = (e: Entry): e is Entry & { body: ToolBody } => e.body.kind === 'tool_call'

const trunc = (s: string, n = 60) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n - 1)}…` : one
}
const str = (input: unknown, ...keys: string[]): string => {
  const o = (input ?? {}) as Record<string, unknown>
  for (const k of keys) if (typeof o[k] === 'string' && o[k]) return o[k] as string
  return ''
}

type Category = 'command' | 'file' | 'web' | 'memory' | 'other'
const category = (name: string): Category =>
  name === 'box_shell' || name === 'host_shell' ? 'command'
  : /_(read_file|list_directory|write_file)$/.test(name) ? 'file'
  : name === 'web_search' || name === 'web_fetch' ? 'web'
  : name.startsWith('memory_') || name === 'conversation_search' ? 'memory'
  : 'other'

/** Compact past-tense label for one finished/any tool call, e.g. "Ran `ls -la`". */
export function toolLabel(name: string, input: unknown): string {
  switch (name) {
    case 'box_shell': case 'host_shell': return `Ran \`${trunc(str(input, 'command'))}\``
    case 'box_read_file': case 'host_read_file': return `Read ${str(input, 'path')}`.trim()
    case 'box_list_directory': case 'host_list_directory': return `Listed ${str(input, 'path') || 'a directory'}`
    case 'box_write_file': case 'host_write_file': return `Wrote ${str(input, 'path')}`.trim()
    case 'host_session_start': return `Started terminal session ${str(input, 'name')}`
    case 'host_session_send': return `Typed into terminal session ${str(input, 'name')}`
    case 'host_session_read': return `Read terminal session ${str(input, 'name')}`
    case 'host_session_stop': return `Stopped terminal session ${str(input, 'name')}`
    case 'web_search': return `Searched the web for ${trunc(str(input, 'query'))}`.trim()
    case 'web_fetch': return `Fetched ${trunc(str(input, 'url'), 80)}`.trim()
    case 'memory_note': return 'Saved a memory'
    case 'memory_recall': return 'Searched memories'
    case 'memory_nap': return 'Compressed memories'
    case 'memory_zoom': return 'Opened a memory'
    case 'memory_forget': return 'Dropped a memory summary'
    case 'conversation_search': return 'Searched past conversations'
    case 'spawn_subagent': return 'Started a subagent'
    case 'write_document': return 'Wrote a document'
    case 'canvas_create': return 'Made a canvas'
    case 'canvas_edit': return 'Edited a canvas'
    case 'canvas_read': return 'Read a canvas'
    case 'canvas_list': return 'Listed canvases'
    case 'file_create': return 'Made a file'
    case 'file_edit': return 'Edited a file'
    case 'file_read': return 'Read a file'
    case 'file_list': return 'Listed files'
    case 'routine_create': return 'Created a routine'
    case 'routine_update': return 'Updated a routine'
    case 'routine_delete': return 'Deleted a routine'
    case 'routine_list': return 'Listed routines'
    case 'routine_report': return 'Reported to you'
    default: return name
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** "Ran 4 commands", "Read 3 files", "Searched the web 2 times", mixed -> "Used 5 tools". One tool -> its own label. */
export function summarizeTools(tools: Entry[]): string {
  const calls = tools.filter(isTool).map((e) => e.body)
  if (calls.length === 0) return ''
  if (calls.length === 1) return toolLabel(calls[0].name, calls[0].input)
  const cats = new Set(calls.map((c) => category(c.name)))
  const n = calls.length
  if (cats.size === 1) {
    const [cat] = [...cats]
    if (cat === 'command') return `Ran ${plural(n, 'command', 'commands')}`
    if (cat === 'file') {
      return calls.every((c) => /_(read_file|list_directory)$/.test(c.name)) ? `Read ${plural(n, 'file', 'files')}` : `Worked with ${plural(n, 'file', 'files')}`
    }
    if (cat === 'web') {
      return calls.every((c) => c.name === 'web_fetch') ? `Fetched ${plural(n, 'page', 'pages')}` : `Searched the web ${n} times`
    }
    if (cat === 'memory') return `Used memory ${n} times`
  }
  return `Used ${n} tools`
}

/** Bot-to-Bot cards (message_bot / ask_bot) render on their own, never inside a "Ran 3 commands" group. */
const isBotCard = (e: Entry): boolean => e.body.kind === 'tool_call' && botToolKind(e.body.name, e.body.input) !== null

const subKey = (e: Entry): string =>
  e.sessionId.startsWith('sub:') ? e.sessionId.slice(4)
  : e.body.kind === 'task_event' && e.body.taskKind === 'subagent' ? e.body.taskId
  : ''

/**
 * Folds a tool_call run into one group. assistant_text/thinking between tool calls fold in too;
 * trailing ones (the final answer, even streaming) stay normal entries after the group.
 * Calls made inside an ask_bot nest under its card.
 * A subagent transcript (`sub:<taskId>`) stays out of the owner chat unless `tweaker`, then folds under the spawn.
 */
export function groupEntries(entries: Entry[], tweaker = false): RenderItem[] {
  const buckets = new Map<string, Entry[]>()
  const main: Entry[] = []
  for (const e of entries) {
    const key = subKey(e)
    if (key) {
      if (tweaker) (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(e)
      continue
    }
    main.push(e)
  }
  const asks = new Set(main.flatMap((e) => (e.body.kind === 'tool_call' && botToolKind(e.body.name, e.body.input) === 'ask' ? [e.body.toolUseId] : [])))
  const nested = new Map<string, Entry[]>()
  for (const e of entries) if (e.body.kind === 'tool_call' && e.body.via && asks.has(e.body.via)) nested.set(e.body.via, [...(nested.get(e.body.via) ?? []), e])
  const out: RenderItem[] = []
  let run: Entry[] = []
  let held: Entry[] = []
  const flush = () => {
    if (run.length) {
      const last = run.filter((e) => e.body.kind === 'assistant_text').pop()
      const note = last && last.body.kind === 'assistant_text' && last.body.text ? trunc(last.body.text, 80) : undefined
      out.push({ type: 'tools', entries: run, summary: summarizeTools(run), ...(note ? { note } : {}) })
      if (tweaker) {
        for (const e of run) {
          const id = e.body.kind === 'tool_call' ? e.body.taskId : undefined
          const ents = id ? buckets.get(id) : undefined
          if (!id || !ents) continue
          const ev = ents.find((x) => x.body.kind === 'task_event')
          const title = ev?.body.kind === 'task_event' ? ev.body.title : 'Subagent'
          out.push({ type: 'subagent', taskId: id, title, entries: ents })
          buckets.delete(id)
        }
      }
    }
    for (const entry of held) out.push({ type: 'entry', entry })
    run = []
    held = []
  }
  for (const entry of main) {
    const b = entry.body
    if (b.kind === 'tool_call' && b.via && asks.has(b.via)) continue
    if (isBotCard(entry)) {
      flush()
      const id = (entry.body as ToolBody).toolUseId
      out.push({ type: 'entry', entry: asks.has(id) ? Object.assign({}, entry, { nested: nested.get(id) ?? [] }) : entry })
    } else if (isTool(entry)) { run.push(...held, entry); held = [] }
    else if (run.length && (entry.body.kind === 'assistant_text' || entry.body.kind === 'thinking')) held.push(entry)
    else { flush(); out.push({ type: 'entry', entry }) }
  }
  flush()
  return out
}

/** Unattended approval that will auto-expire (show a countdown). */
export function isExpiring(body: unknown): boolean {
  const b = body as { kind?: string; unattended?: boolean; status?: string; expiresAt?: number } | null
  return !!b && b.kind === 'approval' && b.unattended === true && b.status === 'pending' && typeof b.expiresAt === 'number'
}

/** Subsequence match score (higher is better); -1 when `query` is not a subsequence of `text`. Empty query -> 0. */
export function fuzzyMatch(query: string, text: string): number {
  const q = query.trim().toLowerCase()
  if (!q) return 0
  const t = text.toLowerCase()
  let score = 0
  let ti = 0
  let prev = -2
  for (const ch of q) {
    const idx = t.indexOf(ch, ti)
    if (idx < 0) return -1
    score += 1
    if (idx === prev + 1) score += 5
    if (idx === 0) score += 15
    else if (/[\s\-_/.]/.test(t[idx - 1])) score += 8
    score -= Math.min(3, (idx - ti) * 0.1)
    prev = idx
    ti = idx + 1
  }
  if (t.startsWith(q)) score += 20
  return score - t.length * 0.05
}

/** Every word of the query starts some word of the role ("mail cal" finds "Mail & calendar"). */
export function roleMatch(query: string, role: string | undefined): boolean {
  const q = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const words = (role ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? []
  return q.length > 0 && q.every((t) => words.some((w) => w.startsWith(t)))
}

/** ⌘K ordering: empty query keeps original order; otherwise name matches by fuzzy score, then role-word matches. */
export function rankAgents<T extends Pick<Agent, 'name'> & { role?: string }>(query: string, agents: T[]): T[] {
  const indexed = agents.map((a, i) => {
    const s = fuzzyMatch(query, a.name)
    return { a, i, s: s >= 0 ? s + 1000 : roleMatch(query, a.role) ? 0 : -1 } // name hits always outrank role-word hits
  })
  return indexed
    .filter((x) => x.s >= 0)
    .sort((x, y) => (query.trim() ? y.s - x.s : 0) || x.i - y.i)
    .map((x) => x.a)
}

export const agentStatusLabel = (status: AgentStatus): string =>
  ({ idle: 'Idle', thinking: 'Thinking', working: 'Working', waiting: 'Waiting for you' })[status] ?? 'Idle'
