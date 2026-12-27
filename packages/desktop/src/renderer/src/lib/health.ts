import { msg } from '../../../shared/i18n'

export type HealthLevel = 'silent' | 'soft' | 'loud'
export interface HealthError { ts: string; source: string; scope: string; level: HealthLevel; surface: string; msg: string; botId?: string }
export interface HealthSummary {
  now: number
  startedAt: number
  uptimeMs: number
  windowHours: 24
  recent: HealthError[]
  bySurface: Record<string, number>
  byLevel: Record<string, number>
  crashes: number
  failedWakes: number
  failedSends: number
  failedPushes: number
  stuckJobs: { kind: 'task' | 'merge'; id: string; title: string; since: number }[]
  reconnects: number
  googleInvalid?: string[]
}

const RANK: Record<HealthLevel, number> = { loud: 2, soft: 1, silent: 0 }
/** What became of an error, in words. */
export const LEVEL_LABEL: Record<HealthLevel, string> = { loud: msg('Shown to you'), soft: msg('Logged'), silent: msg('Hidden') }
/** Badge class per level (existing .badge variants). */
export const levelBadge = (l: HealthLevel): string => (l === 'loud' ? 'bad' : l === 'soft' ? 'warn' : '')

/** Errors grouped by surface, the worst level and then the busiest surface first. */
export function groupBySurface(rows: HealthError[]): { surface: string; worst: HealthLevel; rows: HealthError[] }[] {
  const m = new Map<string, HealthError[]>()
  for (const r of rows) m.set(r.surface, [...(m.get(r.surface) ?? []), r])
  return [...m].map(([surface, rs]) => ({ surface, rows: rs, worst: rs.reduce<HealthLevel>((w, r) => (RANK[r.level] > RANK[w] ? r.level : w), 'silent') }))
    .sort((a, b) => RANK[b.worst] - RANK[a.worst] || b.rows.length - a.rows.length)
}

export function formatUptime(ms: number): string {
  const m = Math.floor(ms / 60_000)
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
}
