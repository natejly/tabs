import crypto from 'node:crypto'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { isTailnetBindHost } from '@tabs/protocol'
import { smallJson } from '@tabs/protocol/proof'
import { isTailnet, socketAddr } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import { homeApp } from './pairback.js'
import { machineIdIn } from './rules.js'

// Pairing without a code trusts a computer, and Tailscale only says which computer calls, never which program: a Bot's shell there could ask too. So the app gets a one-use nonce from its own
// server, its request carries that, and the server it asked asks back, at the caller's own address, whether the Tabs there made it.

const TTL_MS = 30_000
/** Where computers() (desktop tailscale.ts) finds a Tabs. Never the caller's choice, nor this server's own port: where Tabs is on 4000 any other port is free for a program to answer on. */
const PORT = 4000
interface Nonce { ip: string; machineId: string; until: number }
const nonces = new CtxWeakMap<Map<string, Nonce>>()
const made = (ctx: Ctx): Map<string, Nonce> => nonces.get(ctx) ?? (nonces.set(ctx, new Map()), nonces.get(ctx)!)

/** The caller's own address: the socket's, whatever a header or a trusted proxy says. */
export const callerIp = (c: Context): string => (socketAddr(c) ?? '').replace(/^::ffff:/i, '')
/** This computer's own address that the connection came in at. */
export const localIp = (c: Context): string => ((c.env as { incoming?: { socket?: { localAddress?: string } } } | undefined)?.incoming?.socket?.localAddress ?? '').replace(/^::ffff:/i, '')
const FORWARDED = ['forwarded', 'x-forwarded-for', 'x-real-ip', 'via']
/** A direct tailnet call that no web page can make: no Origin, the Host is a tailnet address, not a name (DNS rebinding), and no proxy in between (the socket would not say who asks). */
export const plainTailnet = (c: Context): boolean => isTailnet(c) && c.req.header('origin') === undefined && !FORWARDED.some((h) => c.req.header(h) !== undefined) && isTailnetBindHost((c.req.header('host') ?? '').replace(/:\d+$/, ''))
export const isJson = (c: Context): boolean => (c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json')

/** For the app on this computer alone: a nonce for asking the server at `url`, good once, for that address, for as long as an ask takes. */
export function nonceRoute(app: Hono, ctx: Ctx): void {
  app.post('/api/devices/pair/vouch', async (c) => {
    if (!homeApp(c)) return c.json({ error: 'Only the app on this computer can ask for that' }, 403)
    const b = z.object({ url: z.string().url().max(200), machineId: machineIdIn }).parse(await c.req.json())
    const u = new URL(b.url), m = made(ctx), now = Date.now()
    if (u.protocol !== 'http:' || !isTailnetBindHost(u.hostname)) throw new HttpError(400, 'Only a Tailscale address can be asked')
    if (!ctx.bridge.isHome(b.machineId)) throw new HttpError(409, 'Tabs is still starting here. Try again in a moment.')
    for (const [k, n] of m) if (n.until <= now) m.delete(k)
    const nonce = crypto.randomBytes(24).toString('hex')
    m.set(nonce, { ip: u.hostname, machineId: b.machineId, until: now + TTL_MS })
    return c.json({ nonce })
  })
}

/** The answer to another server's question: which computer this is, if the Tabs here made that nonce for the one asking. `allow`: the per-address limit on pairing attempts. */
export function vouchRoute(app: Hono, ctx: Ctx, allow: (ip: string) => boolean): void {
  app.post('/pair/vouch', async (c) => {
    if (!plainTailnet(c)) return c.json({ error: 'Not from here' }, 403)
    if (!allow(callerIp(c))) return c.json({ error: 'Too many attempts. Wait a minute and try again.' }, 429)
    if (!isJson(c)) return c.json({ error: 'Send JSON' }, 415)
    const { nonce } = z.object({ nonce: z.string().max(100) }).parse(await c.req.json())
    const n = made(ctx).get(nonce)
    made(ctx).delete(nonce)
    return n && n.ip === callerIp(c) && n.until > Date.now() ? c.json({ machineId: n.machineId }) : c.json({ error: 'Tabs here did not ask' }, 403)
  })
}

/** Did the Tabs at `ip` make this nonce, and is it that computer? `silent`: no Tabs answers there. Another program on that port could say yes: it proves which computer asks, not that Tabs is on it. */
export async function vouched(ip: string, nonce: string, machineId: string, f: typeof fetch = fetch): Promise<'yes' | 'no' | 'silent'> {
  try {
    const r = await f(`http://${ip}:${PORT}/pair/vouch`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nonce }), signal: AbortSignal.timeout(5000) })
    const j = (await smallJson(r, 1000)) as { machineId?: unknown } | null
    return !j ? 'silent' : r.ok && j.machineId === machineId ? 'yes' : 'no'
  } catch { return 'silent' }
}
