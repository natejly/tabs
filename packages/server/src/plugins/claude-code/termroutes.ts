import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { termEntry, termList, termRead, termReady, termSeed } from './term.js'

const Input = z.object({ data: z.string().min(1).max(8192) })
const Size = z.object({ cols: z.number().int().min(2).max(500), rows: z.number().int().min(2).max(200) })
/** Keystrokes and resize: the owner (desktop) or a paired device (the phone), the same gate as the Bot's screen. */
export const canDrive = (c: unknown): boolean => {
  const k = (c as { get(k: string): { kind?: string } | undefined }).get('principal')?.kind
  return k === 'owner' || k === 'device'
}

/** Generic coding-terminal endpoints: list, scrollback, input, resize. Any CLI plugin registers entries with `termRegister`. */
export function termRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/coding/terminals', (c) => c.json(termList(ctx, c.req.query('agentId')).map((e) => ({ id: e.id, agentId: e.agentId, cli: e.cli, title: e.title, startedAt: e.startedAt, live: e.live(), interactive: !!e.write }))))
  app.get('/api/coding/terminals/:id/term', (c) => {
    const e = termEntry(ctx, c.req.param('id'))
    if (!e) throw new HttpError(404, 'No such terminal')
    if (!termReady(ctx, e.id) && e.seed) termSeed(ctx, e.id, e.seed())
    const q = Number(c.req.query('after'))
    return c.json(termRead(ctx, e.id, Number.isFinite(q) && q > 0 ? Math.floor(q) : 0))
  })
  const live = (c: { req: { param(k: string): string } }) => {
    const e = termEntry(ctx, c.req.param('id'))
    if (!e) throw new HttpError(404, 'No such terminal')
    if (!e.live()) throw new HttpError(409, 'The session is not running')
    return e
  }
  app.post('/api/coding/terminals/:id/input', async (c) => {
    if (!canDrive(c)) return c.json({ error: 'Only the owner can do that' }, 403)
    const p = Input.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'Nothing to send')
    const e = live(c)
    if (!e.write) throw new HttpError(409, 'This session has no interactive terminal')
    e.write(p.data.data)
    return c.json({ ok: true })
  })
  app.post('/api/coding/terminals/:id/resize', async (c) => {
    if (!canDrive(c)) return c.json({ error: 'Only the owner can do that' }, 403)
    const p = Size.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'cols and rows are required')
    live(c).resize?.(p.data.cols, p.data.rows)
    return c.json({ ok: true })
  })
}
