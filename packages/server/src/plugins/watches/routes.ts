import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError } from '../../util.js'
import { logActivity } from '../botcomputer/state.js'
import { checkWatch, createWatch, decideWatch, gh, removeWatch } from './engine.js'
import { REPO } from './poll.js'
import { clampEvery, LIMITS, watchesOf, type WatchKind } from './store.js'
import { view } from './tools.js'

const cfg = z.record(z.string().max(2000)).default({})
export function watchRoutes(app: Hono, ctx: Ctx): void {
  const mine = (id: string) => watchesOf(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such watch') })()
  app.get('/api/watches', (c) => c.json({ watches: watchesOf(ctx).list(c.req.query('agentId') || undefined).map(view), limits: { minMinutes: Object.fromEntries(Object.entries(LIMITS.minMs).map(([k, v]) => [k, v / 60_000])), wakesPerHour: LIMITS.wakesPerHour } }))
  // For the routine form: the repositories the owner's sign-in shows, newest work first. The ones already watched are there even without it.
  app.get('/api/watches/repos', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const known = watchesOf(ctx).list().flatMap((w) => (w.kind === 'github' && w.config.repo ? [w.config.repo] : []))
    let problem: string | undefined
    const found = await gh(['api', 'user/repos?per_page=100&sort=pushed', '--jq', '.[].full_name']).then((out) => out.split('\n').map((x) => x.trim()).filter((x) => REPO.test(x)), (e: unknown) => { problem = errMsg(e); return [] })
    const seen = new Set<string>()
    return c.json({ repos: [...found, ...known].filter((x) => !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())), ...(problem ? { problem } : {}) })
  })
  app.post('/api/watches', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ agentId: z.string(), kind: z.enum(['git', 'github', 'url', 'log', 'command', 'schedule']), name: z.string().min(1).max(80), everyMinutes: z.number().min(1).max(1440).optional(), config: cfg }).parse(await c.req.json())
    if (ctx.agents.get(b.agentId)?.kind !== 'bot') throw new HttpError(404, 'No such Bot')
    return c.json(view(createWatch(ctx, { ...b, kind: b.kind as WatchKind, by: 'owner' })), 201)
  })
  app.patch('/api/watches/:id', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const w = mine(c.req.param('id'))
    const b = z.object({ name: z.string().min(1).max(80).optional(), everyMinutes: z.number().min(1).max(1440).optional(), paused: z.boolean().optional() }).parse(await c.req.json())
    const next = watchesOf(ctx).put({ ...w, ...(b.name ? { name: b.name } : {}), ...(b.everyMinutes ? { everyMs: clampEvery(w.kind, b.everyMinutes * 60_000) } : {}), ...(b.paused === undefined ? {} : b.paused ? { paused: 'owner' as const } : { paused: undefined, failures: 0, wakes: [], cooldownUntil: undefined, nextAt: Date.now() }) })
    ctx.audit.log('watch_updated', w.agentId, { watchId: w.id, patch: b })
    return c.json(view(next))
  })
  app.delete('/api/watches/:id', (c) => { const no = denyNonOwner(c); if (no) return no; removeWatch(ctx, mine(c.req.param('id'))); return c.json({ ok: true }) })
  app.post('/api/watches/:id/check', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const w = mine(c.req.param('id'))
    if (w.paused || w.kind === 'schedule') throw new HttpError(409, 'That watch is not polling')
    const next = await checkWatch(ctx, w)
    watchesOf(ctx).put(next)
    logActivity(ctx, w.agentId, 'settings', `Owner checked watch "${w.name}" now`)
    return c.json(view(next))
  })
  app.post('/api/watches/:id/:decision', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const d = c.req.param('decision')
    if (d !== 'approve' && d !== 'deny') throw new HttpError(404, 'No such action')
    const w = decideWatch(ctx, c.req.param('id'), d)
    return c.json(w ? view(w) : { ok: true })
  })
}
