import { CORE_PLUGIN } from '@grokbot/protocol'
import type { AppRow } from '@grokbot/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from './ctx.js'
import { kindOf } from './plugins/registry.js'
import { serverToolName, type PluginManifest } from './plugins/types.js'
import { errMsg, HttpError } from './util.js'

const hidden = (m: PluginManifest) => m.hidden || m.suggestable === false

export function row(ctx: Ctx, m: PluginManifest): AppRow {
  const st = ctx.plugins.status(m)
  let account: { label: string } | undefined
  try { account = m.account?.(ctx) } catch { /* shown without an account */ }
  const names = [...m.tools.map((t) => [t.name, t.description] as const), ...(m.serverTools ?? []).map((t) => [serverToolName(t), ''] as const)]
  return {
    id: m.id, name: m.name, icon: m.icon, description: m.description, kind: kindOf(m), version: m.version, enabledGlobally: !ctx.plugins.isOff(m.id),
    ...(m.source ? { source: m.source } : {}), ...(m.connectFirst?.(ctx) ? { connectFirst: m.connectFirst(ctx) } : {}),
    state: st.state, ...(st.state === 'error' ? { error: st.error } : {}), ...(st.state === 'needs_connection' && st.hint ? { hint: st.hint } : {}), ...(account ? { account } : {}),
    usedBy: ctx.agents.list().filter((a) => a.kind === 'bot' && ctx.plugins.idsFor(a).includes(m.id)).map((a) => a.id),
    tools: names.map(([name, description]) => ({ name, description, outbound: m.outbound.includes(name), policy: ctx.plugins.policy(m.id, name) })),
    ...(m.id === CORE_PLUGIN ? { alwaysOn: true } : {}),
  }
}

export const appRows = (ctx: Ctx): AppRow[] => ctx.plugins.list().filter((m) => !hidden(m)).map((m) => row(ctx, m))

/** The Apps catalog, per-agent enable, global tool policy and the generic connect/disconnect routes. */
export function appRoutes(app: Hono, ctx: Ctx): void {
  const plugin = (id: string): PluginManifest => ctx.plugins.get(id) ?? (() => { throw new HttpError(404, 'No such app') })()

  app.get('/api/apps', (c) => c.json(appRows(ctx)))

  app.put('/api/apps/:id/agents/:agentId', async (c) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(await c.req.json())
    const m = plugin(c.req.param('id'))
    const a = ctx.agents.get(c.req.param('agentId'))
    if (!a) throw new HttpError(404, 'No such agent')
    if (m.id === CORE_PLUGIN) throw new HttpError(400, 'Core cannot be turned off')
    if (a.kind !== 'bot') throw new HttpError(400, 'Only Bots have apps')
    if (enabled && ctx.plugins.isOff(m.id)) throw new HttpError(400, `${m.name} is off in Settings. Turn it on in Settings > Plugins first.`)
    const cur = ctx.plugins.idsFor(a)
    const b = m.bundle?.(ctx) ?? {}
    const ids = [m.id, ...(b.plugins ?? [])]
    const skills = b.skills ? { skills: enabled ? [...new Set([...(a.skills ?? []), ...b.skills])] : (a.skills ?? []).filter((n) => !b.skills!.includes(n)) } : {}
    ctx.agents.update(a.id, { plugins: enabled ? [...new Set([...cur, ...ids])] : cur.filter((i) => !ids.includes(i)), ...skills })
    ctx.audit.log('app_toggled', a.id, { pluginId: m.id, enabled })
    return c.json({ ok: true })
  })

  app.put('/api/apps/:id/tools/:tool', async (c) => {
    const { policy } = z.object({ policy: z.enum(['allow', 'ask', 'block']) }).parse(await c.req.json())
    const m = plugin(c.req.param('id'))
    const tool = c.req.param('tool')
    if (![...m.tools.map((t) => t.name), ...(m.serverTools ?? []).map(serverToolName)].includes(tool)) throw new HttpError(404, 'No such tool')
    if (policy === 'ask' && (m.serverTools ?? []).some((p) => serverToolName(p) === tool)) throw new HttpError(400, 'Server-side tools run on the provider and cannot ask first: choose Allow or Block')
    const next = { ...ctx.settings.get().toolPolicy }
    delete next[tool]
    if (ctx.plugins.defaultPolicy(m.id, tool) !== policy) next[tool] = policy // only differences from the default are stored
    ctx.settings.put({ toolPolicy: next })
    ctx.audit.log('tool_policy', undefined, { pluginId: m.id, tool, policy })
    return c.json({ ok: true })
  })

  app.post('/api/apps/:id/connect', async (c) => {
    const m = plugin(c.req.param('id'))
    if (!m.connect) throw new HttpError(400, 'This app has nothing to connect')
    const body = z.record(z.unknown()).parse(await c.req.json().catch(() => ({})))
    try { return c.json(await m.connect(ctx, body)) } catch (e) {
      if (e instanceof HttpError) throw e
      throw new HttpError(400, errMsg(e)) // connect errors are the owner's to read (bad URL, refused sign-in)
    }
  })

  app.post('/api/apps/:id/disconnect', async (c) => {
    const m = plugin(c.req.param('id'))
    if (!m.disconnect) throw new HttpError(400, 'This app cannot be disconnected')
    await m.disconnect(ctx)
    const purged = await ctx.plugins.purgeSource(m.id)
    ctx.audit.log('app_disconnected', undefined, { pluginId: m.id, purged })
    return c.json({ ok: true })
  })
}
