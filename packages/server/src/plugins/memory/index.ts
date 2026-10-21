import { z } from 'zod'
import { HttpError } from '../../util.js'
import { legacy, mem, migrateMemory, oneLine, parseBlock } from './optmem.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'

const GUIDE = `- memory_note / memory_nap / memory_recall / memory_zoom / memory_forget: your permanent memory; the "Your memory" block below is what you remember. Call memory_note {text} (one line, max 280 bytes) whenever you learn something new or something worth keeping happens: a task that took real effort, a fact or insight the owner teaches you, anything about their life (even indirectly), any event of lasting effect. Do not note what you already know. If memory_note asks for a compression, do exactly what it says (memory_nap) before your next action. Old memories are one-line summaries "#a-b": memory_zoom opens one into its halves, memory_recall {regex} searches every memory word for word, memory_forget drops a bad summary. Subagents have no memory tools.`

const range = (i: Record<string, unknown>) => parseBlock(str(i.range, 'range'))
const RANGE = S('Block id as shown in your memory, like 16-31 (inclusive)')
const idOf = (lo: number, hi: number) => `${lo}-${hi - 1}`

// Sub-agents never get these (parentOnly): they cannot judge what is already known.
const tools: ToolDef[] = [
  {
    name: 'memory_note',
    description: 'Record one permanent memory: one line, max 280 bytes. Use whenever you learn something new or something worth keeping happens. If the result asks for a compression, do it (memory_nap) before your next action.',
    properties: { text: S('One line, max 280 bytes') },
    required: ['text'],
    parentOnly: true,
    summary: (i) => `Note: ${i.text}`,
    async run(i, c) {
      const source = [...c.turn.sources][0] // ponytail: first untrusted source of the turn; a memory shaped by several is purged with the first
      const n = mem(c.ctx).append(c.t.agent.id, str(i.text, 'text'), source)
      const nap = mem(c.ctx).nextNap(c.t.agent.id)
      return `Saved as #${n}.${nap ? `\n\n${nap}` : ''}`
    },
  },
  {
    name: 'memory_nap',
    description: 'Answer a due compression: store the one-line summary (max 280 bytes) of a block, exactly as a memory_note result or your memory asked.',
    properties: { range: RANGE, text: S('The summary, one line, max 280 bytes') },
    required: ['range', 'text'],
    parentOnly: true,
    summary: (i) => `Compress #${i.range}`,
    async run(i, c) {
      const m = mem(c.ctx), a = c.t.agent.id
      const [lo, hi] = range(i)
      const first = m.pending(a)[0]
      if (!first) return 'Nothing left to compress.'
      if (first[0] !== lo || first[1] !== hi) {
        if (m.node(a, lo, hi) !== undefined) return `${idOf(lo, hi)} is already settled.`
        throw new Error(`Wrong block: ${idOf(lo, hi)} is not due. Blocks are built in order; the next is ${idOf(first[0], first[1])}.`)
      }
      m.putNode(a, lo, hi, oneLine(str(i.text, 'text')))
      const nap = m.nextNap(a)
      return `${idOf(lo, hi)} saved.${nap ? `\n\n${nap}` : '\nNothing left to compress.'}`
    },
  },
  {
    name: 'memory_recall',
    description: 'Search every memory ever recorded, word for word, with a case-insensitive regex. Newest matches first fit; use it when your memory block does not have the detail.',
    properties: { regex: S('JavaScript regular expression') },
    required: ['regex'],
    parentOnly: true,
    summary: (i) => `Recall: ${i.regex}`,
    async run(i, c) {
      return mem(c.ctx).recall(c.t.agent.id, str(i.regex, 'regex'))
    },
  },
  {
    name: 'memory_zoom',
    description: 'Open a summary node ("#a-b" line in your memory) into its two halves, down to the raw memories.',
    properties: { range: RANGE },
    required: ['range'],
    parentOnly: true,
    summary: (i) => `Zoom #${i.range}`,
    async run(i, c) {
      return mem(c.ctx).zoom(c.t.agent.id, ...range(i))
    },
  },
  {
    name: 'memory_forget',
    description: 'Drop a bad summary node (and the nodes built on it); it is re-requested at the next compression. The raw memories are never lost.',
    properties: { range: RANGE },
    required: ['range'],
    parentOnly: true,
    summary: (i) => `Forget summary #${i.range}`,
    async run(i, c) {
      const m = mem(c.ctx), a = c.t.agent.id
      const [lo, hi] = range(i)
      if (m.node(a, lo, hi) === undefined) throw new Error(`No summary at ${idOf(lo, hi)}.`)
      const n = m.forget(a, lo, hi)
      const nap = m.nextNap(a)
      return `Forgot ${n} summar${n === 1 ? 'y' : 'ies'}, from ${idOf(lo, hi)} up.${nap ? `\n\n${nap}` : ''}`
    },
  },
]

const memory: PluginManifest = {
  id: 'memory',
  name: 'Memory',
  icon: 'brain',
  version: '1.0.0',
  description: 'Permanent memory: append-only log with a summary tree (OptMem)',
  tools,
  hot: ['memory_note', 'memory_recall'],
  outbound: [],
  defaultEnabled: true,
  collections: ['memories'],
  schema: [
    `CREATE TABLE IF NOT EXISTS mem_log(agent_id TEXT NOT NULL, idx INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, source TEXT, dead INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(agent_id, idx))`,
    `CREATE TABLE IF NOT EXISTS mem_tree(agent_id TEXT NOT NULL, lo INTEGER NOT NULL, hi INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY(agent_id, lo, hi))`,
  ],
  guide: GUIDE,
  // OptMem wake: only for turns that can read memory (never sub-agents); the nap request only if they can answer it.
  context: (ctx, agent, has) => (has('memory_recall') ? mem(ctx).wake(agent.id, has('memory_nap')) : undefined),
  migrate: migrateMemory,
  onAgentDelete: (ctx, id) => {
    legacy(ctx).delByAgent(id)
    mem(ctx).delByAgent(id)
  },
  purgeSource: (ctx, src) => {
    let n = 0
    for (const m of legacy(ctx).list()) if (m.source === src) n += legacy(ctx).del(m.id) ? 1 : 0
    return n + mem(ctx).purgeSource(src)
  },
  routes: (app, ctx) => {
    app.get('/api/memories', (c) => c.json(mem(ctx).list(c.req.query('agentId') || undefined)))
    // Owner-written note: same one-line/280-byte validation as memory_note, no model turn.
    app.post('/api/memories', async (c) => {
      const { agentId, text } = z.object({ agentId: z.string(), text: z.string() }).parse(await c.req.json())
      if (!ctx.agents.get(agentId)) throw new HttpError(404, 'No such Bot')
      try { mem(ctx).append(agentId, text, 'owner') } catch (e) { throw new HttpError(400, (e as Error).message) }
      return c.json({ ok: true }, 201)
    })
    app.delete('/api/memories/:id', (c) => {
      if (!mem(ctx).remove(c.req.param('id'))) throw new HttpError(404, 'No such memory')
      return c.json({ ok: true })
    })
  },
}
export default memory
