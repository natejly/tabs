import type { Ctx } from '../../ctx.js'
import { setNotice } from './notice.js'
import { hhmm } from './retry.js'
import { save } from './save.js'
import { env as clock, sessions, type Rec } from './store.js'

/** A usage-limit wait lives on the record, so a restart neither resumes a limited session early nor forgets that the owner snoozed it. While its process is up the runner's own timer ends the wait; after a restart `dueLimits` does. */
export const limitWhen = (at: number, now = clock.now()): string => `${new Date(at).toDateString() === new Date(now).toDateString() ? '' : `${new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} `}${hhmm(at)}` // a weekly limit resets days away: say which day

export const limitStep = (at: number, snooze: boolean): string => `${snooze ? 'Snoozed until' : 'Resumes at'} ${limitWhen(at)}`

/** Boot: the wait goes on without a process. */
export function keepLimit(ctx: Ctx, s: Rec): void {
  const w = s.limitWait!
  s.state = 'waiting'
  s.step = w.lifted ? 'Limit lifted' : limitStep(w.at, !!w.snooze)
  setNotice(ctx, s, { kind: 'info', text: w.lifted ? LIFTED : `Usage limit reached. ${s.step}` })
}
export const LIFTED = 'Usage limit lifted. Resume when you are ready'

/** Closed sessions whose wait is over now. A snoozed one is only marked: the owner resumes it. */
export function dueLimits(ctx: Ctx, live: (id: string) => boolean): Rec[] {
  const now = clock.now()
  return sessions(ctx).list().filter((s) => {
    const w = s.limitWait
    if (!w || live(s.id)) return false
    if (s.state !== 'waiting' || s.archivedAt || s.discardedAt || s.continuedOn) { delete s.limitWait; save(ctx, s); return false }
    if (w.lifted || w.at > now) return false
    if (!w.snooze) return true
    w.lifted = true
    s.step = 'Limit lifted'
    setNotice(ctx, s, { kind: 'info', text: LIFTED })
    save(ctx, s, true)
    return false
  })
}
