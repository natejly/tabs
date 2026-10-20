import crypto from 'node:crypto'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { MODES, SSE_HEARTBEAT_MS, SURFACES } from '@grokbot/protocol'
import type { BoxResponse, CredentialResponse, Entry, Machine, Mode, Surface } from '@grokbot/protocol'
import { boxName } from './box.js'
import { bridgeRoutes } from './bridge.js'
import type { Ctx } from './ctx.js'
import { HttpError } from './util.js'

const ALLOWED_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173', 'null', 'file://'])
const digest = (s: string) => crypto.createHash('sha256').update(s).digest()

const modes = z.record(z.enum(SURFACES as [Surface, ...Surface[]]), z.enum(MODES as [Mode, ...Mode[]]))
const agentPatch = z.object({
  name: z.string().min(1).max(100),
  emoji: z.string().max(16),
  color: z.string().max(32),
  instructions: z.string().max(20_000),
  model: z.string().max(100),
  kind: z.enum(['bot', 'room']),
  memberAgentIds: z.array(z.string()).max(50),
  approvalModes: modes,
})
const sendPrompt = z.object({
  agentId: z.string(),
  messageId: z.string().min(1),
  text: z.string(),
  images: z.array(z.object({ mediaType: z.string(), dataBase64: z.string() })).max(10).optional(),
})

