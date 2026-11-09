import type { Candidate } from './rules.js'

export type Status = 'open' | 'handled' | 'dismissed' | 'muted'
export type Act = 'done' | 'dismiss' | 'mute'
export interface Nudge extends Omit<Candidate, 'key' | 'kind' | 'source'> {
  /** `nudge:<key>` (also the Inbox row id) or `pattern:<hash>`. */
  id: string
  agentId: string
  kind: Candidate['kind'] | 'pattern'
  source: Candidate['source'] | 'app'
  fp: string
  status: Status
  /** Its deadline was within a day when it last surfaced or was set aside. */
  near: boolean
  firstSeenAt: number
  surfacedAt: number
  updatedAt: number
}

const DAY = 86_400_000
const FAR = Number.MAX_SAFE_INTEGER
export const CAP = 5
export const near = (deadline: number | undefined, now: number): boolean => deadline != null && deadline - now <= DAY
/** What counts as "changed": a newer message or a moved deadline. */
export const fingerprint = (c: Pick<Candidate, 'at' | 'deadline' | 'seriesFp'>): string => c.seriesFp ?? `${c.at}|${c.deadline ?? ''}`

/** surface: new row or bump to the top. quiet: already in the Inbox, leave it. skip: not again. */
export function shouldSurface(prev: Nudge | undefined, c: Candidate, now: number): 'surface' | 'quiet' | 'skip' {
  if (!prev) return 'surface'
  if (prev.status === 'muted') return 'skip'
  const changed = prev.fp !== fingerprint(c)
  if (prev.status === 'handled') return changed ? 'surface' : 'skip'
  const closer = c.seriesFp == null && near(c.deadline, now) && !prev.near // a series is always near before some occurrence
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
export function prioritize<T extends Candidate>(xs: T[], cap = CAP): T[] {
  return [...xs]
    .sort((a, b) => (a.deadline ?? FAR) - (b.deadline ?? FAR) || Number(!!b.waitingOn) - Number(!!a.waitingOn) || a.at - b.at)
    .slice(0, cap)
}
