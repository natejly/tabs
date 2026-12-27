import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError } from '../../util.js'
import { actorOf } from '../../scheduler.js'
import { postDigest } from './digest.js'
import { decideAction, limitHit } from './exec.js'
import { hostChoices, hostLabel, setAlwaysOn } from './hosts.js'
import { diskUsage, ensureHome, homeOf, wipeHome } from './home.js'
import { AUTONOMY } from './policy.js'
import { endAll, stopAll } from './procs.js'
import { hostRoutes, syncRemote, wipeRemote } from './remote.js'
import { actionsOf, logActivity, logOf, saveSettings, settingsOf } from './state.js'
import { statusOf } from './tools.js'

const bot = (ctx: Ctx, id: string) => { const a = ctx.agents.get(id); if (a?.kind !== 'bot') throw new HttpError(404, 'No such Bot'); return a }

export function botComputerRoutes(app: Hono, ctx: Ctx): void {
  hostRoutes(app, ctx)
  app.get('/api/botcomputer/hosts', (c) => c.json(hostChoices(ctx)))
  app.put('/api/botcomputer/hosts/:machineId/always-on', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const { on } = z.object({ on: z.boolean() }).parse(await c.req.json())
    setAlwaysOn(ctx, decodeURIComponent(c.req.param('machineId')), on)
    return c.json(hostChoices(ctx))
  })
  app.get('/api/botcomputer/:id', async (c) => {
    const a = bot(ctx, c.req.param('id'))
    const s = settingsOf(ctx, a.id)
    const { hosts, defaultId } = hostChoices(ctx)
    limitHit(ctx, a.id)
    await syncRemote(ctx, a.id)
    return c.json({
      // spentUsd: an app from before the dollar limit was removed breaks without it.
      settings: settingsOf(ctx, a.id), status: { ...statusOf(ctx, a.id), spentUsd: ctx.usage.spentToday().perBot[a.id] ?? 0 }, levels: AUTONOMY, hosts, hostId: s.hostId ?? defaultId, hostLabel: hostLabel(ctx, s.hostId),
      actions: actionsOf(ctx).list(a.id).sort((x, y) => y.createdAt - x.createdAt).slice(0, 30),
      log: logOf(ctx).list(a.id).slice(-40).reverse(),
    })
  })
  app.put('/api/botcomputer/:id/settings', async (c) => {
    const no = denyNonOwner(c, 'Only the home device can change what a Bot may do'); if (no) return no
    const a = bot(ctx, c.req.param('id'))
    const b = z.object({
      autonomy: z.enum(['report', 'workspace', 'full']).optional(), hostId: z.string().max(200).nullable().optional(),
      dailyMinutes: z.number().int().min(0).max(1440).optional(), quotaMb: z.number().int().min(50).max(200_000).optional(),
      extraProtected: z.array(z.string().max(100)).max(30).optional(), cloneSources: z.array(z.string().max(500)).max(30).optional(), dailySummary: z.boolean().optional(), resume: z.boolean().optional(),
    }).parse(await c.req.json())
    const cur = settingsOf(ctx, a.id)
    if (b.hostId) { const h = hostChoices(ctx).hosts.find((x) => x.id === b.hostId); if (!h) throw new HttpError(404, 'That computer is not linked'); if (!h.canHost) throw new HttpError(409, h.reason ?? 'That computer cannot host yet') }
    const { resume, hostId, ...rest } = b
    const next = saveSettings(ctx, { ...cur, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)), ...(hostId !== undefined ? { hostId: hostId ?? undefined } : {}), ...(resume ? { paused: undefined } : {}) })
    if (resume) ctx.usage.clearPauses()
    ctx.audit.log('botcomputer_settings', a.id, { patch: b, ...actorOf(c) })
    logActivity(ctx, a.id, 'settings', `Owner changed settings: ${Object.keys(rest).join(', ') || 'resume'}${rest.autonomy ? ` (autonomy now ${rest.autonomy})` : ''}`)
    return c.json(next)
  })
  app.post('/api/botcomputer/:id/stop-all', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const a = bot(ctx, c.req.param('id'))
    const n = stopAll(ctx, a.id, 'owner stop')
    logActivity(ctx, a.id, 'stop', `Owner stopped everything on its computer (${n} process${n === 1 ? '' : 'es'})`, true)
    return c.json({ stopped: n })
  })
  app.post('/api/botcomputer/:id/wipe', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const a = bot(ctx, c.req.param('id'))
    const { confirm } = z.object({ confirm: z.literal('wipe') }).parse(await c.req.json())
    void confirm
    await endAll(ctx, a.id, 'wipe')
    await wipeRemote(ctx, a.id).catch((e) => { throw new HttpError(503, errMsg(e)) }) // the host's folder first; the empty local stand-in is reset too
    await endAll(ctx, a.id, 'wipe') // what the Bot started while the host was asked
    wipeHome(ctx, a.id, a.name)
    logActivity(ctx, a.id, 'wipe', 'Owner wiped its computer', true)
    return c.json({ ok: true })
  })
  app.post('/api/botcomputer/:id/digest', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const a = bot(ctx, c.req.param('id'))
    return c.json({ posted: await postDigest(ctx, a.id, { force: true }) })
  })
  app.post('/api/botcomputer/actions/:id/:decision', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const d = c.req.param('decision')
    if (d !== 'approve' && d !== 'deny') throw new HttpError(404, 'No such decision')
    if (!actionsOf(ctx).get(c.req.param('id'))) throw new HttpError(404, 'No such request')
    return c.json(await decideAction(ctx, c.req.param('id'), d))
  })
  app.get('/api/botcomputer/:id/disk', (c) => { const a = bot(ctx, c.req.param('id')); ensureHome(ctx, a.id, a.name); return c.json(diskUsage(homeOf(ctx, a.id), true)) })
}
