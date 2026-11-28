// Menu bar glyph state. Pure: no electron imports. Same thresholds as the notch (notchCrew): a done glyph shows for DONE_MS after a run over MIN_RUN_MS.
import { DONE_MS, MIN_RUN_MS } from './notchCrew'

export type TrayState = 'idle' | 'working' | 'needs' | 'done'

/** Needs-you wins over working, working over done. A halted app shows idle (no dot, no motion). */
export function trayState(i: { halted: boolean; approvals: number; working: number; doneUntil: number; now: number }): TrayState {
  if (i.halted) return 'idle'
  if (i.approvals > 0) return 'needs'
  if (i.working > 0) return 'working'
  return i.now < i.doneUntil ? 'done' : 'idle'
}

/** Longest current run start (ms) or null: feeds `doneAfter`. */
export const oldestStart = (runs: Iterable<{ startedAt: number }>): number | null => {
  let m: number | null = null
  for (const r of runs) if (m === null || r.startedAt < m) m = r.startedAt
  return m
}

/** When the last run ended: the new doneUntil (or the old one if the run was short). `prevStart` = oldest start seen while running. */
export const doneAfter = (prevStart: number | null, now: number, doneUntil: number): number =>
  prevStart !== null && now - prevStart >= MIN_RUN_MS ? now + DONE_MS : doneUntil

/** Base file name (macOS adds @2x itself); the "Template" suffix makes the system tint it. */
export const trayImageName = (s: TrayState): string => `tray${s[0].toUpperCase()}${s.slice(1)}Template.png`
