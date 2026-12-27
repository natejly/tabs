import type { Ctx } from '../../ctx.js'

/** The home device, or a paired iPhone: the phone is the owner away from the Mac. Other device tokens (the side panel) stay out. Returns the refusal, or undefined. */
export const ownerOrPhone = (ctx: Ctx, c: { get(k: string): unknown; json(b: unknown, s: 403): Response }): Response | undefined => {
  const p = c.get('principal') as { kind: string; deviceId?: string; platform?: string } | undefined
  if (p?.kind === 'owner') return undefined
  const row = p?.kind === 'device' && p.deviceId ? ctx.store<{ id: string; platform: string; revokedAt?: number }>('devices').get(p.deviceId) : undefined
  // The principal's platform is the stored row's, or `ios` for a phone relayed over a link (its row is the link's): the stored row is never the client's claim (pairing refuses `ios` for a code not minted as a phone code).
  return row && !row.revokedAt && (row.platform === 'ios' || p?.platform === 'ios') ? undefined : c.json({ error: 'Only the home device or a paired phone can do that' }, 403)
}

/** Only the owner's own app changes a session's permissions: a phone is refused even when an owner code gave it full control (its token acts as the owner, `via` its device row). */
export const denyPhone = (ctx: Ctx, c: { get(k: string): unknown; json(b: unknown, s: 403): Response }): Response | undefined => {
  const p = c.get('principal') as { kind: string; via?: string; platform?: string } | undefined
  const ios = p?.platform === 'ios' || (!!p?.via && ctx.store<{ id: string; platform: string }>('devices').get(p.via)?.platform === 'ios')
  return ios ? c.json({ error: 'Only the home device can do that' }, 403) : undefined
}
/** The same refusal for a path about to be relayed to a linked server, which sees the link's token and not the phone. Decoded first, as the router there does. */
export const denyPhoneMode = (ctx: Ctx, c: { get(k: string): unknown; json(b: unknown, s: 403): Response }, path: string): Response | undefined => {
  let p = path
  try { p = decodeURIComponent(path) } catch { /* not valid escapes: matched as sent */ }
  return /\/mode\/*$/.test(p) ? denyPhone(ctx, c) : undefined
}

/** What a paired phone may ask of a session another server owns: exactly the routes it may use on this server's own sessions (P05a). Anything else stays owner only. */
export const PHONE_APPROVAL_PATH = /^\/api\/approvals\/[^/]+\/resolve$/
export const PHONE_SESSION_PATH = /^\/api\/claude-code\/sessions\/[^/]+\/(events|events\/stream|approval|send|steer|model|interrupt|send-held|queued\/\d+|attachments\/[\w-]+|media\/[\w.-]+|tool-images\/[\w.-]+)$/

/** The P05b read routes (diff, commits, turns, file list, file text): the home device always; a paired iPhone only while the owner has turned on "Let a paired phone review code". Off by default (files open to another device). */
export const ownerOrReviewPhone = (ctx: Ctx, c: { get(k: string): unknown; json(b: unknown, s: 403): Response }): Response | undefined => {
  if ((c.get('principal') as { kind: string } | undefined)?.kind === 'owner') return undefined
  if (ctx.settings.pluginSetting('claude-code', 'phoneReview') !== true) return c.json({ error: 'Turn on "Let a paired phone review code" in Claude Code settings to read diffs and files here' }, 403)
  return ownerOrPhone(ctx, c)
}

/** Who is asking: `owner`, `device`, ... (for the audit line of a route a phone may also use). */
export const principalKind = (c: { get(k: string): unknown }): string | undefined => (c.get('principal') as { kind: string } | undefined)?.kind
