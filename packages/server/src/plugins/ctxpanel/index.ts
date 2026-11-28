import type { Agent, CtxPanelResponse } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { loadManifest } from '../../turnhooks.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { forget, recall, remember, view } from './request.js'
import { systemPromptReport } from './system.js'
import { getScope, scoped, setScope } from './scope.js'

/** Dev mode's context panel: per-chat scope, the exact last request, and the data behind the turn manifest. Always on; no tools, no prompt text. */
const bot = (ctx: Ctx, id: string): Agent => {
  const a = ctx.agents.get(id)
  if (!a) throw new HttpError(404, 'No such agent')
  return a
}
const panel = (ctx: Ctx, a: Agent): CtxPanelResponse => ({
  manifest: loadManifest(ctx, a.currentSessionId),
  hasRequest: !!recall(ctx, a.currentSessionId),
  scope: getScope(ctx, a.currentSessionId),
  effective: ctx.settings.contextFor(scoped(ctx, a, a.currentSessionId)),
})

const plugin: PluginManifest = {
  id: 'ctxpanel',
  name: 'Context panel',
  icon: 'brain',
  version: '1.0.0',
  description: 'Per-chat context scope and the exact request (Dev mode)',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  turnAgent: (ctx, agent, session) => scoped(ctx, agent, session),
  onRequest: (ctx, { agentId, sessionId, request }) => remember(ctx, sessionId, request, agentId),
  onAgentDelete: (ctx, id) => forget(ctx, id),
  routes: (app, ctx) => {
    // Dev mode: the exact system prompt blocks for this Bot (same path the loop builds them).
    app.get('/api/agents/:id/context/system', async (c) => {
      const a = bot(ctx, c.req.param('id'))
      if (a.kind !== 'bot') throw new HttpError(404, 'No such Bot') // like the neighbouring /context
      return c.json(await systemPromptReport(ctx, a))
    })
    app.get('/api/agents/:id/ctxpanel', (c) => c.json(panel(ctx, bot(ctx, c.req.param('id')))))
    app.put('/api/agents/:id/ctxpanel/scope', async (c) => {
      const a = bot(ctx, c.req.param('id'))
      try { setScope(ctx, a.currentSessionId, await c.req.json()) } catch (e) { throw new HttpError(400, (e as Error).message) }
      return c.json(panel(ctx, a))
    })
    app.get('/api/agents/:id/ctxpanel/request', (c) => {
      const a = bot(ctx, c.req.param('id'))
      const r = recall(ctx, a.currentSessionId)
      if (!r) throw new HttpError(404, 'No request yet in this chat. Send a message first.')
      return c.json(view(ctx, r.request, r.at, c.req.query('full') === '1'))
    })
  },
}
export default plugin
