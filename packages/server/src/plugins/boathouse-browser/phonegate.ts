import { ownerOrPhone } from '../claude-code/ownerphone.js'
import type { Ctx } from '../../ctx.js'

/** Owner, or a paired iPhone while "Let a paired phone watch Bot browsers" is on (default off: the picture can show a signed-in page). Read only. */
export const ownerOrWatchPhone = (ctx: Ctx, c: Parameters<typeof ownerOrPhone>[1]): Response | undefined => {
  if ((c.get('principal') as { kind: string } | undefined)?.kind === 'owner') return undefined
  if (ctx.settings.pluginSetting('boathouse-browser', 'phoneWatch') !== true) return c.json({ error: 'Turn on "Let a paired phone watch Bot browsers" in Browser settings to watch here' }, 403)
  return ownerOrPhone(ctx, c)
}

