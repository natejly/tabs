import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { isTailnetBindHost, type PairBackOffer, type Principal } from '@tabs/protocol'
import { appOwner, clientKey, isCli, isLoopback, isTailnet } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import { ended, homeId } from './index.js'
import { machineIdIn } from './rules.js'

// Pairing gives one direction: the computer that paired can use this server, and this server can run things there. For the other direction that computer offers a code for ITS server here,
// and the app on this computer redeems it. The offer waits in memory only (it holds a code), five minutes, one per computer.

const TTL_MS = 5 * 60_000
type Offer = PairBackOffer & { expiresAt: number }
const offers = new CtxWeakMap<Map<string, Offer>>()
const live = (ctx: Ctx): Map<string, Offer> => {
  const m = offers.get(ctx) ?? (offers.set(ctx, new Map()), offers.get(ctx)!)
  for (const [k, o] of m) if (o.expiresAt <= Date.now()) m.delete(k)
  return m
}
/** That computer was removed, or it left: what it offered is not taken any more. */
export const dropOffer = (ctx: Ctx, deviceId: string): void => { offers.get(ctx)?.delete(deviceId) }
const principalOf = (c: Context) => c.get('principal' as never) as Principal | undefined
/** A computer paired with full control: only it may offer. The `tabs` command and area-limited tokens may not. */
const pairedOwner = (c: Context): string | undefined => { const p = principalOf(c); return p?.kind === 'owner' && p.via && !isCli(p) && !p.scope ? p.via : undefined }
/** The app on this computer: the codes are for it alone (a Bot's shell holds the `tabs` token). */
export const homeApp = (c: Context): boolean => { const p = principalOf(c); return appOwner(p) && p?.kind === 'owner' && !p.via }

const body = z.object({ url: z.string().url().max(500), code: z.string().regex(/^\d{6,8}$/), name: z.string().trim().min(1).max(60), machineId: machineIdIn })

/** `alone`: Tailscale's name for this caller, if it may pair with no code and no question (the owner's switch is on, it is the owner's own computer, and the owner did not remove or refuse it). */
export function pairBackRoutes(app: Hono, ctx: Ctx, alone: (ip: string, machineId: string) => Promise<string | undefined>): void {
  // Which computer this is, so the other side can see whether it is already paired there.
  app.get('/api/devices/pair/back', (c) => {
    if (!pairedOwner(c)) return c.json({ error: 'Only a computer paired with full control can ask' }, 403)
    return c.json({ machineId: homeId(ctx) ?? null })
  })
  app.post('/api/devices/pair/back', async (c) => {
    const deviceId = pairedOwner(c)
    if (!deviceId) return c.json({ error: 'Only a computer paired with full control can offer that' }, 403)
    const b = body.parse(await c.req.json())
    const u = new URL(b.url), ip = clientKey(c).replace(/^::ffff:/i, '')
    // A computer may offer its own server only: the plain address it calls from, or an https name (which the owner is asked about, since it cannot be checked here).
    const own = isTailnet(c) && u.protocol === 'http:' && isTailnetBindHost(u.hostname) && u.hostname === ip
    if (!own && u.protocol !== 'https:' && !isLoopback(c)) throw new HttpError(400, 'A computer can only offer its own server')
    const known = own ? await alone(ip, b.machineId) : undefined, ask = !known
    if (ended(ctx, deviceId)) return c.json({ error: 'unauthorized' }, 401)
    live(ctx).set(deviceId, { id: deviceId, url: u.origin, code: b.code, name: known ?? b.name, // with no question, what the owner is told is not the caller's word
      machineId: b.machineId, ask, expiresAt: Date.now() + TTL_MS })
    ctx.audit.log('pair_back_offered', undefined, { deviceId, url: u.origin, ask }) // never the code
    return c.json({ ask })
  })
  app.get('/api/devices/pair/back/waiting', (c) => (homeApp(c) ? c.json({ waiting: live(ctx).size }) : c.json({ error: 'Only the app on this computer can read these' }, 403)))
  // Each offer is handed over once.
  app.post('/api/devices/pair/back/claim', (c) => {
    if (!homeApp(c)) return c.json({ error: 'Only the app on this computer can read these' }, 403)
    const m = live(ctx), out = [...m.values()].map(({ expiresAt: _, ...o }): PairBackOffer => o)
    m.clear()
    return c.json(out)
  })
}
