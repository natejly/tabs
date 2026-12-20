import type { Hono } from 'hono'
import { S, str, type ToolDef } from '../../tools/types.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { contextWindow } from '../../context.js'
import { seenAtCall } from '../memory/gate.js'
import { EMERGENCY_AT, asRanges, branch, compress, enabled, expand, fold, openTokens, panelSources, search } from './tree.js'

const GUIDE = `- ctx_compress / ctx_expand / ctxtree_search: older turns are summary blocks at the top of the conversation. If a note asks for a compression, call ctx_compress with that range before your next action. ctx_expand {blockId} opens a block. ctxtree_search {query} searches summaries and the full transcript. Messages are never deleted.`

const tools: ToolDef[] = [
  {
    name: 'ctx_compress',
    readOnly: true, // writes only the Bot's own context view; plan mode must still offer it while the fold reminder fires
    description: 'Fold a contiguous span of messages (m00012-m00040) or summary blocks (b1-b4) into one summary. Do this when a note asks, before your next action.',
    properties: {
      ranges: { type: 'array', items: { type: 'string' }, description: 'One contiguous span, like ["m00012-m00040"] or ["b1-b4"]' },
      summary: S('What that span decided, named, or left unfinished'),
    },
    required: ['ranges', 'summary'],
    when: (ctx, agent) => enabled(ctx, agent),
    summary: (i) => `Fold ${Array.isArray(i.ranges) ? i.ranges.join(' ') : i.ranges}`,
    async run(i, c) {
      return compress(c.ctx, c.t.mSessionId, asRanges(i.ranges), (seenAtCall(c).tainted ? `[unverified, written after reading ${seenAtCall(c).sources.join(', ') || 'outside content'}] ` : '') + str(i.summary, 'summary'))
    },
  },
  {
    name: 'ctx_expand',
    readOnly: true, // writes only the Bot's own context view; plan mode must still offer it while the fold reminder fires
    description: 'Open a summary block back into what it folded. The messages were never deleted.',
    properties: { blockId: S('Block id, like b3') },
    required: ['blockId'],
    when: (ctx, agent) => enabled(ctx, agent),
    summary: (i) => `Open ${i.blockId}`,
    async run(i, c) {
      return expand(c.ctx, c.t.mSessionId, str(i.blockId, 'blockId'))
    },
  },
  {
    name: 'ctxtree_search',
    readOnly: true,
    description: 'Search summary blocks and the full transcript, including messages that are folded away.',
    properties: { query: S('Words to find') },
    required: ['query'],
    when: (ctx, agent) => enabled(ctx, agent),
    summary: (i) => `Search context: ${i.query}`,
    async run(i, c) {
      return search(c.ctx, c.t.mSessionId, str(i.query, 'query'))
    },
  },
]

const ctxtree: PluginManifest = {
  id: 'ctxtree',
  name: 'Conversation tree',
  icon: 'list',
  version: '1.0.0',
  description: 'Fold older turns into summaries. The transcript is kept.',
  tools,
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  guide: GUIDE,
  routes(app: Hono, ctx: Ctx) {
    app.get('/api/agents/:id/context/blocks/:blockId', (c) => {
      const a = ctx.agents.get(c.req.param('id'))
      if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
      const b = branch(ctx, a.currentSessionId, c.req.param('blockId'))
      if (!b) throw new HttpError(404, 'No such block')
      return c.json(b)
    })
  },
  contextSources(ctx, agent, sessionId) {
    return panelSources(ctx, agent, sessionId)
  },
  schema: [
    `CREATE TABLE IF NOT EXISTS ctx_blocks(id TEXT NOT NULL, session TEXT NOT NULL, tier INTEGER NOT NULL, lo INTEGER NOT NULL, hi INTEGER NOT NULL, children TEXT NOT NULL, summary TEXT NOT NULL, tokens INTEGER NOT NULL, active INTEGER NOT NULL, PRIMARY KEY(id, session))`,
  ],
  viewMessages(ctx, agent, sessionId, messages) {
    return enabled(ctx, agent) ? fold(ctx, sessionId, messages, contextWindow(ctx.settings.modelFor(agent, sessionId))) : undefined
  },
  serverCompaction(ctx, agent, sessionId, o) {
    if (!enabled(ctx, agent)) return undefined
    return openTokens(ctx, sessionId) >= EMERGENCY_AT && o.setting
  },
  // Every session the Bot ran (its chats, threads and invited copies), not only the current one.
  onAgentDelete(ctx, id) {
    const a = ctx.agents.get(id)
    const sids = new Set((ctx.db.prepare('SELECT DISTINCT session_id s FROM entries WHERE agent_id=?').all(id) as { s: string }[]).map((r) => r.s))
    if (a) sids.add(a.currentSessionId)
    for (const s of sids) ctx.db.prepare("DELETE FROM ctx_blocks WHERE session=? OR session LIKE ? ESCAPE '\\'").run(s, `${s.replace(/[\\%_]/g, '\\$&')}:%`)
  },
  // Start fresh: the summaries' ranges pointed into the history that was cut (and into its invited copies `<sid>:<guest>`).
  onChatCut(ctx, _agentId, sid) {
    ctx.db.prepare("DELETE FROM ctx_blocks WHERE session=? OR session LIKE ? ESCAPE '\\'").run(sid, `${sid.replace(/[\\%_]/g, '\\$&')}:%`)
  },
}
export default ctxtree
