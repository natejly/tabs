import type { PlanWindow } from '@boathouse/protocol'

/** Status tone for a used share: normal, warning from 75%, danger from 90%. */
export const barTone = (percent: number): 'ok' | 'warn' | 'bad' => (percent >= 90 ? 'bad' : percent >= 75 ? 'warn' : 'ok')

export const clamp = (p: number): number => Math.min(100, Math.max(0, p))
const fmtReset = (ms: number, now: number): string => {
  const d = new Date(ms)
  const same = d.toDateString() === new Date(now).toDateString()
  return d.toLocaleString([], same ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}
/** "5-hour: 37% used, resets 3:00 PM" (the hover text, and what a screen reader hears). */
export const windowTitle = (w: PlanWindow, now = Date.now()): string => `${w.label ?? w.kind}: ${Math.round(clamp(w.percent ?? 0))}% used${w.resetsAt ? `, resets ${fmtReset(w.resetsAt, now)}` : ''}`

/** "Resets 3:40 PM" today, "Resets Sun 5:00 AM" on another day. */
export const resetText = (ms: number, now = Date.now()): string => `Resets ${fmtReset(ms, now)}`
