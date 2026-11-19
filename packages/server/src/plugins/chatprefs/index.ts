import { z } from 'zod'
import type { Agent, ChatPrefs, ChatPrefsView } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { usableModels } from '../../providers/keys.js'
import { CtxWeakMap } from '../../rawctx.js'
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
/** The row for this Bot's chat. A row belongs to one Bot: another Bot run on the same target (ask_bot, workers) never reads it. */
const prefsOf = (ctx: Ctx, agentId: string, session: string): ChatPrefs => {
  const r = rows(ctx).get(session)
  if (!r || r.agentId !== agentId) return {}
  return { ...(r.model ? { model: r.model } : {}), ...(r.effort ? { effort: r.effort } : {}) }
}

/**
 * Which models the owner can use right now, kept in memory so the turn hook (sync) can drop a pick whose provider was disconnected.
 * ponytail: refreshed at most every 15 s, so the first turn after a key is removed may still carry the pick; the provider then answers with its usual error.
 */
const usable = new CtxWeakMap<{ at: number; ids: Set<string>; busy?: boolean }>()
const TTL = 15_000
async function refresh(ctx: Ctx): Promise<Set<string>> {
  const ids = new Set(await usableModels(ctx))
  usable.set(ctx, { at: Date.now(), ids })
  return ids
}
const isUsable = (ctx: Ctx, model: string): boolean => {
  const u = usable.get(ctx)
  if (!u || (Date.now() - u.at > TTL && !u.busy)) {
    usable.set(ctx, { at: u?.at ?? 0, ids: u?.ids ?? new Set(), busy: true })
    refresh(ctx).catch(() => usable.set(ctx, { at: Date.now(), ids: u?.ids ?? new Set() }))
  }
  return !u || u.ids.size === 0 || u.ids.has(model) // nothing known yet: trust the pick
}

const told = new CtxWeakMap<Set<string>>()
const view = async (ctx: Ctx, a: Agent): Promise<ChatPrefsView> => {
  const p = prefsOf(ctx, a.id, a.currentSessionId)
  const ids = p.model ? await refresh(ctx).catch(() => undefined) : undefined
  return { ...p, ...(p.model && ids && !ids.has(p.model) ? { usable: false } : {}), botModel: ctx.settings.modelFor(a), botEffort: ctx.settings.get().effort }
}

/** The chat's model and effort on top of the Bot's, for one turn. Never written back to the Bot. A pick on a provider that is no longer connected is dropped, with one notice in the chat. */
export const withPrefs = (ctx: Ctx, agent: Agent, session: string): Agent => {
  const p = prefsOf(ctx, agent.id, session)
  if (p.model && !isUsable(ctx, p.model)) {
    const seen = told.get(ctx) ?? new Set<string>()
    told.set(ctx, seen)
    const key = `${session}\0${p.model}`
    if (!seen.has(key)) { seen.add(key); try { ctx.tx.add(agent.id, session, { kind: 'notice', text: `This chat's model (${p.model.slice(p.model.indexOf(':') + 1)}) is no longer connected, so ${agent.name} is using its own model. Pick another from the model chip.` }) } catch { /* a notice must never fail a turn */ } }
    delete p.model
  }
  return p.model || p.effort ? { ...agent, ...(p.model ? { model: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}) } : agent
}

/** Per-chat model and effort picks from the composer's model chip. Stored per chat session; a cleared pick follows the Bot again. Owner-only to write: a phone can read it. */
const plugin: PluginManifest = {
  id: 'chatprefs',
  name: 'Chat model and effort',
  icon: 'brain',
  version: '1.1.0',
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
    app.get('/api/agents/:id/chatprefs', async (c) => c.json(await view(ctx, bot(ctx, c.req.param('id')))))
    app.put('/api/agents/:id/chatprefs', async (c) => {
      const no = denyNonOwner(c); if (no) return no // a chat's model decides who is paid and what runs: the home device only
      const a = bot(ctx, c.req.param('id'))
      const parsed = bodySchema.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) throw new HttpError(400, 'Send { model?, effort? }; null clears a pick')
      const next = { ...prefsOf(ctx, a.id, a.currentSessionId), ...parsed.data } as Record<string, unknown>
      for (const k of Object.keys(next)) if (next[k] === null) delete next[k]
      // Only a model this request sets must be usable now: clearing or changing the effort of a pick that has since died must still work.
      if (typeof parsed.data.model === 'string' && !(await usableModels(ctx)).includes(parsed.data.model)) throw new HttpError(400, 'That model is not connected. Pick one from the list.')
      if (next.model || next.effort) rows(ctx).put({ id: a.currentSessionId, agentId: a.id, ...next })
      else rows(ctx).del(a.currentSessionId)
      return c.json(await view(ctx, a))
    })
  },
}
export default plugin
