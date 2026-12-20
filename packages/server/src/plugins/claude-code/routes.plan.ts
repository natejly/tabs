import type { CodeQuestionCard } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner, type Principal } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { runWidgetAction } from '../core/widgets.js'
import { answerPlan } from './plan.js'
import { sessions } from './store.js'

const Plan = z.object({ decision: z.enum(['accept', 'reject']), approvalId: z.string().max(200).optional(), textHash: z.string().regex(/^[0-9a-f]{64}$/).optional(), plan: z.string().max(40_000).optional(), reason: z.string().max(1000).optional() })
const Question = z.object({ entryId: z.string().min(1).max(200), answers: z.string().max(12_000).optional(), dismiss: z.boolean().optional() }).refine((b) => b.dismiss || !!b.answers, { message: 'Nothing to answer' })

/** The owner's answers to a proposed plan and to a waiting question. Owner-only (never a paired device): they decide what the agent does next. */
export function planRoutes(app: Hono, ctx: Ctx): void {
  const get = (id: string) => {
    const s = sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    return s
  }
  async function body<T>(c: { req: { json(): Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> {
    const p = schema.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    return p.data
  }
  app.post('/api/claude-code/sessions/:id/plan', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Plan)
    return c.json(await answerPlan(ctx, get(c.req.param('id')), b))
  })
  // The question (or post-restart resume card) the session waits on, as its widget holds it. null when nothing waits.
  app.get('/api/claude-code/sessions/:id/question', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const w = get(c.req.param('id')).waiting
    if ((w?.kind !== 'question' && w?.kind !== 'resume') || !w.entryId) return c.json(null)
    const e = ctx.tx.get(w.entryId)
    if (!e || e.body.kind !== 'widget' || e.body.state !== 'active') return c.json(null)
    const d = e.body.data as { title?: string; questions?: CodeQuestionCard['questions']; decided?: CodeQuestionCard['decided'] }
    return c.json({ entryId: w.entryId, title: String(d.title ?? ''), questions: d.questions ?? [], ...(d.decided ? { decided: d.decided } : {}) } satisfies CodeQuestionCard)
  })
  app.post('/api/claude-code/sessions/:id/question', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, Question)
    const w = get(c.req.param('id')).waiting
    if ((w?.kind !== 'question' && w?.kind !== 'resume') || w.entryId !== b.entryId) throw new HttpError(409, 'The session asked for something else since; look at the question again.')
    await runWidgetAction(ctx, b.entryId, b.dismiss ? 'dismiss' : 'answer', b.dismiss ? undefined : { answers: b.answers }, (c as unknown as { get(k: string): Principal | undefined }).get('principal'))
    return c.json({ ok: true })
  })
}
