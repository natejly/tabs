import crypto from 'node:crypto'
import type { MiddlewareHandler } from 'hono'
import type { Principal } from '@grokbot/protocol'
import type { Ctx } from './ctx.js'

export type { Principal }

const digest = (s: string) => crypto.createHash('sha256').update(s).digest()

/** Only the owner's own Mac, directly: not through a proxy (Tailscale serve and friends add forwarding headers). */
export function isLoopback(c: { req: { header(n: string): string | undefined }; env?: unknown }): boolean {
  const addr = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress
  if (!addr || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr)) return false
  return !c.req.header('x-forwarded-for') && !c.req.header('forwarded') && !c.req.header('tailscale-user-login')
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
