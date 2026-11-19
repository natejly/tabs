import type { Ctx } from '../../ctx.js'

/** The home device, or a paired iPhone: the phone is the owner away from the Mac. Other device tokens (the side panel) stay out. Returns the refusal, or undefined. */
export const ownerOrPhone = (ctx: Ctx, c: { get(k: string): unknown; json(b: unknown, s: 403): Response }): Response | undefined => {
  const p = c.get('principal') as { kind: string; deviceId?: string } | undefined
  if (p?.kind === 'owner') return undefined
  const row = p?.kind === 'device' && p.deviceId ? ctx.store<{ id: string; platform: string; revokedAt?: number }>('devices').get(p.deviceId) : undefined
  return row?.platform === 'ios' && !row.revokedAt ? undefined : c.json({ error: 'Only the home device or a paired phone can do that' }, 403)
}
