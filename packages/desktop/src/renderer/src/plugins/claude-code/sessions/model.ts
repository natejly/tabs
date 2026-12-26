import { isSnoozed, type CodeSession } from '@boathouse/protocol'
import { statusOf, type StatusSrc } from '../status'

/** The sessions list's words: the same reading as the tab header (status.ts). A stopped or finished session folds into Done; a failure is never hidden. */
export type ListState = 'running' | 'idle' | 'needs-you' | 'waiting' | 'ready' | 'done' | 'failed'
export const LIST_STATE: Record<ListState, string> = { running: 'Running', idle: 'Idle', 'needs-you': 'Needs you', waiting: 'Waiting', ready: 'Ready', done: 'Done', failed: 'Failed' }
export const stateOf = (s: StatusSrc): ListState => { const k = statusOf(s).kind; return k === 'stopped' ? 'done' : k }
/** The row's word: "Waiting until 17:25" for a usage-limit wait, else the plain list word. */
export const stateLabel = (s: StatusSrc): string => { const k = stateOf(s); return k === 'waiting' ? statusOf(s).label : LIST_STATE[k] }
const RANK: Record<ListState, number> = { 'needs-you': 0, running: 1, waiting: 2, idle: 2, ready: 2, failed: 3, done: 4 }

/** A watched pull request with checks still running: the session counts as working, though no turn runs. */
export const watching = (s: Pick<CodeSession, 'linkedPrs'>): boolean => !!s.linkedPrs?.some((p) => p.watch && p.checks === 'pending' && p.state !== 'merged' && p.state !== 'closed')
const rank = (s: CodeSession): number => (watching(s) ? Math.min(RANK[stateOf(s)], 1) : RANK[stateOf(s)])

/** Where a pinned session sits: the owner's drag order when it has one, else newest pin first (a negative time sorts ahead of every small order number). */
export const pinKey = (s: Pick<CodeSession, 'pinnedAt' | 'pinOrder'>): number => (s.pinnedAt ? (s.pinOrder ?? -s.pinnedAt) : 0)

export interface Recent { rows: CodeSession[]; settled: CodeSession[]; snoozed: CodeSession[] }
/** `manual`: the owner's own order (drag a row); no date headings. */
export type SortBy = 'updated' | 'created' | 'manual'
export const at = (s: CodeSession, by: SortBy = 'updated'): number => (by === 'created' ? s.createdAt : s.endedAt ?? s.startedAt ?? s.createdAt)
/** Where an unpinned session sits in custom order: its dragged place, else newest first ahead of every dragged one (a negative time sorts before any order number). */
export const manualKey = (s: Pick<CodeSession, 'manualOrder' | 'createdAt'>): number => s.manualOrder ?? -s.createdAt
/** `ids` with `moved` taken out and put just before `before` (or last when `before` is not there). */
export const moveBefore = (ids: readonly string[], moved: string, before: string): string[] => {
  const rest = ids.filter((id) => id !== moved)
  const i = rest.indexOf(before)
  rest.splice(i < 0 ? rest.length : i, 0, moved)
  return rest
}

/**
 * One list across every project, newest first: pinned, then what needs you or runs, then by last activity. Settled sessions leave it and wait in `settled`.
 * `q` filters by title, branch, engine and project name (the server's full-text search is a separate box).
 */
