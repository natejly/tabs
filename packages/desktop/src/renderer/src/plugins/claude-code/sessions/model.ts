import { isSnoozed, type CodeSession } from '@boathouse/protocol'
import { statusOf, type StatusSrc } from '../status'

/** The sessions list's words: the same reading as the tab header (status.ts). A stopped or finished session folds into Done; a failure is never hidden. */
export type ListState = 'running' | 'idle' | 'needs-you' | 'waiting' | 'ready' | 'done' | 'failed'
export const LIST_STATE: Record<ListState, string> = { running: 'Running', idle: 'Idle', 'needs-you': 'Needs you', waiting: 'Waiting', ready: 'Ready', done: 'Done', failed: 'Failed' }
export const stateOf = (s: StatusSrc): ListState => { const k = statusOf(s).kind; return k === 'stopped' ? 'done' : k }
/** The row's word: "Waiting until 17:25" for a usage-limit wait, else the plain list word. */
export const stateLabel = (s: StatusSrc): string => { const k = stateOf(s); return k === 'waiting' ? statusOf(s).label : LIST_STATE[k] }
const RANK: Record<ListState, number> = { 'needs-you': 0, running: 1, waiting: 2, idle: 2, ready: 2, failed: 3, done: 4 }

export interface Recent { rows: CodeSession[]; settled: CodeSession[]; snoozed: CodeSession[] }
export type SortBy = 'updated' | 'created'
export const at = (s: CodeSession, by: SortBy = 'updated'): number => (by === 'created' ? s.createdAt : s.endedAt ?? s.startedAt ?? s.createdAt)

/**
 * One list across every project, newest first: pinned, then what needs you or runs, then by last activity. Settled sessions leave it and wait in `settled`.
 * `q` filters by title, branch, engine and project name (the server's full-text search is a separate box).
 */
export function recent(list: readonly CodeSession[], repoLabel: (id: string) => string, q = '', by: SortBy = 'updated', now = Date.now()): Recent {
  const needle = q.trim().toLowerCase()
  const keep = (s: CodeSession) => !needle || [s.title, s.branch ?? '', s.engine ?? 'claude-code', repoLabel(s.repoId)].some((x) => x.toLowerCase().includes(needle))
  const shown = list.filter(keep)
  const order = (a: CodeSession, b: CodeSession) =>
    Number(!!b.pinnedAt) - Number(!!a.pinnedAt) || (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || Number(RANK[stateOf(a)] > 1) - Number(RANK[stateOf(b)] > 1) || at(b, by) - at(a, by)
  const asleep = (s: CodeSession) => !s.settledAt && isSnoozed(s, now) // hidden until it wakes; it keeps working
  return { rows: shown.filter((s) => !s.settledAt && !asleep(s)).sort(order), settled: shown.filter((s) => s.settledAt).sort((a, b) => (by === 'created' ? b.createdAt - a.createdAt : b.settledAt! - a.settledAt!)), snoozed: shown.filter(asleep).sort((a, b) => a.snoozedUntil! - b.snoozedUntil!) }
}

/** Render a search snippet (the server marks matches with \u0001 ... \u0002) as plain parts; the UI draws the marked parts bold. Never markup. */
export const snippetParts = (snip: string): { text: string; hit: boolean }[] =>
  snip.split('\u0001').flatMap((p, i) => { if (i === 0) return p ? [{ text: p, hit: false }] : []; const [h, ...rest] = p.split('\u0002'); return [{ text: h!, hit: true }, ...(rest.join('\u0002') ? [{ text: rest.join('\u0002'), hit: false }] : [])] })

export type DateBucket = 'Today' | 'Yesterday' | 'This week' | 'Earlier'
/** Calendar-day buckets by last activity, in the owner's local time: today, yesterday, the 5 days before that ("This week"), then everything older. A future time counts as today. */
export function dateBucket(ts: number, now: number): DateBucket {
  const d = new Date(now); d.setHours(0, 0, 0, 0)
  const day = 86_400_000
  return ts >= d.getTime() ? 'Today' : ts >= d.getTime() - day ? 'Yesterday' : ts >= d.getTime() - 6 * day ? 'This week' : 'Earlier'
}

/** The rows split under date headers. Pinned and running/needs-you rows lead with no header (the group's order already puts them first); the rest follow newest first, a header at each change of bucket. */
export function byDate(all: readonly CodeSession[], now: number, by: SortBy = 'updated'): { label: DateBucket | null; rows: CodeSession[] }[] {
  const { top: rows, kids } = nestHelpers(all)
  const lead = rows.filter((s) => s.pinnedAt || RANK[stateOf(s)] <= 1)
  const rest = rows.filter((s) => !lead.includes(s)).sort((a, b) => at(b, by) - at(a, by))
  const out: { label: DateBucket | null; rows: CodeSession[] }[] = lead.length ? [{ label: null, rows: lead }] : []
  for (const s of rest) {
    const label = dateBucket(at(s, by), now)
    const last = out[out.length - 1]
    if (last && last.label === label) last.rows.push(s)
    else out.push({ label, rows: [s] })
  }
  for (const b of out) b.rows = b.rows.flatMap((s) => [s, ...(kids.get(s.id) ?? [])]) // a helper sits directly under its parent, in the parent's bucket
  return out
}

/** Helpers whose parent is in `rows` leave the top level and wait under it (newest first); a helper whose parent is elsewhere stays a plain row. */
export function nestHelpers(rows: readonly CodeSession[]): { top: CodeSession[]; kids: Map<string, CodeSession[]> } {
  const ids = new Set(rows.map((s) => s.id))
  const kids = new Map<string, CodeSession[]>()
  const top: CodeSession[] = []
  for (const s of rows) {
    if (s.delegatedBy && s.delegatedBy !== s.id && ids.has(s.delegatedBy)) (kids.get(s.delegatedBy) ?? kids.set(s.delegatedBy, []).get(s.delegatedBy)!).push(s)
    else top.push(s)
  }
  for (const k of kids.values()) k.sort((a, b) => at(b) - at(a))
  return { top, kids }
}

/** The rows a drag from `from` to `to` sweeps over (either direction, both ends included) that the action applies to: settling skips running sessions and ones already settled, bringing back takes only settled ones. */
export function sweepRange(order: readonly CodeSession[], from: string, to: string, on: boolean): string[] {
  const a = order.findIndex((s) => s.id === from), b = order.findIndex((s) => s.id === to)
  if (a < 0 || b < 0) return []
  return order.slice(Math.min(a, b), Math.max(a, b) + 1).filter((s) => (on ? !s.settledAt && !s.live : !!s.settledAt)).map((s) => s.id)
}
