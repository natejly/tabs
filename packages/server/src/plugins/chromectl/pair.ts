import type { Context, Hono } from 'hono'
import { isLoopback } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { pairExtensionToken, rateAllow } from '../capture/index.js'

/** The Boathouse extension's ID, fixed by the public `key` in clients/browser-extension/manifest.json. */
export const EXTENSION_IDS = ['ddhfbohjlpendkdhjjbhkbddcnmmfgik']
/** A Web Store build gets its own ID: BOATHOUSE_EXTENSION_IDS=id1,id2. */
const allowedOrigins = (): Set<string> =>
  new Set([...EXTENSION_IDS, ...(process.env.BOATHOUSE_EXTENSION_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean)].map((id) => `chrome-extension://${id}`))

/** Turn Your Chrome on: globally and for every Bot (it is on by default; this undoes a global off). The owner can still switch it off per Bot in Apps. */
function enableYourChrome(ctx: Ctx): void {
  const off = ctx.settings.get().disabledPlugins
  if (off.includes('chromectl')) ctx.settings.put({ disabledPlugins: off.filter((id) => id !== 'chromectl') })
  const m = ctx.plugins.get('chromectl')
  if (m) ctx.plugins.enableForAll(m)
}

/**
 * Local one-step pairing. Safe because a web page can't forge Origin, other extensions have other IDs, and a tailscale-serve'd
 * request carries forwarding headers (isLoopback rejects it). Local processes running as the owner can already read the owner token.
 */
export function pairRoutes(app: Hono, ctx: Ctx): void {
  app.post('/api/chromectl/pair', (c: Context) => {
    if (!isLoopback(c) || !allowedOrigins().has(c.req.header('origin') ?? '')) return c.json({ error: 'Pairing is only for the Boathouse extension on this Mac.' }, 403)
    const ip = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? 'unknown'
    if (!rateAllow(ip)) return c.json({ error: 'Too many attempts' }, 429)
    const token = pairExtensionToken(ctx)
    enableYourChrome(ctx)
    ctx.audit.log('chromectl_paired', undefined, {}) // never the token
    return c.json({ token })
  })
}
