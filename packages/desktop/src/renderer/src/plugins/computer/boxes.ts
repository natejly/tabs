import type { BoxState } from '@boathouse/protocol'
import { localeTag } from '../../../../shared/i18n'

export const MEMORY_CHOICES = [1, 2, 4, 8] as const
export const BOX_BADGE: Record<BoxState, { text: string; badge: string }> = {
  running: { text: 'Running', badge: 'ok' },
  stopped: { text: 'Stopped', badge: '' },
  absent: { text: 'Not created yet', badge: '' },
  unavailable: { text: 'Unavailable', badge: 'warn' },
}

/** `312 MB`, `1.5 GB`; an em dash when unknown. */
export function fmtBytes(n?: number): string {
  if (n === undefined || !Number.isFinite(n) || n < 0) return '—'
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`
  return `${Math.round(n / 1e3)} KB`
}
export const fmtPct = (n?: number): string => (n === undefined || !Number.isFinite(n) ? '—' : `${n.toFixed(n < 10 ? 1 : 0)}%`)
export const fmtMem = (used?: number, limit?: number): string => (used === undefined ? '—' : limit ? `${fmtBytes(used)} / ${fmtBytes(limit)}` : fmtBytes(used))

export type Danger = 'update' | 'reset' | 'orphans'
/** Two-click confirm: the first click arms `kind`, a second click on the armed kind acts (and disarms). Any other click re-arms. */
export function clickConfirm(armed: Danger | null, kind: Danger): { armed: Danger | null; act: boolean } {
  return armed === kind ? { armed: null, act: true } : { armed: kind, act: false }
}

export const UPDATE_COPY = 'Moves to a fresh computer. Files and logins are kept; installed software is reinstalled.'
/** The explanation shown once Reset is armed; without a snapshot it says Reset erases everything and `wipe` is true. */
export function resetCopy(snapshotAt?: number): { text: string; wipe: boolean } {
  if (!snapshotAt) return { text: "No snapshot yet: Reset erases this computer's files and logins.", wipe: true }
  return { text: `Restores the last snapshot (${new Date(snapshotAt).toLocaleString(localeTag(), { dateStyle: 'medium', timeStyle: 'short' })}). Anything since then is lost.`, wipe: false }
}
