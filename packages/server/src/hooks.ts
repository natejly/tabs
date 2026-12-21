import type { Context, Hono } from 'hono'
import { clientKey } from './auth.js'
import type { Ctx } from './ctx.js'
import { deliver, logDelivery } from './plugins/routines/hookrules.js'
import { admit, hookClock, ipPrefix, MAX_BODY, refuse, type Refusal } from './plugins/routines/hookgate.js'

/** The one deliberate hole in owner auth: `POST /hooks/:id?k=<secret>`. Off unless the owner allows incoming webhooks. */
export { hookClock, ipPrefix, MAX_BODY }

async function readCapped(req: Request, max: number): Promise<string | null> {
  const reader = req.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.byteLength
    if (n > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export function hookRoutes(app: Hono, ctx: Ctx): void {
  app.post('/hooks/:id', async (c) => {
    const src = clientKey(c) // the last hop, or the forwarded client when the peer is the local proxy (auth.ts)
    const now = hookClock.now()
    const g = admit(ctx, { id: c.req.param('id'), k: c.req.query('k') ?? '', src }, now)
    const { k: _k, ...query } = c.req.query()
    const headers = Object.fromEntries(c.req.raw.headers)
    const no = (x: Refusal) => c.json({ error: x.error }, x.status, x.retry ? { 'Retry-After': String(x.retry) } : undefined)
    if (!g.ok) {
      if (g.slow) logDelivery(ctx, g.slow, { headers, query, raw: '' }, 'rate_limited', now)
      return no(g.refusal)
    }
    const r = g.r
    if (Number(c.req.header('content-length') ?? 0) > MAX_BODY) return no(refuse(ctx, src, { reason: 'too_large', status: 413, error: 'payload too large' }))
    const body = await readCapped(c.req.raw, MAX_BODY)
    if (body === null) return no(refuse(ctx, src, { reason: 'too_large', status: 413, error: 'payload too large' }))
    const v = await deliver(ctx, r, { headers, query, raw: body }, src, now)
    return v.refusal ? no(v.refusal) : c.json(v.body, 202)
  })
}
