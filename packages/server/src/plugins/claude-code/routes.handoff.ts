import { CODE_ENGINES, type CodeEnginesRes, type CodeHandoffRes } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { continueOn, engineOptions, fork } from './handoff.js'
import { pub, sessions } from './store.js'

const Req = z.object({ engine: z.enum(CODE_ENGINES), model: z.string().max(200).optional(), prompt: z.string().max(8000).optional() })
const ForkReq = Req.partial({ engine: true }).extend({ turn: z.number().int().min(1).max(100_000).optional() })

/** Switch engine and fork (owner only: a phone never starts or moves a coding session). The menu lists only onboarded engines; a model must be one the engine listed. */
export function handoffRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code'
  const get = (id: string) => { const s = sessions(ctx).get(id); if (!s) throw new HttpError(404, 'No such session'); return s }
  const parse = async <T>(c: { req: { json(): Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> => {
    const p = schema.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    return p.data
  }
  const by = { source: 'user', origin: 'user', parent: { agentId: 'owner' } } as const
  const modelOk = async (engine: string, model?: string): Promise<void> => {
    if (!model) return
    const e = (await engineOptions(ctx)).find((x) => x.id === engine)
    if (e?.models.length && !e.models.some((m) => m.id === model)) throw new HttpError(400, `${model} is not a model ${e.label} can run here.`)
  }
  app.get(`${B}/engines`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json({ engines: await engineOptions(ctx) } satisfies CodeEnginesRes)
  })
  app.post(`${B}/sessions/:id/continue`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await parse(c, Req)
    const s = get(c.req.param('id'))
    await modelOk(b.engine, b.model)
    const n = await continueOn(ctx, s.id, { engine: b.engine, model: b.model, prompt: b.prompt }, by)
    return c.json({ sessionId: n.id, session: pub(n) } satisfies CodeHandoffRes)
  })
  app.post(`${B}/sessions/:id/fork`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await parse(c, ForkReq)
    const s = get(c.req.param('id'))
    const engine = b.engine ?? s.engine ?? 'claude-code'
    await modelOk(engine, b.model)
    const n = await fork(ctx, s.id, { engine, model: b.model, prompt: b.prompt, turn: b.turn }, by)
    return c.json({ sessionId: n.id, session: pub(n) } satisfies CodeHandoffRes)
  })
}
