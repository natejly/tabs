import type { Hono } from 'hono'
import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { errMsg, HttpError } from '../../util.js'
import type { Entry, Agent } from '@boathouse/protocol'
import type { PluginManifest } from '../types.js'
import { COLL, backfill, backfillLastMessage, onAgent, onEntry, setTags, settle, startFresh, view } from './threads.js'

const botthreads: PluginManifest = {
  id: 'botthreads',
  name: 'Bot chat history',
  icon: 'list',
  version: '2.0.0',
  description: 'One chat per Bot: Start fresh, and old threads kept as read-only history',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  collections: [COLL],
  // Chat-level controls: any signed-in client (a paired iPhone too), never a Bot tool.
  routes(app: Hono, ctx: Ctx) {
    app.get('/api/agents/:id/threads', (c) => {
      const a = ctx.agents.get(c.req.param('id'))
      if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
      return c.json(view(ctx, a))
    })
    app.post('/api/agents/:id/threads/:sid/tags', async (c) => {
      const b = await c.req.json().catch(() => null) as { tags?: unknown } | null
      if (!Array.isArray(b?.tags) || b.tags.length > 100) throw new HttpError(400, 'Say tags: a list of text')
      return c.json(setTags(ctx, c.req.param('id'), c.req.param('sid'), b.tags))
    })
    app.post('/api/agents/:id/fresh', (c) => c.json(startFresh(ctx, c.req.param('id'))))
  },
  migrate(ctx) {
    if (!kvGet(ctx.db, 'botthreads.backfilled')) { backfill(ctx); kvSet(ctx.db, 'botthreads.backfilled', '1') }
    if (!kvGet(ctx.db, 'botthreads.lastmsg')) { backfillLastMessage(ctx); kvSet(ctx.db, 'botthreads.lastmsg', '1') }
  },
  start(ctx) {
    for (const a of ctx.agents.list()) { try { settle(ctx, a) } catch (e) { log.error('plugin', `[plugin botthreads] ${errMsg(e)}`) } } // a Bot last left on a side thread goes back to its one chat
    for (const a of ctx.agents.list()) onAgent(ctx, a)
    return ctx.hub.subscribe((ch, p) => {
      try {
        if (ch === 'entry') onEntry(ctx, p as Entry)
        else if (ch === 'agent') onAgent(ctx, p as Agent) // also fires on working/idle: the list carries that state
      } catch (e) { log.error('plugin', `[plugin botthreads] ${errMsg(e)}`) } // a list bug must never break the chat
    })
  },
  halt: () => 0,
  onAgentDelete(ctx, id) { ctx.store(COLL).delByAgent(id) },
}
export default botthreads
