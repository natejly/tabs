import { z } from 'zod'
import type { Agent, ChatPrefs, ChatPrefsView } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { usableModels } from '../../providers/keys.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'

const COLL = 'chat_prefs'
interface Row extends ChatPrefs { id: string; agentId: string }
const rows = (ctx: Ctx) => ctx.store<Row>(COLL)

const bodySchema = z.object({ model: z.string().min(1).max(200).nullable(), effort: z.enum(['low', 'medium', 'high']).nullable() }).partial().strict()

const bot = (ctx: Ctx, id: string): Agent => {
  const a = ctx.agents.get(id)
  if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
  return a
}
const prefsOf = (ctx: Ctx, session: string): ChatPrefs => {
  const r = rows(ctx).get(session)
  return { ...(r?.model ? { model: r.model } : {}), ...(r?.effort ? { effort: r.effort } : {}) }
}
const view = (ctx: Ctx, a: Agent): ChatPrefsView => ({
  ...prefsOf(ctx, a.currentSessionId),
  botModel: ctx.settings.modelFor(a),
  botEffort: ctx.settings.get().effort,
})

/** The chat's model and effort on top of the Bot's, for one turn. Never written back to the Bot. */
export const withPrefs = (ctx: Ctx, agent: Agent, session: string): Agent => {
  const p = prefsOf(ctx, session)
  return p.model || p.effort ? { ...agent, ...(p.model ? { model: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}) } : agent
}

/** Per-chat model and effort picks from the composer's chip row. Stored per chat session; a cleared pick follows the Bot again. Owner-only to write: a phone can read it. */
const plugin: PluginManifest = {
  id: 'chatprefs',
  name: 'Chat model and effort',
  icon: 'brain',
  version: '1.0.0',
  description: "A chat's own model and thinking effort",
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  collections: [COLL],
  turnAgent: (ctx, agent, session) => withPrefs(ctx, agent, session),
  onAgentDelete: (ctx, id) => { rows(ctx).delByAgent(id) },
  routes(app, ctx) {
    app.get('/api/agents/:id/chatprefs', (c) => c.json(view(ctx, bot(ctx, c.req.param('id')))))
    app.put('/api/agents/:id/chatprefs', async (c) => {
      const no = denyNonOwner(c); if (no) return no // a chat's model decides who is paid and what runs: the home device only
      const a = bot(ctx, c.req.param('id'))
      const parsed = bodySchema.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) throw new HttpError(400, 'Send { model?, effort? }; null clears a pick')
      const next = { ...prefsOf(ctx, a.currentSessionId), ...parsed.data } as Record<string, unknown>
      for (const k of Object.keys(next)) if (next[k] === null) delete next[k]
      if (typeof next.model === 'string' && !(await usableModels(ctx)).includes(next.model)) throw new HttpError(400, 'That model is not connected. Pick one from the list.')
      if (next.model || next.effort) rows(ctx).put({ id: a.currentSessionId, agentId: a.id, ...next })
      else rows(ctx).del(a.currentSessionId)
      return c.json(view(ctx, a))
    })
  },
}
export default plugin
