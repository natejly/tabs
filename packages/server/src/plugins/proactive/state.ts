import type { Ctx } from '../../ctx.js'
import type { Candidate } from './rules.js'

export type Status = 'open' | 'handled' | 'dismissed' | 'muted'
export type Act = 'done' | 'dismiss' | 'mute'
export interface Nudge extends Omit<Candidate, 'key' | 'kind' | 'source'> {
  /** `nudge:<key>` (also the Inbox row id). */
  id: string
  agentId: string
  kind: Candidate['kind']
  source: Candidate['source']
  fp: string
  status: Status
  /** Its deadline was within a day when it last surfaced or was set aside. */
  near: boolean
  firstSeenAt: number
  surfacedAt: number
  updatedAt: number
  /** When it went out in a check-in message, and its place in that message. Unset: never messaged (a card from before check-ins were messages, kept while check-ins are off). */
  posted?: number
  pos?: number
}

export const nudges = (ctx: Ctx) => ctx.store<Nudge>('nudges')

const DAY = 86_400_000
const FAR = Number.MAX_SAFE_INTEGER
export const CAP = 5
export const near = (deadline: number | undefined, now: number): boolean => deadline != null && deadline - now <= DAY
/** What counts as "changed": a newer message or a moved deadline. */
export const fingerprint = (c: Pick<Candidate, 'at' | 'deadline'>): string => `${c.at}|${c.deadline ?? ''}`

/** surface: new row or bump to the top. quiet: already in the Inbox, leave it. skip: not again. */
export function shouldSurface(prev: Nudge | undefined, c: Candidate, now: number): 'surface' | 'quiet' | 'skip' {
  if (!prev) return 'surface'
  if (prev.status === 'muted') return 'skip'
  const changed = prev.fp !== fingerprint(c)
  if (prev.status === 'handled') return changed ? 'surface' : 'skip'
  const closer = near(c.deadline, now) && !prev.near
  if (prev.status === 'dismissed') return changed || closer ? 'surface' : 'skip'
  return changed || closer ? 'surface' : 'quiet'
}

export function transition(rec: Nudge, act: Act, now: number): Nudge {
  const status: Status = act === 'done' ? 'handled' : act === 'dismiss' ? 'dismissed' : 'muted'
  return { ...rec, status, near: near(rec.deadline, now), updatedAt: now }
}

/** Past its deadline by more than a day: the sweep closes it. */
export const expired = (rec: Nudge, now: number): boolean => rec.deadline != null && now - rec.deadline > DAY

/** Nearest deadline first, then someone waiting, then oldest. At most `cap`. */
export function prioritize<T extends Pick<Candidate, 'at' | 'deadline' | 'waitingOn'>>(xs: T[], cap = CAP): T[] {
  return [...xs]
    .sort((a, b) => (a.deadline ?? FAR) - (b.deadline ?? FAR) || Number(!!b.waitingOn) - Number(!!a.waitingOn) || a.at - b.at)
    .slice(0, cap)
}
