import { ownerOrPhone } from '../claude-code/ownerphone.js'
import type { Ctx } from '../../ctx.js'

/** Owner, or a paired iPhone while "Let a paired phone watch Bot browsers" is on (default off: the picture can show a signed-in page). Read only. */
export const ownerOrWatchPhone = (ctx: Ctx, c: Parameters<typeof ownerOrPhone>[1]): Response | undefined => {
  if ((c.get('principal') as { kind: string } | undefined)?.kind === 'owner') return undefined
  if (ctx.settings.pluginSetting('boathouse-browser', 'phoneWatch') !== true) return c.json({ error: 'Turn on "Let a paired phone watch Bot browsers" in Browser settings to watch here' }, 403)
  return ownerOrPhone(ctx, c)
}


type P = { kind: string; deviceId?: string } | null | undefined
/** Who a browser socket belongs to: the owner, or a paired iPhone while "watch" is on (P77). Anything else: undefined. */
export const watchPrincipal = (ctx: Ctx, p: P): 'owner' | 'phone' | undefined => {
  if (p?.kind === 'owner') return 'owner'
  if (ctx.settings.pluginSetting('boathouse-browser', 'phoneWatch') !== true || p?.kind !== 'device' || !p.deviceId) return undefined
  const row = ctx.store<{ id: string; platform: string; revokedAt?: number }>('devices').get(p.deviceId)
  return row?.platform === 'ios' && !row.revokedAt ? 'phone' : undefined
}
/** May this viewer take control and send input? The owner always; a phone only while "Let a paired phone take control of Bot browsers" is on (default off). */
export const mayDrive = (ctx: Ctx, who: 'owner' | 'phone'): boolean => who === 'owner' || ctx.settings.pluginSetting('boathouse-browser', 'phoneControl') === true
