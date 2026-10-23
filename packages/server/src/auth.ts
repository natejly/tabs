import crypto from 'node:crypto'
import type { MiddlewareHandler } from 'hono'
import type { Principal } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'

export type { Principal }

const digest = (s: string) => crypto.createHash('sha256').update(s).digest()

const LOOPBACK = ['127.0.0.1', '::1', '::ffff:127.0.0.1']

/** Only the owner's own Mac, directly: not through a proxy (Tailscale serve and friends add forwarding headers). */
export function isLoopback(c: { req: { header(n: string): string | undefined }; env?: unknown }): boolean {
  const addr = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress
  if (!addr || !LOOPBACK.includes(addr)) return false
  return !c.req.header('x-forwarded-for') && !c.req.header('forwarded') && !c.req.header('tailscale-user-login')
}

/** Rate-limit key per client. Headers are trusted only from the local tailscale proxy, the only thing that can reach a 127.0.0.1-bound server over loopback with them. */
export function clientKey(c: { req: { header(n: string): string | undefined }; env?: unknown }): string {
  const addr = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress
  if (!addr || !LOOPBACK.includes(addr)) return addr ?? 'unknown'
  return c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || c.req.header('tailscale-user-login') || 'loopback'
}

/** Owner token (constant time), else the first plugin that recognises it as a paired device's. */
export function makeAuthenticate(ctx: Ctx, ownerToken: string): (token?: string) => Principal | null {
  const want = digest(ownerToken)
  return (token) => {
    if (!token) return null
    if (crypto.timingSafeEqual(digest(token), want)) return { kind: 'owner' }
    for (const p of ctx.plugins.list()) {
      if (!p.principal) continue
      try {
        const hit = p.principal(ctx, token)
        if (hit) return hit
      } catch (e) { console.error(`[auth] ${p.id}.principal`, e) }
    }
    return null
  }
}

/** Device management and other home-only routes: a paired device's token is not enough. */
export const ownerOnly: MiddlewareHandler = async (c, next) => {
  if ((c.get('principal') as Principal | undefined)?.kind !== 'owner') return c.json({ error: 'Only the home device can do that' }, 403)
  await next()
}
