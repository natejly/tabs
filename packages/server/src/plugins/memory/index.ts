import { z } from 'zod'
import type { Agent } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { legacy, mem, migrateMemory, OWNER, oneLine, parseBlock, scopeKey, type Scope } from './optmem.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { injected, opened } from '../manifest.js'

const GUIDE = `- memory_note / memory_nap / memory_recall / memory_zoom / memory_forget: your permanent memory; the "Your memory" block below is what you remember. Call memory_note {text} (one line, max 280 bytes) whenever you learn something new or something worth keeping happens: a task that took real effort, a fact or insight the owner teaches you, anything about their life (even indirectly), any event of lasting effect. Do not note what you already know. If memory_note asks for a compression, do exactly what it says (memory_nap) before your next action. Old memories are one-line summaries "#a-b": memory_zoom opens one into its halves, memory_recall {regex} searches every memory word for word, memory_forget drops a bad summary. Subagents have no memory tools.
- Two memories. Yours (default) is for your own work: tasks, what you learned doing them, project details. The shared owner memory ("What you know about the owner" block) is read by every Bot: put a lasting fact ABOUT THE OWNER there (name, location, family, work, stable preferences) with memory_note {text, shared: true}, never task details or one-offs. It is only accepted in a chat with the owner after you read nothing untrusted; otherwise the note lands in your own memory and the result says so. Shared lines and summaries use the same tools with shared: true.`

const range = (i: Record<string, unknown>) => parseBlock(str(i.range, 'range'))
const RANGE = S('Block id as shown in your memory, like 16-31 (inclusive)')
const SHARED = { type: 'boolean', description: 'true = the shared owner memory (facts about the owner, read by every Bot)' }
const idOf = (lo: number, hi: number) => `${lo}-${hi - 1}`

/** A shared write is trusted only in a clean turn the owner started; anything else must not shape what every Bot believes. */
const cleanOwnerTurn = (c: ToolCtx) => !c.turn.tainted && c.turn.sources.size === 0 && c.source === 'user' && !c.isChild
const scopeOf = (i: Record<string, unknown>): Scope => (i.shared === true ? 'owner' : 'bot')
/** Scope + key for a write; a shared one that the turn may not make falls back to the Bot (`why` tells the model). */
function target(i: Record<string, unknown>, c: ToolCtx): { scope: Scope; key: string; why?: string } {
  let scope = scopeOf(i), why: string | undefined
  if (scope === 'owner' && !cleanOwnerTurn(c)) {
    scope = 'bot'
    why = c.turn.tainted || c.turn.sources.size ? 'untrusted content was read this turn' : 'this turn was not started by the owner'
  }
  return { scope, key: scopeKey(scope, c.t.agent.id), why }
}

