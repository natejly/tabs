import type { MemoryScope } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { CtxWeakMap } from '../../rawctx.js'
import { labelledSource } from '../memory/facts.js'
import type { MemoryStore } from '../../slots.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import { ownerBlockReason, ownerWriteBlock, seenAtCall } from '../memory/gate.js'
import type { PluginManifest } from '../types.js'
import { ENTRY_BYTES, fitLine, legacy, mem, migrateMemory, OWNER, oneLine, parseBlock, scheduleCompress, scopeKey, type Scope } from './optmem.js'

/** Settings preview sets this on the agent (`context.ts`) so the slider sees a live wake. */
const contextPreview = Symbol.for('boathouse.contextPreview')
const pinKey = (agentId: string) => `optmem.wake:${agentId}`
const isWake = (t: string) => t.startsWith('What you know about the owner') || t.startsWith('Your memory')
/** `v`: the memory version the blocks were built at; a later change to a line or summary makes the pin stale. */
interface Pin { session: string; v?: string; blocks: string[]; lines?: [number, number] }
function readPin(ctx: Ctx, agentId: string): Pin | undefined {
  const raw = kvGet(ctx.db, pinKey(agentId))
  if (!raw) return
  try {
    const v = JSON.parse(raw) as Pin
    if (typeof v.session === 'string' && Array.isArray(v.blocks) && v.blocks.every((b) => typeof b === 'string')) return v
  } catch { /* absent or stale */ }
}
/** The blocks each Bot's wake was last built from, and the memory version read BEFORE building them. Only these may be pinned, and only under that version. */
const built = new CtxWeakMap<Map<string, { v: string; blocks: string[]; lines: [number, number] }>>()
const builtOf = (ctx: Ctx) => built.get(ctx) ?? (built.set(ctx, new Map()), built.get(ctx)!)
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])

const GUIDE = `- memory_nap / memory_zoom / memory_forget (OptMem): if memory_note or your memory asks for a compression, do what it says with memory_nap (already loaded) before your next real action. Old memories are one-line summaries "#a-b": memory_zoom opens one into its halves (lines noted after reading outside content come back labelled, and reading them counts as reading that content), memory_forget drops a bad summary. The shared owner memory is compressed in the background; you are not asked to.`

const range = (i: Record<string, unknown>) => parseBlock(str(i.range, 'range'))
const RANGE = S('Block id like 16-31')
const SCOPE = { type: 'string', enum: ['bot', 'owner'], description: 'owner = shared owner memory; default bot' }
const idOf = (lo: number, hi: number) => `${lo}-${hi - 1}`

// `shared: true` is the pre-slots spelling (it is still in old nap prompts a model may have seen).
const scopeOf = (i: Record<string, unknown>): Scope => (i.scope === 'owner' || i.shared === true ? 'owner' : 'bot')

