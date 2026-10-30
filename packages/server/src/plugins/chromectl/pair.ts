import type { Context, Hono } from 'hono'
import { isLoopback } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { extensionPaired, pairExtensionToken, rateAllow } from '../capture/index.js'
import { mintLocalDevice } from '../devices/index.js'

/** The Boathouse extension's ID, fixed by the public `key` in clients/browser-extension/manifest.json. */
export const EXTENSION_IDS = ['ddhfbohjlpendkdhjjbhkbddcnmmfgik']
/** A Web Store build gets its own ID: BOATHOUSE_EXTENSION_IDS=id1,id2. */
export const allowedOrigins = (): Set<string> =>
  new Set([...EXTENSION_IDS, ...(process.env.BOATHOUSE_EXTENSION_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean)].map((id) => `chrome-extension://${id}`))

/** Turn Your Chrome on globally (undoes a global off), and for every Bot on the first-ever pairing only: a re-pair (or a second profile) must not give it back to a Bot the owner removed it from. */
function enableYourChrome(ctx: Ctx, firstPairing: boolean): void {
  const off = ctx.settings.get().disabledPlugins
  if (off.includes('chromectl')) ctx.settings.put({ disabledPlugins: off.filter((id) => id !== 'chromectl') })
  const m = ctx.plugins.get('chromectl')
  if (m && firstPairing) ctx.plugins.enableForAll(m)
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
    // ?panel=1: the side panel only needs its chat device; it must not rotate the control token or switch Your Chrome back on.
    const panelOnly = c.req.query('panel') === '1'
    // A revoked panel stays revoked until the owner pairs the extension again (non-panel flow); else its 401 re-pair loop would undo the revoke.
    // One device row (and control token) per Chrome profile: the extension sends its own random id; no id = the legacy shared row.
    const dev = c.req.query('device') ?? ''
    if (dev && !/^[0-9a-f-]{16,64}$/i.test(dev)) return c.json({ error: 'Bad device id' }, 400)
    const id = dev ? `chrome-extension-${dev.toLowerCase()}` : 'chrome-extension'
    const minted = mintLocalDevice(ctx, id, 'Chrome side panel', 'web', panelOnly)
    if (!minted) return c.json({ error: 'Revoked in Boathouse Settings > Devices' }, 403)
    const first = !extensionPaired(ctx)
    const token = panelOnly ? undefined : pairExtensionToken(ctx, dev ? id : undefined)
    if (!panelOnly) enableYourChrome(ctx, first)
    // The side panel talks to the chat API, which a capture token can't; a device row (revocable in Settings > Devices) can.
    const { deviceId, deviceToken } = minted
    ctx.audit.log(panelOnly ? 'chromectl_panel_paired' : 'chromectl_paired', undefined, { deviceId }) // never the tokens
    return c.json({ token, deviceToken })
  })
}
