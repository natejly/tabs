import { t } from '../../../../../shared/i18n'

export interface ImportProject { path: string; label: string; repository?: string; conversations: number; lastUsedAt: number; preselected: boolean }
export interface ImportResult {
  added: string[]
  refused: string[]
  reasons?: Record<string, string>
  conversations?: { imported: number; waiting: number; already: number; older: number; running: number; empty: number; unreadable: number; unavailable: number; more: string[]; failed: string[] }
}

export interface Group { key: string; name?: string; rows: ImportProject[] }
/** Copies of one repository sit together, the most recently used first. */
export function groupProjects(rows: readonly ImportProject[]): Group[] {
  const groups = new Map<string, Group>()
  for (const r of [...rows].sort((a, b) => b.lastUsedAt - a.lastUsedAt)) {
    const key = r.repository?.toLowerCase() ?? r.path
    const g = groups.get(key)
    if (g) g.rows.push(r); else groups.set(key, { key, ...(r.repository ? { name: r.repository } : {}), rows: [r] })
  }
  return [...groups.values()]
}

export const matching = (rows: readonly ImportProject[], query: string): ImportProject[] => {
  const q = query.trim().toLowerCase()
  return q ? rows.filter((r) => `${r.label} ${r.path} ${r.repository ?? ''}`.toLowerCase().includes(q)) : [...rows]
}

export function lastUsed(at: number, now = Date.now()): string {
  const days = Math.floor((now - at) / 86_400_000)
  return days < 1 ? t('today') : days < 2 ? t('yesterday') : t('{n} days ago', { n: days })
}

export const conversationsText = (n: number): string => (n === 1 ? t('1 conversation') : t('{n} conversations', { n }))
export const readyText = (n: number): string => (n === 1 ? t('1 project ready to add') : t('{n} projects ready to add', { n }))

const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

/** What happened, one plain line each: what was added, what was left out and why. */
export function resultLines(r: ImportResult): string[] {
  const out: string[] = []
  if (r.added.length) out.push(t('Added: {names}', { names: r.added.map(base).join(', ') }))
  for (const p of r.refused) out.push(t('Not added: {path}. {why}', { path: p, why: r.reasons?.[p] ?? '' }).trim())
  const c = r.conversations
  if (!c) return out
  out.push(t('Conversations brought in: {n}', { n: c.imported }))
  const skipped = [
    [c.already, t('already here')], [c.older, t('not used in 30 days')], [c.running, t('in use right now')],
    [c.empty, t('empty')], [c.unreadable, t('could not be read')], [c.unavailable, t('their agent is not set up')],
  ].filter(([n]) => n).map(([n, why]) => `${n} ${why}`)
  if (skipped.length) out.push(t('Skipped: {list}', { list: skipped.join(', ') }))
  if (c.failed.length) out.push(t('Could not read the history of: {names}', { names: c.failed.map(base).join(', ') }))
  if (c.waiting) out.push(t('Still waiting: {n}', { n: c.waiting }))
  return out
}