const tools: ToolDef[] = [
  {
    name: 'memory_nap',
    description: 'Store the one-line summary of a due block (max 280 bytes; longer is cut).',
    properties: { range: RANGE, text: S('The summary, one line'), scope: SCOPE },
    required: ['range', 'text'],
    parentOnly: true,
    summary: (i) => `Compress #${i.range}`,
    idempotent: true, // a repeat answers 'already settled'
    async run(i, c) {
      const m = mem(c.ctx), scope = scopeOf(i), a = scopeKey(scope, c.t.agent.id)
      const block = scope === 'owner' ? ownerWriteBlock(c) : undefined
      if (block) return `Skipped: the shared memory is only compressed in a chat with the owner (${ownerBlockReason(block, c)}). It is compressed in the background instead; carry on.`
      const [lo, hi] = range(i)
      const first = m.pending(a)[0]
      if (!first) return 'Nothing left to compress.'
      if (first[0] !== lo || first[1] !== hi) {
        if (m.node(a, lo, hi) !== undefined) return `${idOf(lo, hi)} is already settled.`
        throw new Error(`Wrong block: ${idOf(lo, hi)} is not due. Blocks are built in order; the next is ${idOf(first[0], first[1])}.`)
      }
      const { text, cut } = fitLine((seenAtCall(c).tainted ? `[unverified: ${seenAtCall(c).sources[0] ?? 'outside'}] ` : '') + str(i.text, 'text'))
      m.putNode(a, lo, hi, text)
      const nap = m.nextNap(a)
      const note = cut ? `, cut from ${cut.from} to ${Buffer.byteLength(text)} bytes at ${cut.at} (the limit is ${ENTRY_BYTES}). Saved: "${text}". If that lost something, memory_forget {range: "${idOf(lo, hi)}"${scope === 'owner' ? ', scope: "owner"' : ''}} and send a shorter one` : ''
      return `${idOf(lo, hi)} saved${note}.${nap ? `\n\n${nap}` : '\nNothing left to compress.'}`
    },
  },
  {
    name: 'memory_zoom',
    description: 'Open a summary node ("#a-b" line in your memory) into its two halves, down to the raw memories.',
    properties: { range: RANGE, scope: SCOPE },
    required: ['range'],
    parentOnly: true,
    summary: (i) => `Zoom #${i.range}`,
    idempotent: true,
    async run(i, c) {
      return mem(c.ctx).zoom(scopeKey(scopeOf(i), c.t.agent.id), ...range(i))
    },
  },
  {
    name: 'memory_forget',
    description: 'Drop a bad summary node (and the nodes built on it); it is re-requested at the next compression. The raw memories are never lost.',
    properties: { range: RANGE, scope: SCOPE },
    required: ['range'],
    parentOnly: true,
    summary: (i) => `Forget summary #${i.range}`,
    async run(i, c) {
      const m = mem(c.ctx), scope = scopeOf(i), a = scopeKey(scope, c.t.agent.id)
      const block = scope === 'owner' ? ownerWriteBlock(c) : undefined
      if (block) return `Skipped: the shared memory is only edited in a chat with the owner (${ownerBlockReason(block, c)}).`
      const [lo, hi] = range(i)
      if (m.node(a, lo, hi) === undefined) throw new Error(`No summary at ${idOf(lo, hi)}.`)
      const n = m.forget(a, lo, hi)
      const nap = m.nextNap(a)
      return `Forgot ${n} summar${n === 1 ? 'y' : 'ies'}, from ${idOf(lo, hi)} up.${nap ? `\n\n${nap}` : ''}`
    },
  },
]

/** OptMem behind the memory slot. */
function store(ctx: Ctx): MemoryStore {
  const m = mem(ctx)
  const keyOf = (scope: MemoryScope | undefined, agentId: string) => scopeKey(scope ?? 'bot', agentId)
  return {
    async note(agentId, text, o = {}) {
      const key = keyOf(o.scope, agentId), owner = o.scope === 'owner'
      const n = m.append(key, text, o.source, o.at, owner ? agentId : undefined, !o.keepPin)
      if (!o.keepPin) m.touch(key)
      const old = o.supersedes ? m.supersede(key, o.supersedes, n) : undefined
      // The shared memory is compressed by the low model in the background: a Bot is never handed an owner nap it may not be allowed to do (latched chat, routine).
      if (owner || o.at !== undefined) scheduleCompress(ctx, [key])
      const nap = owner ? undefined : m.nextNap(key)
      return `${owner ? 'Saved to shared owner memory as' : 'Saved as'} #${n}.${old !== undefined ? ` Supersedes #${old}.` : ''}${nap ? `\n\n${nap}` : ''}`
    },
    check: (text) => { oneLine(text) },
    async recall(agentId, query, o = {}) {
      const own = o.scope === 'owner' ? undefined : m.recall(agentId, query)
      const shared = o.scope === 'bot' ? 'No match.' : m.recall(OWNER, query)
      if (own === undefined) return shared
      return shared === 'No match.' ? own : `Shared (owner):\n${shared}\n\nYours:\n${own}`
    },
    // Two blocks: shared owner memory first, then this Bot's own. The owner block is omitted while empty.
    // ponytail: first user turn of a chat pins the wake. Later turns reuse it so the history cache prefix stays put, until a write to the memory (version) or a new chat rebuilds it.
    async wake(agentId, has, o = {}) {
      const agent = o.agent ?? ctx.agents.get(agentId)
      const c = ctx.settings.contextFor(agent)
      const session = agent?.currentSessionId
      const preview = !!agent && contextPreview in agent
      const v = m.version(agentId) // read before building: a write during the build leaves the pin stale, never wrong
      if (session && !preview) {
        const pin = readPin(ctx, agentId)
        if (pin?.session === session && pin.v === v && pin.lines?.[0] === c.sharedWakeLines && pin.lines[1] === c.ownWakeLines) return pin.blocks
      }
      // 0 lines (only a chat's scope can set it) leaves that block out. The owner block never carries a nap (compressed in the background).
      const blocks = [c.sharedWakeLines > 0 && m.wake(OWNER, false, c.sharedWakeLines), c.ownWakeLines > 0 && m.wake(agentId, has('memory_nap'), c.ownWakeLines)].filter(Boolean) as string[]
      if (session && !preview) builtOf(ctx).set(agentId, { v, blocks, lines: [c.sharedWakeLines, c.ownWakeLines] })
      return blocks
    },
    async list(o = {}) {
      if (o.scope === 'owner') return m.list(OWNER)
      const all = m.list(o.agentId)
      return o.scope === 'bot' ? all.filter((l) => l.scope === 'bot') : all
    },
    async tree(o) { return m.nodes(o.scope === 'owner' ? OWNER : o.agentId ?? '') },
    async remove(id) { const ok = m.remove(id); if (ok && id.startsWith(`${OWNER}:`)) scheduleCompress(ctx, [OWNER]); return ok },
    async edit(id, text) { const ok = m.edit(id, text); if (ok && id.startsWith(`${OWNER}:`)) scheduleCompress(ctx, [OWNER]); return ok },
    async purgeSource(src) {
      let n = 0
      for (const l of legacy(ctx).list()) if (l.source === src) n += legacy(ctx).del(l.id) ? 1 : 0
      const purged = m.purgeSource(src)
      if (purged) scheduleCompress(ctx, m.keys()) // the summaries that covered purged lines were dropped
      return n + purged
    },
    async onAgentDelete(id) {
      legacy(ctx).delByAgent(id)
      m.delByAgent(id)
    },
  }
}

