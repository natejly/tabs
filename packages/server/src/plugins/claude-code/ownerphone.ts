import type { Ctx } from '../../ctx.js'

/** The home device, or a paired iPhone: the phone is the owner away from the Mac. Other device tokens (the side panel) stay out. Returns the refusal, or undefined. */
export const ownerOrPhone = (ctx: Ctx, c: { get(k: string): unknown; json(b: unknown, s: 403): Response }): Response | undefined => {
  const p = c.get('principal') as { kind: string; deviceId?: string } | undefined
  if (p?.kind === 'owner') return undefined
  const row = p?.kind === 'device' && p.deviceId ? ctx.store<{ id: string; platform: string; revokedAt?: number }>('devices').get(p.deviceId) : undefined
  return row?.platform === 'ios' && !row.revokedAt ? undefined : c.json({ error: 'Only the home device or a paired phone can do that' }, 403)
}

/** The P05b read routes (diff, commits, turns, file list, file text): the home device always; a paired iPhone only while the owner has turned on "Let a paired phone review code". Off by default (files open to another device). */
export const ownerOrReviewPhone = (ctx: Ctx, c: { get(k: string): unknown; json(b: unknown, s: 403): Response }): Response | undefined => {
  if ((c.get('principal') as { kind: string } | undefined)?.kind === 'owner') return undefined
  if (ctx.settings.pluginSetting('claude-code', 'phoneReview') !== true) return c.json({ error: 'Turn on "Let a paired phone review code" in Claude Code settings to read diffs and files here' }, 403)
  return ownerOrPhone(ctx, c)
}
