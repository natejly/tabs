import type { Hono } from 'hono'
import { z } from 'zod'
import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { errMsg, HttpError } from '../../util.js'
import type { Entry, Agent } from '@boathouse/protocol'
import type { PluginManifest } from '../types.js'
import * as compare from './compare.js'
import { COLL, backfill, backfillLastMessage, create, onAgent, onEntry, open, patch, remove, reorder, threadOfEntry, view } from './threads.js'

const body = z.object({ title: z.string().max(200).optional(), archived: z.boolean().optional(), pinned: z.boolean().optional(), model: z.literal('').optional() }).refine((b) => b.title !== undefined || b.archived !== undefined || b.pinned !== undefined || b.model !== undefined, 'Nothing to change')
const side = z.object({ agentId: z.string().min(1), model: z.string().max(200).optional() })
const pair = z.object({ left: side, right: side })
const send = pair.extend({ prompt: z.string().max(compare.MAX_PROMPT), messageId: z.string().max(100).optional() })
const order = z.object({ ids: z.array(z.string()).max(500) })

const botthreads: PluginManifest = {
  id: 'botthreads',
  name: 'Bot threads',
  icon: 'list',
  version: '1.0.0',
  description: 'Several conversations per Bot, as tabs in its chat header',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  collections: [COLL],
  // Chat-level controls like /fresh: any signed-in client (a paired iPhone too), never a Bot tool.
  routes(app: Hono, ctx: Ctx) {
    app.get('/api/agents/:id/threads', (c) => {
      const a = ctx.agents.get(c.req.param('id'))
      if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
      return c.json(view(ctx, a))
    })
    app.get('/api/agents/:id/threads/of-entry/:entryId', (c) => c.json({ sessionId: threadOfEntry(ctx, c.req.param('id'), c.req.param('entryId')) ?? null }))
    app.post('/api/agents/:id/threads', (c) => c.json(create(ctx, c.req.param('id'))))
    app.put('/api/agents/:id/threads/order', async (c) => (reorder(ctx, c.req.param('id'), order.parse(await c.req.json()).ids), c.json({ ok: true })))
    app.post('/api/agents/:id/threads/:tid/switch', (c) => c.json(open(ctx, c.req.param('id'), c.req.param('tid'))))
    app.patch('/api/agents/:id/threads/:tid', async (c) => c.json(patch(ctx, c.req.param('id'), c.req.param('tid'), body.parse(await c.req.json()))))
    // Compare: one prompt to two read-only chats (compare.ts).
    app.post('/api/compare/estimate', async (c) => { const b = pair.parse(await c.req.json()); return c.json(compare.estimate(ctx, b.left, b.right)) })
    app.post('/api/compare', async (c) => { const b = send.parse(await c.req.json()); return c.json(await compare.start(ctx, b)) })
    app.get('/api/compare/:cid', (c) => c.json(compare.view(ctx, c.req.param('cid'))))
    app.post('/api/compare/:cid/keep', async (c) => c.json(compare.keep(ctx, c.req.param('cid'), z.object({ threadId: z.string() }).parse(await c.req.json()).threadId)))
    app.post('/api/compare/:cid/undo', (c) => c.json(compare.undo(ctx, c.req.param('cid'))))
    app.delete('/api/agents/:id/threads/:tid', (c) => (remove(ctx, c.req.param('id'), c.req.param('tid')), c.json({ ok: true })))
  },
  migrate(ctx) {
    if (!kvGet(ctx.db, 'botthreads.backfilled')) { backfill(ctx); kvSet(ctx.db, 'botthreads.backfilled', '1') }
    if (!kvGet(ctx.db, 'botthreads.lastmsg')) { backfillLastMessage(ctx); kvSet(ctx.db, 'botthreads.lastmsg', '1') }
  },
  start(ctx) {
    for (const a of ctx.agents.list()) onAgent(ctx, a)
    return ctx.hub.subscribe((ch, p) => {
      try {
        if (ch === 'entry') onEntry(ctx, p as Entry)
        else if (ch === 'agent') onAgent(ctx, p as Agent) // also fires on working/idle: the list carries that state
      } catch (e) { log.error('plugin', `[plugin botthreads] ${errMsg(e)}`) } // a tab bug must never break the chat
    })
  },
  chatPolicy: (ctx, t) => compare.policy(ctx, t.sessionId),
  turnRoute: (ctx, t) => compare.note(ctx, t.agent),
  halt: () => 0,
  onAgentDelete(ctx, id) { ctx.store(COLL).delByAgent(id) },
}
export default botthreads
