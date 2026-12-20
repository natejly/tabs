import { CODE_ENGINES, type CodeEngineId, type CodeEnginesRes, type CodeHandoffRes } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { ownerOrPhone } from './ownerphone.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { defaultEngine, setDefaultEngine } from './engines.js'
import { continueOn, engineOptions, fork, modelProblem } from './handoff.js'
import { pub, sessions } from './store.js'

const Req = z.object({ engine: z.enum(CODE_ENGINES), model: z.string().max(200).optional(), profile: z.string().min(1).max(40).optional(), prompt: z.string().max(8000).optional() })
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
  const modelOk = async (engine: CodeEngineId, model?: string): Promise<void> => { const why = await modelProblem(ctx, engine, model); if (why) throw new HttpError(400, why) }
  app.get(`${B}/engines`, async (c) => {
    const no = ownerOrPhone(ctx, c); if (no) return no
    return c.json({ engines: await engineOptions(ctx) } satisfies CodeEnginesRes)
  })
  // The global default coding engine (Settings > Models). Was PUT /api/opencode/default-engine.
  app.get(`${B}/default-engine`, (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json({ engine: defaultEngine(ctx) ?? 'claude-code' })
  })
  app.put(`${B}/default-engine`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await parse(c, z.object({ engine: z.enum(CODE_ENGINES) }))
    setDefaultEngine(ctx, b.engine)
    return c.json({ engine: b.engine })
  })
  app.post(`${B}/sessions/:id/continue`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await parse(c, Req)
    const s = get(c.req.param('id'))
    await modelOk(b.engine, b.model)
    const n = await continueOn(ctx, s.id, { engine: b.engine, model: b.model, profile: b.profile, prompt: b.prompt }, by)
    return c.json({ sessionId: n.id, session: pub(n) } satisfies CodeHandoffRes)
  })
  app.post(`${B}/sessions/:id/fork`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await parse(c, ForkReq)
    const s = get(c.req.param('id'))
    const engine = b.engine ?? s.engine ?? 'claude-code'
    await modelOk(engine, b.model)
    const n = await fork(ctx, s.id, { engine, model: b.model, profile: b.profile, prompt: b.prompt, turn: b.turn }, by)
    return c.json({ sessionId: n.id, session: pub(n) } satisfies CodeHandoffRes)
  })
}
