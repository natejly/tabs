import crypto from 'node:crypto'
import type { Context, Hono } from 'hono'
import { clientKey } from './auth.js'
import type { Ctx } from './ctx.js'
import { handleDelivery, hookSecret, logDelivery } from './plugins/routines/hookrules.js'
import { sha256 } from './plugins/routines/triggers.js'

/** The one deliberate hole in owner auth: `POST /hooks/:id?k=<secret>`. Off unless the owner allows incoming webhooks. */
export const MAX_BODY = 64 * 1024
export const hookClock = { now: () => Date.now() }

/** Fixed-window counters, in memory (a restart resets them). */
class Window {
  private w = new Map<string, { start: number; n: number }>()
  /** 0 when allowed, else seconds to wait. */
  hit(key: string, limit: number, ms: number, now: number): number {
    if (this.w.size > 5000) for (const [k, v] of this.w) if (now - v.start >= ms) this.w.delete(k)
    let e = this.w.get(key)
    if (!e || now - e.start >= ms) this.w.set(key, (e = { start: now, n: 0 }))
    return ++e.n > limit ? Math.max(1, Math.ceil((e.start + ms - now) / 1000)) : 0
  }
}

/** /24 for IPv4, /48 for IPv6: what the audit log keeps. */
export function ipPrefix(ip: string): string {
  const v4 = /(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(ip)
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`
  return ip.includes(':') ? `${ip.split(':').slice(0, 3).join(':')}::/48` : 'local'
}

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

const DUMMY = crypto.randomBytes(32)

export function hookRoutes(app: Hono, ctx: Ctx): void {
  const global = new Window(), perIp = new Window(), perMin = new Window(), perHour = new Window(), logged = new Window()
  // Last hop, or the forwarded client when the peer is the local proxy (auth.ts).
  const peer = (c: Context): string => clientKey(c)

  app.post('/hooks/:id', async (c) => {
    const ip = ipPrefix(peer(c))
    const no = (reason: string, status: 401 | 404 | 413 | 429 | 503, error: string, retry?: number) => {
      // 'disabled' is never logged and 'rate_limited' once a minute per client: the limiter must not bound the audit table by request count.
      if (reason !== 'disabled' && (reason !== 'rate_limited' || !logged.hit(`${ip}`, 1, 60_000, hookClock.now())))
        ctx.audit.log('webhook_rejected', undefined, { reason, ip })
      return c.json({ error }, status, retry ? { 'Retry-After': String(retry) } : undefined)
    }
    if (!ctx.settings.get().allowWebhooks) return no('disabled', 503, 'disabled')
    const now = hookClock.now()
    const wait = global.hit('all', 300, 60_000, now) || perIp.hit(peer(c), 30, 60_000, now)
    if (wait) return no('rate_limited', 429, 'rate limited', wait)
    if (Number(c.req.header('content-length') ?? 0) > MAX_BODY) return no('too_large', 413, 'payload too large')

    // Unknown id, wrong secret, paused, done and non-webhook routines are all the same 404.
    const r = ctx.scheduler.get(c.req.param('id'))
    const want = r?.webhookDigest ? Buffer.from(r.webhookDigest, 'hex') : DUMMY
    const match = want.length === 32 && crypto.timingSafeEqual(sha256(c.req.query('k') ?? ''), want)
    if (!r || !match || r.trigger.kind !== 'webhook') return no('not_found', 404, 'not found')
    const { k: _k, ...query } = c.req.query()
    const headers = Object.fromEntries(c.req.raw.headers)
    const slow = perMin.hit(r.id, 60, 60_000, now) || perHour.hit(r.id, 120, 3_600_000, now)
    if (slow) {
      // The secret matched, so this is the owner's own routine: its log may say why a request never ran.
      logDelivery(ctx, r, { headers, query, raw: '' }, 'rate_limited', now)
      return no('rate_limited', 429, 'rate limited', slow)
    }
    const body = await readCapped(c.req.raw, MAX_BODY)
    if (body === null) return no('too_large', 413, 'payload too large')
    if (r.state !== 'active') { logDelivery(ctx, r, { headers, query, raw: body }, 'disabled', now); return no('not_found', 404, 'not found') }
    ctx.audit.log('webhook_fired', r.agentId, { routineId: r.id, bytes: Buffer.byteLength(body) })
    let secret: string | undefined
    try { secret = await hookSecret(ctx, r.id) } catch { secret = '' } // an unreadable reference rejects the delivery (an empty secret never matches)
    const v = handleDelivery(ctx, r, { headers, query, raw: body }, (text) => !!ctx.triggers.admit(r.id, { label: 'webhook', text }), now, secret)
    if (v.outcome === 'rejected_signature') return no('bad_signature', 401, 'bad signature')
    if (v.outcome === 'dispatch_failed') return no('dropped', ctx.settings.get().halted ? 503 : 429, 'routine not accepting events right now', 60)
    return c.json(v.outcome === 'accepted' ? { ok: true } : { ok: true, skipped: v.outcome }, 202)
  })
}
