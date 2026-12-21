import { dayOf } from '../../usage.js'
import type { Ctx } from '../../ctx.js'

export const SOURCE = 'inline-complete'
/** Requests a day, whatever the dollar cap says: plan and local calls cost $0, so only this protects them. */
export const MAX_CALLS = 1500
export const DEFAULT_DAILY_USD = 1

/** Epoch ms of the next local midnight in the owner's time zone (found by bisection on `dayOf`, so a 23 or 25 hour day is right). */
export function nextMidnight(now: number, timeZone: string): number {
  const today = dayOf(now, timeZone)
  let lo = now, hi = now + 26 * 3_600_000
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (dayOf(mid, timeZone) === today) lo = mid
    else hi = mid
  }
  return hi
}

export const dailyUsdOf = (raw: unknown): number => {
  const n = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(n) ? Math.min(1000, Math.max(0, n)) : DEFAULT_DAILY_USD
}

export interface Spent { usd: number; calls: number }

/** Reads the ledger for today, memoised for one second (the hot path makes one read per keystroke at most). `forget()` after a call finishes. */
export class Spend {
  private memo?: { at: number; day: string; v: Spent }
  constructor(private ctx: Ctx, private clock: { now(): number } = { now: Date.now }) {}
  forget(): void { this.memo = undefined }
  today(): Spent {
    const day = this.ctx.usage.today(), at = this.clock.now()
    if (this.memo && this.memo.day === day && at - this.memo.at < 1000 && at >= this.memo.at) return this.memo.v
    const v = this.ctx.usage.spentBySource(SOURCE, day)
    this.memo = { at, day, v }
    return v
  }
  /** `cap` when today's dollars reached the cap (0 turns the dollar cap off) or the count failsafe was reached. */
  paused(dailyUsd: number): 'cap' | undefined {
    const s = this.today()
    return (dailyUsd > 0 && s.usd >= dailyUsd) || s.calls >= MAX_CALLS ? 'cap' : undefined
  }
  /** When the pause lifts: the next local midnight, by the Usage clock. */
  until(): number { return nextMidnight(this.ctx.usage.now(), this.ctx.settings.timezone()) }
}
