import { SETTINGS_PATHS } from '@boathouse/protocol'
import { CORE_PLUGIN } from '@boathouse/protocol'
import type { AppRow, AppTool } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from './auth.js'
import type { Ctx } from './ctx.js'
import { defaultOn, forEveryBot, isHidden, kindOf } from './plugins/registry.js'
import { serverToolName, type PluginManifest } from './plugins/types.js'
import { errMsg, HttpError } from './util.js'

/** The ready plugin that provides each slot `m` consumes, when it is not `m` itself. */
const engineOf = (ctx: Ctx, m: PluginManifest) => (m.consumes ?? []).flatMap((slot) => {
  const r = ctx.slots.resolve(slot, {})
  const pm = 'p' in r && r.pluginId !== m.id ? ctx.plugins.get(r.pluginId) : undefined
  return pm && 'p' in r && ctx.plugins.status(pm).state === 'ready' ? [{ pm, label: r.p.label }] : []
})

export function row(ctx: Ctx, m: PluginManifest): AppRow {
  const st = ctx.plugins.status(m)
  let account: { label: string } | undefined
  try { account = m.account?.(ctx) } catch { /* shown without an account */ }
  let reach: { ok: boolean; cls?: string } | undefined
  try { reach = m.reach?.(ctx) } catch { /* unknown counts as reachable */ }
  const names = [...m.tools.map((t) => [t.name, t.description] as const), ...(m.serverTools ?? []).map((t) => [serverToolName(t), ''] as const)]
  const classOf = (pm: PluginManifest, name: string): AppTool['class'] => pm.tools.find((t) => t.name === name)?.readOnly ? 'read' : pm.risk?.noAllow?.includes(name) ? 'delete' : pm.outbound.includes(name) ? 'send' : 'write'
  return {
    id: m.id, name: m.name, icon: m.icon, ...(m.homepage ? { homepage: m.homepage } : {}), description: m.description, kind: kindOf(m), version: m.version, enabledGlobally: !ctx.plugins.isOff(m.id),
    ...(m.source ? { source: m.source } : {}), ...(m.integration ? { integration: m.integration } : {}), ...(m.connectFirst?.(ctx) ? { connectFirst: m.connectFirst(ctx) } : {}),
    state: st.state, ...(st.state === 'error' ? { error: st.error } : {}), ...(st.state === 'needs_connection' && st.hint ? { hint: st.hint } : {}), ...(account ? { account } : {}),
    ...(reach ? { reachable: reach.ok, ...(!reach.ok && reach.cls ? { reachClass: reach.cls as AppRow['reachClass'] } : {}) } : {}),
    ...(m.app ? { app: true } : {}), ...(forEveryBot(m) ? { everyBot: true } : {}), ...(st.state === 'needs_connection' && !ctx.plugins.isOff(m.id) ? { connect: ctx.plugins.connectVia(m) } : {}),
    usedBy: ctx.agents.list().filter((a) => a.kind === 'bot' && ctx.plugins.idsFor(a).includes(m.id)).map((a) => a.id),
    tools: [
      ...names.map(([name, description]) => ({ name, description, outbound: m.outbound.includes(name), policy: ctx.plugins.policy(m.id, name), class: classOf(m, name) })),
      ...engineOf(ctx, m).flatMap(({ pm, label }) => pm.tools.map((t) => ({ name: t.name, description: t.description, outbound: pm.outbound.includes(t.name), policy: ctx.plugins.policy(pm.id, t.name), engine: label, class: classOf(pm, t.name) }))),
    ],
    ...(m.consumes?.length ? { engines: m.consumes.map((slot) => {
      const r = ctx.slots.resolve(slot, {})
      return 'p' in r ? { slot, provider: r.id, label: r.p.label } : { slot, provider: ctx.slots.chosen(slot) === 'auto' ? '' : ctx.slots.chosen(slot), label: 'Not available' }
    }) } : {}),
    ...(m.id === CORE_PLUGIN || m.partOfCore ? { alwaysOn: true } : {}),
    ...(m.partOfCore ? { partOfCore: true } : {}),
    ...(m.id === CORE_PLUGIN || m.alwaysOn || m.partOfCore ? {} : { defaultOn: defaultOn(m) }),
    ...(m.coreSection ? { coreSection: m.coreSection } : {}),
    ...(m.id === CORE_PLUGIN ? { includes: coreIncludes(ctx) } : {}),
  }
}

/** Core's own sections, in display order. A plugin with no `coreSection` that is part of Core (memory, web, files...) is a basic. */
export const CORE_SECTIONS = ['Basics', 'Generative UI', 'Code', 'Computers', 'Self-improvement']
const sectionOf = (m: PluginManifest): string => m.coreSection ?? 'Basics'

function coreIncludes(ctx: Ctx): NonNullable<AppRow['includes']> {
  const members = ctx.plugins.list().filter((p) => p.partOfCore || p.coreSection)
  const rank = (m: PluginManifest) => { const i = CORE_SECTIONS.indexOf(sectionOf(m)); return i < 0 ? CORE_SECTIONS.length : i }
  return members.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).map(({ m: p }) => ({
    id: p.id, name: p.name, description: p.description, state: ctx.plugins.status(p).state, section: sectionOf(p),
    ...(p.partOfCore ? {} : {
      optional: true, defaultOn: defaultOn(p), enabledGlobally: !ctx.plugins.isOff(p.id),
      usedBy: ctx.agents.list().filter((a) => a.kind === 'bot' && ctx.plugins.idsFor(a).includes(p.id)).map((a) => a.id),
    }),
  }))
}

