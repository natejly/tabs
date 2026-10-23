import type { Agent, AgentStatus, Entry, EntryBody } from '@grokbot/protocol'

export type RenderItem =
  | { type: 'entry'; entry: Entry }
  | { type: 'tools'; entries: Entry[]; summary: string }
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
    case 'task': case 'spawn_subagent': return 'Started a subagent'
    case 'write_document': return 'Wrote a document'
    case 'canvas_create': return 'Made a canvas'
    case 'canvas_edit': return 'Edited a canvas'
    case 'canvas_read': return 'Read a canvas'
    case 'canvas_list': return 'Listed canvases'
    case 'routine_create': return 'Created a routine'
    case 'routine_update': return 'Updated a routine'
    case 'routine_delete': return 'Deleted a routine'
    case 'routine_list': return 'Listed routines'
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

const subKey = (e: Entry): string =>
  e.sessionId.startsWith('sub:') ? e.sessionId.slice(4)
  : e.body.kind === 'task_event' && e.body.taskKind === 'subagent' ? e.body.taskId
  : ''

const spawnTitle = (e: Entry): string => {
  if (e.body.kind !== 'tool_call') return 'Subagent'
  const i = (e.body.input ?? {}) as Record<string, unknown>
  const s = typeof i.description === 'string' ? i.description : typeof i.title === 'string' ? i.title : ''
  return s || 'Subagent'
}

/** Collapses consecutive tool calls. Subagent transcripts stay out of the owner chat unless `tweaker`, then fold under the spawn. */
export function groupEntries(entries: Entry[], tweaker = false): RenderItem[] {
  const buckets = new Map<string, Entry[]>()
  const main: Entry[] = []
  for (const e of entries) {
    if (e.body.kind === 'user_message' && e.body.initiator === 'task' && e.body.text.startsWith('[Background subagent')) continue
    const key = subKey(e)
    if (key) {
      if (tweaker) (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(e)
      continue
    }
    main.push(e)
  }
  const out: RenderItem[] = []
  let run: Entry[] = []
  const flush = () => {
    if (!run.length) return
    out.push({ type: 'tools', entries: run, summary: summarizeTools(run) })
    if (tweaker) {
      for (const e of run) {
        const id = e.body.kind === 'tool_call' ? e.body.taskId : undefined
        if (!id) continue
        out.push({ type: 'subagent', taskId: id, title: spawnTitle(e), entries: buckets.get(id) ?? [] })
        buckets.delete(id)
      }
    }
    run = []
  }
  for (const entry of main) {
    if (isTool(entry)) run.push(entry)
    else { flush(); out.push({ type: 'entry', entry }) }
  }
  flush()
  if (tweaker) {
    for (const [taskId, ents] of buckets) {
      const ev = ents.find((e) => e.body.kind === 'task_event')
      out.push({ type: 'subagent', taskId, title: ev?.body.kind === 'task_event' ? ev.body.title : 'Subagent', entries: ents })
    }
  }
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

/** ⌘K ordering: empty query keeps original order with Bots before group chats; otherwise by fuzzy score. */
export function rankAgents<T extends Pick<Agent, 'name' | 'kind'>>(query: string, agents: T[]): T[] {
  const kindRank = (a: T) => (a.kind === 'room' ? 1 : 0)
  const indexed = agents.map((a, i) => ({ a, i, s: fuzzyMatch(query, a.name) }))
  return indexed
    .filter((x) => x.s >= 0)
    .sort((x, y) => (query.trim() ? y.s - x.s : 0) || kindRank(x.a) - kindRank(y.a) || x.i - y.i)
    .map((x) => x.a)
}

export const agentStatusLabel = (status: AgentStatus): string =>
  ({ idle: 'Idle', thinking: 'Thinking', working: 'Working', waiting: 'Waiting for you' })[status] ?? 'Idle'