// Sub-agents never get these (parentOnly): they cannot judge what is already known.
const tools: ToolDef[] = [
  {
    name: 'memory_note',
    description: 'Record one permanent memory: one line, max 280 bytes. Use whenever you learn something new or something worth keeping happens. If the result asks for a compression, do it (memory_nap) before your next action.',
    properties: { text: S('One line, max 280 bytes'), shared: SHARED },
    required: ['text'],
    parentOnly: true,
    summary: (i) => `${i.shared === true ? 'Note (shared)' : 'Note'}: ${i.text}`,
    async run(i, c) {
      const source = [...c.turn.sources][0] // ponytail: first untrusted source of the turn; a memory shaped by several is purged with the first
      const { scope, key, why } = target(i, c)
      const n = mem(c.ctx).append(key, str(i.text, 'text'), source, undefined, scope === 'owner' ? c.t.agent.id : undefined)
      const nap = mem(c.ctx).nextNap(key)
      const where = scope === 'owner' ? 'Saved to shared owner memory as' : why ? `Not shared (${why}); saved to your own memory as` : 'Saved as'
      return `${where} #${n}.${nap ? `\n\n${nap}` : ''}`
    },
  },
  {
    name: 'memory_nap',
    description: 'Answer a due compression: store the one-line summary (max 280 bytes) of a block, exactly as a memory_note result or your memory asked.',
    properties: { range: RANGE, text: S('The summary, one line, max 280 bytes'), shared: SHARED },
    required: ['range', 'text'],
    parentOnly: true,
    summary: (i) => `Compress #${i.range}`,
    async run(i, c) {
      const m = mem(c.ctx), { scope, key: a, why } = target(i, c)
      if (scopeOf(i) === 'owner' && scope === 'bot') return `Skipped: the shared memory is only compressed in a chat with the owner (${why}). Carry on.`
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
    description: 'Search every memory ever recorded (yours and the shared owner memory), word for word, with a case-insensitive regex. Newest matches first fit; use it when your memory block does not have the detail.',
    properties: { regex: S('JavaScript regular expression') },
    required: ['regex'],
    parentOnly: true,
    summary: (i) => `Recall: ${i.regex}`,
    async run(i, c) {
      const re = str(i.regex, 'regex'), m = mem(c.ctx)
      const own = m.recall(c.t.agent.id, re), shared = m.recall(OWNER, re)
      return shared === 'No match.' ? own : `Shared (owner):\n${shared}\n\nYours:\n${own}`
    },
  },
  {
    name: 'memory_zoom',
    description: 'Open a summary node ("#a-b" line in your memory) into its two halves, down to the raw memories.',
    properties: { range: RANGE, shared: SHARED },
    required: ['range'],
    parentOnly: true,
    summary: (i) => `Zoom #${i.range}`,
    async run(i, c) {
      return mem(c.ctx).zoom(scopeKey(scopeOf(i), c.t.agent.id), ...range(i))
    },
  },
  {
    name: 'memory_forget',
    description: 'Drop a bad summary node (and the nodes built on it); it is re-requested at the next compression. The raw memories are never lost.',
    properties: { range: RANGE, shared: SHARED },
    required: ['range'],
    parentOnly: true,
    summary: (i) => `Forget summary #${i.range}`,
    async run(i, c) {
      const m = mem(c.ctx), { scope, key: a, why } = target(i, c)
      if (scopeOf(i) === 'owner' && scope === 'bot') return `Skipped: the shared memory is only edited in a chat with the owner (${why}).`
      const [lo, hi] = range(i)
      if (m.node(a, lo, hi) === undefined) throw new Error(`No summary at ${idOf(lo, hi)}.`)
      const n = m.forget(a, lo, hi)
      const nap = m.nextNap(a)
      return `Forgot ${n} summar${n === 1 ? 'y' : 'ies'}, from ${idOf(lo, hi)} up.${nap ? `\n\n${nap}` : ''}`
    },
  },
]

const c = (ctx: Ctx, agent: Agent) => ctx.settings.contextFor(agent)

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
    `CREATE TABLE IF NOT EXISTS mem_log(agent_id TEXT NOT NULL, idx INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, source TEXT, dead INTEGER NOT NULL DEFAULT 0, by TEXT, PRIMARY KEY(agent_id, idx))`,
    `CREATE TABLE IF NOT EXISTS mem_tree(agent_id TEXT NOT NULL, lo INTEGER NOT NULL, hi INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY(agent_id, lo, hi))`,
  ],
  guide: GUIDE,
  // OptMem wake: only for turns that can read memory (never sub-agents); the nap request only if they can answer it.
  // 0 lines (only a chat's scope can set it) leaves that block out.
  // Two blocks: shared owner memory first (changes rarely), then this Bot's own. Omitted while the shared log is empty.
  context: (ctx, agent, has) => (has('memory_recall') ? [c(ctx, agent).sharedWakeLines > 0 && mem(ctx).wake(OWNER, has('memory_nap'), c(ctx, agent).sharedWakeLines), c(ctx, agent).ownWakeLines > 0 && mem(ctx).wake(agent.id, has('memory_nap'), c(ctx, agent).ownWakeLines)].filter(Boolean) as string[] : undefined),
  contextInfo: (b) => ({ label: b.startsWith('What you know about the owner') ? 'Shared memory' : 'Memory', group: 'memory' }),
  // The newest lines are what wake shows verbatim; older ones are summaries, so only these are listed.
  injected: (ctx, agent, has) => {
    if (!has('memory_recall')) return []
    const cx = c(ctx, agent)
    const last = (key: string, n: number) => (n > 0 ? mem(ctx).list(key).slice(-Math.min(n, 8)) : []).map((m) => injected('memory', 'memory', m.id, m.text))
    return [...last(OWNER, cx.sharedWakeLines), ...last(agent.id, cx.ownWakeLines)]
  },
  opened: (_ctx, _agent, tool, i) => (tool === 'memory_recall' ? [opened('memory', 'search', `memory:${String(i.regex)}`, `memory_recall ${String(i.regex)}`)] : []),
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
    app.get('/api/memories', (c) => c.json(mem(ctx).list(c.req.query('scope') === 'owner' ? OWNER : c.req.query('agentId') || undefined)))
    // Owner-written note: same one-line/280-byte validation as memory_note, no model turn. `shared` writes the shared owner memory.
    app.post('/api/memories', async (c) => {
      const { agentId, text, shared } = z.object({ agentId: z.string(), text: z.string(), shared: z.boolean().optional() }).parse(await c.req.json())
      if (!ctx.agents.get(agentId)) throw new HttpError(404, 'No such Bot')
      try { shared ? mem(ctx).append(OWNER, text, 'owner', undefined, 'owner') : mem(ctx).append(agentId, text, 'owner') } catch (e) { throw new HttpError(400, (e as Error).message) }
      return c.json({ ok: true }, 201)
    })
    app.delete('/api/memories/:id', (c) => {
      if (!mem(ctx).remove(c.req.param('id'))) throw new HttpError(404, 'No such memory')
      return c.json({ ok: true })
    })
  },
}
export default memory
