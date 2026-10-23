import type { ImsgRecipient } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'

export const MAX_RECIPIENTS = 50
export const recipients = (ctx: Ctx) => ctx.store<ImsgRecipient>('imessage_recipients')

/** `+14155550100` or a lowercase email; undefined for anything else (group ids, garbage). `(415) 555-0100` is a US number. */
export function normalizeHandle(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const s = raw.trim()
  if (s.length > 200) return undefined
  if (/^[^\s@;,<>]+@[^\s@;,<>]+\.[^\s@;,<>]{2,}$/.test(s)) return s.toLowerCase()
  if (!/^\+?[\d\s().-]+$/.test(s)) return undefined
  const d = s.replace(/\D/g, '')
  if (d.length === 10 && !s.startsWith('+')) return `+1${d}`
  if (d.length === 11 && d.startsWith('1') && !s.startsWith('+')) return `+${d}`
  return d.length >= 8 && d.length <= 15 && (s.startsWith('+') || d.length >= 11) ? `+${d}` : undefined
}

/** Owner-only edits (the routes); no tool ever calls these. */
export function addRecipient(ctx: Ctx, handle: string, label?: string): ImsgRecipient {
  const h = normalizeHandle(handle)
  if (!h) throw new Error('Enter a phone number or an email address')
  const all = recipients(ctx).list()
  if (all.some((r) => r.handle === h)) throw new Error('That person is already on the list')
  if (all.length >= MAX_RECIPIENTS) throw new Error(`The list holds at most ${MAX_RECIPIENTS} people`)
  return recipients(ctx).put({ id: uid(), handle: h, label: (label ?? '').trim().slice(0, 100) || h, withoutAsking: false, addedAt: Date.now() })
}