export function createApp(ctx: Ctx, token: string): Hono {
  const app = new Hono()
  const want = digest(token)
  const authed = (given: string | undefined) => !!given && crypto.timingSafeEqual(digest(given), want)

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status)
    if (err instanceof z.ZodError) return c.json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }, 400)
    if (err instanceof SyntaxError) return c.json({ error: 'Invalid JSON body' }, 400)
    console.error('[http]', err)
    return c.json({ error: 'Internal error' }, 500)
  })

  app.use('*', cors({ origin: (o) => (ALLOWED_ORIGINS.has(o) ? o : null), allowHeaders: ['Authorization', 'Content-Type'], allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] }))

  app.get('/health', (c) => c.json({ ok: true }))
  app.route('/uc', bridgeRoutes(ctx.bridge)) // machine-credential auth, not the owner token

  app.use('/api/*', async (c, next) => {
    if (!authed(c.req.header('authorization')?.replace(/^Bearer /, ''))) return c.json({ error: 'unauthorized' }, 401)
    await next()
  })
  app.use('/events', async (c, next) => {
    if (!authed(c.req.header('authorization')?.replace(/^Bearer /, '') ?? c.req.query('token'))) return c.json({ error: 'unauthorized' }, 401)
    await next()
  })

  // ---- SSE ----
  app.get('/events', (c) => {
    const agentId = c.req.query('agentId') || undefined
    const since = Number(c.req.query('since')) || 0
    return streamSSE(c, async (stream) => {
      const send = (event: string, data: unknown) => void stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {})
      // Subscribe and replay in one synchronous block so nothing is missed or duplicated.
      const off = ctx.hub.subscribe((ch, p) => {
        if (ch === 'entry' && agentId && (p as Entry).agentId !== agentId) return
        send(ch, p)
      })
      stream.onAbort(off)
      for (const e of ctx.tx.since(since, agentId)) send('entry', e)
      while (!stream.aborted) {
        await stream.sleep(SSE_HEARTBEAT_MS)
        if (!stream.aborted) await stream.write(': heartbeat\n\n').catch(() => {})
      }
    })
  })

  // ---- agents ----
  app.get('/api/agents', (c) => c.json(ctx.agents.list()))
  app.post('/api/agents', async (c) => c.json(ctx.agents.create(agentPatch.partial().parse(await c.req.json())), 201))
  app.patch('/api/agents/:id', async (c) => c.json(ctx.agents.update(c.req.param('id'), agentPatch.partial().parse(await c.req.json()))))
  app.delete('/api/agents/:id', async (c) => {
    const id = c.req.param('id')
    const a = ctx.agents.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    if (a.isMain) throw new HttpError(400, 'The main Bot cannot be deleted')
    ctx.loop.interrupt(id)
    for (const r of ctx.scheduler.list(id)) ctx.scheduler.remove(r.id)
    ctx.memories.delByAgent(id)
    ctx.agents.remove(id)
    if (a.kind === 'bot') void ctx.box.reset(id).catch(() => {})
    return c.json({ ok: true })
  })
  app.post('/api/agents/:id/fresh', (c) => c.json(ctx.agents.fresh(c.req.param('id'))))
  app.get('/api/agents/:id/transcript', (c) => {
    const id = c.req.param('id')
    if (!ctx.agents.get(id)) throw new HttpError(404, 'No such agent')
    const before = c.req.query('before')
    return c.json({ entries: ctx.tx.page(id, before ? Number(before) : undefined, Number(c.req.query('limit')) || 100) })
  })
  app.get('/api/agents/:id/box', async (c) => {
    const id = c.req.param('id')
    const state = ctx.agents.get(id)?.kind === 'bot' ? await ctx.box.state(id) : 'absent'
    return c.json({ state, containerName: boxName(id) } satisfies BoxResponse)
  })
  app.post('/api/agents/:id/box/reset', async (c) => {
    const id = c.req.param('id')
    if (ctx.agents.get(id)?.kind !== 'bot') throw new HttpError(404, 'No such Bot')
    await ctx.box.reset(id)
    return c.json({ state: await ctx.box.state(id), containerName: boxName(id) } satisfies BoxResponse)
  })

  // ---- runs ----
  app.post('/api/sendPrompt', async (c) => c.json(await ctx.loop.sendPrompt(sendPrompt.parse(await c.req.json()))))
  app.post('/api/interrupt', async (c) => {
    const { agentId } = z.object({ agentId: z.string() }).parse(await c.req.json())
    return c.json({ hadActiveRun: ctx.loop.interrupt(agentId) })
  })
  app.post('/api/approvals/:id/resolve', async (c) => {
    const { resolution } = z.object({ resolution: z.enum(['allow-once', 'deny', 'always']) }).parse(await c.req.json())
    if (!ctx.approvals.resolve(c.req.param('id'), resolution)) throw new HttpError(404, 'No pending approval with that id')
    return c.json({ ok: true })
  })

  // ---- tasks / routines / memories / library ----
  app.get('/api/tasks', (c) => c.json(ctx.tasks.list(c.req.query('agentId') || undefined)))
  app.post('/api/tasks/:id/cancel', (c) => c.json({ cancelled: ctx.tasks.cancel(c.req.param('id')) }))

  app.get('/api/routines', (c) => c.json(ctx.scheduler.list(c.req.query('agentId') || undefined)))
  app.patch('/api/routines/:id', async (c) => {
    const { paused } = z.object({ paused: z.boolean() }).parse(await c.req.json())
    return c.json(ctx.scheduler.update(c.req.param('id'), { paused }))
  })
  app.delete('/api/routines/:id', (c) => (ctx.scheduler.remove(c.req.param('id')), c.json({ ok: true })))
  app.post('/api/routines/:id/run', (c) => (ctx.scheduler.runNow(c.req.param('id')), c.json({ ok: true })))

  app.get('/api/memories', (c) => c.json(ctx.memories.list(c.req.query('agentId') || undefined)))
  app.delete('/api/memories/:id', (c) => {
    if (!ctx.memories.del(c.req.param('id'))) throw new HttpError(404, 'No such memory')
    return c.json({ ok: true })
  })

  app.get('/api/documents', (c) => c.json(ctx.docs.list()))
  app.get('/api/documents/:id', (c) => {
    const d = ctx.docs.get(c.req.param('id'))
    if (!d) throw new HttpError(404, 'No such document')
    return c.json(d)
  })
  app.delete('/api/documents/:id', (c) => {
    if (!ctx.docs.del(c.req.param('id'))) throw new HttpError(404, 'No such document')
    return c.json({ ok: true })
  })

  // ---- settings / machines / bridge credential ----
  app.get('/api/settings', (c) => c.json(ctx.settings.get()))
  app.put('/api/settings', async (c) => c.json(ctx.settings.put(await c.req.json())))
  app.get('/api/machines', (c) => c.json(ctx.bridge.machines.list() satisfies Machine[]))
  app.post('/api/uc/credential', async (c) => {
    const b = z.object({ machineId: z.string().min(1).max(200), label: z.string().max(200) }).parse(await c.req.json())
    return c.json({ credential: ctx.bridge.mintCredential(b.machineId, b.label) } satisfies CredentialResponse)
  })

  return app
}
