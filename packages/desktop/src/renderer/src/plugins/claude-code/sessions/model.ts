import type { CodeSession } from '@boathouse/protocol'
import { statusOf, type StatusSrc } from '../status'

/** The sessions list's words: the same reading as the tab header (status.ts). A stopped or finished session folds into Done; a failure is never hidden. */
export type ListState = 'running' | 'idle' | 'needs-you' | 'waiting' | 'ready' | 'done' | 'failed'
export const LIST_STATE: Record<ListState, string> = { running: 'Running', idle: 'Idle', 'needs-you': 'Needs you', waiting: 'Waiting', ready: 'Ready', done: 'Done', failed: 'Failed' }
export const stateOf = (s: StatusSrc): ListState => { const k = statusOf(s).kind; return k === 'stopped' ? 'done' : k }
/** The row's word: "Waiting until 17:25" for a usage-limit wait, else the plain list word. */
export const stateLabel = (s: StatusSrc): string => { const k = stateOf(s); return k === 'waiting' ? statusOf(s).label : LIST_STATE[k] }
const RANK: Record<ListState, number> = { 'needs-you': 0, running: 1, waiting: 2, idle: 2, ready: 2, failed: 3, done: 4 }

export interface Group { repoId: string; label: string; rows: CodeSession[] }
export interface Grouped { groups: Group[]; settled: CodeSession[] }
const at = (s: CodeSession): number => s.endedAt ?? s.startedAt ?? s.createdAt

/**
 * Group by project. In a group: pinned first, then what needs you or runs, then the newest. Settled sessions leave the groups and wait in `settled`.
 * `q` filters by title, branch, engine and project name (the server's full-text search is a separate box).
 */
export function group(list: readonly CodeSession[], repoLabel: (id: string) => string, q = ''): Grouped {
  const needle = q.trim().toLowerCase()
  const keep = (s: CodeSession) => !needle || [s.title, s.branch ?? '', s.engine ?? 'claude-code', repoLabel(s.repoId)].some((x) => x.toLowerCase().includes(needle))
  const shown = list.filter(keep)
  const by = new Map<string, CodeSession[]>()
  for (const s of shown) if (!s.settledAt) (by.get(s.repoId) ?? by.set(s.repoId, []).get(s.repoId)!).push(s)
  const order = (a: CodeSession, b: CodeSession) =>
    Number(!!b.pinnedAt) - Number(!!a.pinnedAt) || (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || RANK[stateOf(a)] - RANK[stateOf(b)] || at(b) - at(a)
  const groups = [...by].map(([repoId, rows]) => ({ repoId, label: repoLabel(repoId), rows: rows.sort(order) }))
    .sort((a, b) => Math.min(...a.rows.map((r) => RANK[stateOf(r)])) - Math.min(...b.rows.map((r) => RANK[stateOf(r)])) || at(b.rows[0]!) - at(a.rows[0]!) || a.label.localeCompare(b.label))
  return { groups, settled: shown.filter((s) => s.settledAt).sort((a, b) => b.settledAt! - a.settledAt!) }
}

/** Render a search snippet (the server marks matches with \u0001 ... \u0002) as plain parts; the UI draws the marked parts bold. Never markup. */
export const snippetParts = (snip: string): { text: string; hit: boolean }[] =>
  snip.split('\u0001').flatMap((p, i) => { if (i === 0) return p ? [{ text: p, hit: false }] : []; const [h, ...rest] = p.split('\u0002'); return [{ text: h!, hit: true }, ...(rest.join('\u0002') ? [{ text: rest.join('\u0002'), hit: false }] : [])] })