export function recent(list: readonly CodeSession[], repoLabel: (id: string) => string, q = '', by: SortBy = 'updated', now = Date.now()): Recent {
  const needle = q.trim().toLowerCase()
  const keep = (s: CodeSession) => !needle || [s.title, s.branch ?? '', s.engine ?? 'claude-code', repoLabel(s.repoId)].some((x) => x.toLowerCase().includes(needle))
  const shown = list.filter(keep)
  const order = (a: CodeSession, b: CodeSession) =>
    Number(!!b.pinnedAt) - Number(!!a.pinnedAt) || pinKey(a) - pinKey(b) || (by === 'manual' ? manualKey(a) - manualKey(b) : Number(rank(a) > 1) - Number(rank(b) > 1) || at(b, by) - at(a, by))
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
  if (by === 'manual') return rows.length ? [{ label: null, rows: rows.flatMap((s) => [s, ...(kids.get(s.id) ?? [])]) }] : [] // custom order: the list as dragged, no date headers
  const lead = rows.filter((s) => s.pinnedAt || rank(s) <= 1)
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

/** The ids a Shift-click selects: everything between the anchor and the clicked row in the order shown (just the clicked row when there is no anchor). */
export function rangeIds(order: readonly string[], anchor: string | undefined, id: string): string[] {
  const a = anchor ? order.indexOf(anchor) : -1, b = order.indexOf(id)
  if (b < 0) return []
  if (a < 0) return [id]
  return order.slice(Math.min(a, b), Math.max(a, b) + 1)
}

/** The most urgent state among rows (Needs you, then Running, then the rest), for a folder's or group's one status dot. */
export const urgentState = (rows: readonly CodeSession[]): ListState => rows.reduce<ListState>((w, s) => (RANK[stateOf(s)] < RANK[w] ? stateOf(s) : w), 'done')

export type ProjectGrouping = 'repository' | 'path' | 'separate'
export interface RepoInfo { id: string; path: string; label: string; machineId?: string; grouping?: ProjectGrouping }
/**
 * The folder a session belongs to in "Group by project". "Group by repository" merges checkouts that share an origin remote (on one computer or several), falling back to the project name for a folder with no remote or one on another computer;
 * "Group by repository path" merges the same folder path; "Keep separate" never merges. A project's own `grouping` overrides the mode.
 */
export function projectKey(s: CodeSession, repos: ReadonlyMap<string, RepoInfo>, identity: Readonly<Record<string, string | null>>, mode: ProjectGrouping): { key: string; label: string } {
  const r = repos.get(s.repoId)
  const label = r?.label ?? (s.peer ? s.cwd.split('/').filter(Boolean).pop() ?? s.repoId : s.repoId)
  const how = r?.grouping ?? mode
  if (how === 'separate') return { key: `${s.machineId ?? ''}\u0000${s.repoId}`, label }
  if (how === 'path') return { key: `path\u0000${r?.path ?? s.cwd}`, label }
  return { key: `repo\u0000${identity[s.repoId] ?? label.toLowerCase()}`, label }
}

export interface Folder { key: string; label: string; repoId: string; rows: CodeSession[] }
export type ProjectOrder = 'updated' | 'created' | 'manual'
/** Rows into project folders, in the chosen order (default: the folder with the most recent activity first; `created` = newest first session created; `manual` = the owner's list, folders it does not name after it by activity); each folder's rows keep the order given. */
export function byProject(rows: readonly CodeSession[], repos: ReadonlyMap<string, RepoInfo>, identity: Readonly<Record<string, string | null>>, mode: ProjectGrouping, order: ProjectOrder = 'updated', manual: readonly string[] = []): Folder[] {
  const out = new Map<string, Folder>()
  for (const s of rows) {
    const { key, label } = projectKey(s, repos, identity, mode)
    const f = out.get(key) ?? out.set(key, { key, label, repoId: s.repoId, rows: [] }).get(key)!
    f.rows.push(s)
  }
  const newest = (f: Folder, by: SortBy): number => Math.max(...f.rows.map((r) => at(r, by)))
  const pos = (f: Folder): number => { const i = manual.indexOf(f.key); return i < 0 ? Infinity : i }
  return [...out.values()].sort((a, b) => (order === 'manual' && pos(a) !== pos(b) ? (pos(a) < pos(b) ? -1 : 1) : newest(b, order === 'created' ? 'created' : 'updated') - newest(a, order === 'created' ? 'created' : 'updated')))
}
/** Move a folder one place in the manual list (`shown` = the folders as drawn now); returns the new list of keys. */
export function moveFolder(shown: readonly string[], key: string, by: -1 | 1): string[] {
  const i = shown.indexOf(key), j = i + by
  if (i < 0 || j < 0 || j >= shown.length) return [...shown]
  const next = [...shown]; next.splice(i, 1); next.splice(j, 0, key)
  return next
}

/** The rows a drag from `from` to `to` sweeps over (either direction, both ends included) that the action applies to: settling skips running sessions and ones already settled, bringing back takes only settled ones. */
export function sweepRange(order: readonly CodeSession[], from: string, to: string, on: boolean): string[] {
  const a = order.findIndex((s) => s.id === from), b = order.findIndex((s) => s.id === to)
  if (a < 0 || b < 0) return []
  return order.slice(Math.min(a, b), Math.max(a, b) + 1).filter((s) => (on ? !s.settledAt && !s.live : !!s.settledAt)).map((s) => s.id)
}

/** The project and computer choices the Sessions list offers: "All" first, then each one that has a session. The computer list is only worth showing with more than one. */
export function scopeOptions(list: readonly CodeSession[], repoLabel: (id: string) => string): { projects: { value: string; label: string }[]; machines: { value: string; label: string }[] } {
  const projects = new Map<string, string>(), machines = new Map<string, string>()
  for (const s of list) { if (!projects.has(s.repoId)) projects.set(s.repoId, repoLabel(s.repoId)); const m = s.peer?.id ?? s.machineId ?? ''; if (m && !machines.has(m)) machines.set(m, s.peer?.label ?? s.machineLabel ?? m) }
  const opts = (all: string, m: Map<string, string>) => [{ value: '', label: all }, ...[...m].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))]
  return { projects: opts('All projects', projects), machines: opts('All computers', machines) }
}
/** The sessions in the chosen projects and on the chosen computers (none chosen = any). A lone id is accepted too. */
export const inScope = (list: readonly CodeSession[], project: string | readonly string[], machine: string | readonly string[]): CodeSession[] => {
  const ps = typeof project === 'string' ? (project ? [project] : []) : project, ms = typeof machine === 'string' ? (machine ? [machine] : []) : machine
  return ps.length || ms.length ? list.filter((s) => (!ps.length || ps.includes(s.repoId)) && (!ms.length || ms.includes(s.peer?.id ?? s.machineId ?? ''))) : [...list]
}