export const appRows = (ctx: Ctx): AppRow[] => ctx.plugins.list().filter((m) => m.listed || !isHidden(m)).map((m) => row(ctx, m))

/** The Apps catalog, per-agent enable, global tool policy and the generic connect/disconnect routes. */
export function appRoutes(app: Hono, ctx: Ctx): void {
  const plugin = (id: string): PluginManifest => ctx.plugins.get(id) ?? (() => { throw new HttpError(404, 'No such app') })()

  app.get('/api/apps', (c) => c.json(appRows(ctx)))

  app.put('/api/apps/:id/agents/:agentId', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const { enabled } = z.object({ enabled: z.boolean() }).parse(await c.req.json())
    const m = plugin(c.req.param('id'))
    const a = ctx.agents.get(c.req.param('agentId'))
    if (!a) throw new HttpError(404, 'No such agent')
    if (m.id === CORE_PLUGIN) throw new HttpError(400, 'Core cannot be turned off')
    if (m.partOfCore) throw new HttpError(400, `${m.name} is part of Core and cannot be turned off`)
    if (a.kind !== 'bot') throw new HttpError(400, 'Only Bots have apps')
    if (enabled && ctx.plugins.isOff(m.id)) throw new HttpError(400, `${m.name} is off for the whole app. Turn it on ${m.app || m.connection ? `from ${SETTINGS_PATHS.connections}` : `in ${SETTINGS_PATHS.builtIn}`} first.`)
    const cur = ctx.plugins.idsFor(a)
    const b = m.bundle?.(ctx) ?? {}
    const ids = [m.id, ...(b.plugins ?? [])]
    const skills = b.skills ? { skills: enabled ? [...new Set([...(a.skills ?? []), ...b.skills])] : (a.skills ?? []).filter((n) => !b.skills!.includes(n)) } : {}
    ctx.agents.update(a.id, { plugins: enabled ? [...new Set([...cur, ...ids])] : cur.filter((i) => !ids.includes(i)), ...skills })
    if (!enabled) ctx.agents.switchedOff(a.id, ids)
    ctx.audit.log('app_toggled', a.id, { pluginId: m.id, enabled })
    return c.json({ ok: true })
  })

  app.put('/api/apps/:id/tools/:tool', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const { policy } = z.object({ policy: z.enum(['allow', 'ask', 'block']) }).parse(await c.req.json())
    const m = plugin(c.req.param('id'))
    const tool = c.req.param('tool')
    const via = engineOf(ctx, m).find(({ pm }) => pm.tools.some((t) => t.name === tool))?.pm // an active provider's extra tool
    if (!via && ![...m.tools.map((t) => t.name), ...(m.serverTools ?? []).map(serverToolName)].includes(tool)) throw new HttpError(404, 'No such tool')
    if (policy === 'ask' && (m.serverTools ?? []).some((p) => serverToolName(p) === tool)) throw new HttpError(400, 'Server-side tools run on the provider and cannot ask first: choose Allow or Block')
    if (policy === 'allow' && ctx.plugins.noAllow((via ?? m).id, tool)) throw new HttpError(400, `${tool} can only be set to Ask or Block`)
    const next = { ...ctx.settings.get().toolPolicy }
    delete next[tool]
    if (ctx.plugins.defaultPolicy((via ?? m).id, tool) !== policy) next[tool] = policy // only differences from the default are stored
    ctx.settings.put({ toolPolicy: next }, 'owner')
    ctx.audit.log('tool_policy', undefined, { pluginId: (via ?? m).id, tool, policy })
    return c.json({ ok: true })
  })

  app.post('/api/apps/:id/connect', async (c, next) => {
    const no = denyNonOwner(c); if (no) return no
    const m = plugin(c.req.param('id'))
    if (!m.connect) { if (m.ownConnectRoutes) return next(); throw new HttpError(400, 'This app has nothing to connect') } // or it serves this path itself
    const body = z.record(z.unknown()).parse(await c.req.json().catch(() => ({})))
    try { return c.json(await m.connect(ctx, body)) } catch (e) {
      if (e instanceof HttpError) throw e
      throw new HttpError(400, errMsg(e)) // connect errors are the owner's to read (bad URL, refused sign-in)
    }
  })

  app.post('/api/apps/:id/disconnect', async (c, next) => {
    const no = denyNonOwner(c); if (no) return no // drops the app's credentials and purges what it synced
    const m = plugin(c.req.param('id'))
    if (!m.disconnect) { if (m.ownConnectRoutes) return next(); throw new HttpError(400, 'This app cannot be disconnected') } // or it serves this path itself
    await m.disconnect(ctx)
    const purged = await ctx.plugins.purgeSource(m.id)
    ctx.audit.log('app_disconnected', undefined, { pluginId: m.id, purged })
    return c.json({ ok: true })
  })
}