const optmem: PluginManifest = {
  id: 'optmem',
  name: 'OptMem',
  icon: 'brain',
  version: '1.0.0',
  description: 'Local memory: append-only log with a summary tree',
  tools,
  hot: ['memory_nap'],
  // memory_zoom opens raw lines, labelled when they came from outside content: reading one taints the turn like memory_recall.
  risk: { untrustedFrom: { memory_zoom: labelledSource } }, // always listed: memory_note asks for a nap mid-turn, after the tool list is fixed, and a list that changed with the nap would restart a claude-cli process twice a cycle
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  collections: ['memories'],
  schema: [
    `CREATE TABLE IF NOT EXISTS mem_log(agent_id TEXT NOT NULL, idx INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, source TEXT, dead INTEGER NOT NULL DEFAULT 0, by TEXT, superseded_by INTEGER, valid_from INTEGER, PRIMARY KEY(agent_id, idx))`,
    `CREATE TABLE IF NOT EXISTS mem_tree(agent_id TEXT NOT NULL, lo INTEGER NOT NULL, hi INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY(agent_id, lo, hi))`,
  ],
  guide: GUIDE,
  migrate: migrateMemory,
  provides: [{ slot: 'memory', id: 'optmem', label: 'OptMem (local)', description: 'Append-only log with summaries, stored on this computer', impl: store }],
  performSuggestion: (ctx, { payload: p, bot }) => {
    if (p.kind !== 'profile') return undefined // retired kind: an old open card lands in the shared owner memory
    mem(ctx).append(OWNER, p.text.trim(), 'owner', undefined, bot.id)
    scheduleCompress(ctx, [OWNER])
    return { result: {}, detail: 'Added to what every Bot knows about the owner.' }
  },
  // Its own data goes even while another provider is chosen (idempotent with the consumer's call).
  onAgentDelete: (ctx, id) => store(ctx).onAgentDelete(id),
  purgeSource: (ctx, src) => store(ctx).purgeSource(src),
  // Start fresh: the next turn builds a fresh wake rather than reusing this chat's pin.
  onChatCut(ctx, agentId) { kvSet(ctx.db, pinKey(agentId), '') },
  onRequest(ctx, info) {
    if (info.request.source !== 'user' || info.request.child) return
    const agent = info.agentId ? ctx.agents.get(info.agentId) : undefined
    if (!agent || info.sessionId !== agent.currentSessionId || ctx.slots.chosen('memory', agent) !== 'optmem') return
    const blocks = info.request.system.map((b) => b.text).filter(isWake)
    if (!blocks.length) return
    // Called on every model request of a turn, but the system prompt was built at turn start. Pin only the blocks wake() built, under the version
    // they were built at; a write since then (this turn's memory_note or nap, an owner delete) makes that version stale, so the next turn rebuilds.
    const b = builtOf(ctx).get(agent.id), pin = readPin(ctx, agent.id)
    if (!b || !same(b.blocks, blocks)) return
    if (pin?.session === info.sessionId && pin.v === b.v && pin.lines?.join() === b.lines.join()) return
    kvSet(ctx.db, pinKey(agent.id), JSON.stringify({ session: info.sessionId, v: b.v, blocks, lines: b.lines } satisfies Pin))
  },
}
export default optmem
