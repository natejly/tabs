import type { PlanWindow } from '@boathouse/protocol'
import { dateClock } from './timeFormat'

/** Status tone for a used share: normal, warning from 75%, danger from 90%. */
export const barTone = (percent: number): 'ok' | 'warn' | 'bad' => (percent >= 90 ? 'bad' : percent >= 75 ? 'warn' : 'ok')

export const clamp = (p: number): number => Math.min(100, Math.max(0, p))
/** The number a plan bar writes: the used share, or (Settings > Appearance > Usage bars show) what is left. */
export const shownPercent = (used: number, remaining: boolean): number => Math.round(remaining ? 100 - clamp(used) : clamp(used))
const fmtReset = (ms: number, now: number): string => {
  const d = new Date(ms)
  const same = d.toDateString() === new Date(now).toDateString()
  return dateClock(d, same ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}
/** "5-hour: 37% used, resets 3:00 PM" (the hover text, and what a screen reader hears). */
export const windowTitle = (w: PlanWindow, now = Date.now(), remaining = false): string => `${w.label ?? w.kind}: ${shownPercent(w.percent ?? 0, remaining)}% ${remaining ? 'left' : 'used'}${w.resetsAt ? `, resets ${fmtReset(w.resetsAt, now)}` : ''}`

/** "Resets 3:40 PM" today, "Resets Sun 5:00 AM" on another day. */
export const resetText = (ms: number, now = Date.now()): string => `Resets ${fmtReset(ms, now)}`

/** Length of a quota window from its kind ("five_hour", "seven_day", "weekly", "monthly"), else undefined. */
const WINDOW_MS: [RegExp, number][] = [[/five.?hour|5.?hour|session/i, 5 * 3_600_000], [/seven.?day|week/i, 7 * 86_400_000], [/month/i, 30 * 86_400_000], [/day|24.?h/i, 86_400_000]]
/** Pace against even spending: how far over or under an even burn the window is ("12 points ahead of pace"). Empty when the window length or reset time is unknown. */
export function paceText(w: PlanWindow, now = Date.now()): string {
  const len = WINDOW_MS.find(([re]) => re.test(w.kind))?.[1]
  if (!len || !w.resetsAt || typeof w.percent !== 'number') return ''
  const even = clamp((1 - (w.resetsAt - now) / len) * 100)
  const d = Math.round(w.percent - even)
  return Math.abs(d) < 5 ? 'On pace' : d > 0 ? `${d} points ahead of an even pace` : `${-d} points under an even pace`
}
