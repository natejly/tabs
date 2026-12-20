import { WORKFLOW_TERMINAL, type WorkflowJournalEntry, type WorkflowRun, type WorkflowRunRow, type WorkflowRunStatus } from '@boathouse/protocol'

// Pure logic of the Workflows page (P84): what needs the owner, the filters, the keyboard map. Tested without a DOM.

export type NeedKind = 'question' | 'failed' | 'paused'
export const NEED_KINDS: { id: NeedKind | 'all'; label: string }[] = [{ id: 'all', label: 'All kinds' }, { id: 'question', label: 'Questions' }, { id: 'failed', label: 'Failed runs' }, { id: 'paused', label: 'Paused runs' }]
export const STATUS: Record<WorkflowRunStatus, { label: string; tone?: 'ok' | 'warn' | 'bad' | 'info' }> = {
  running: { label: 'Running', tone: 'info' }, waiting: { label: 'Waiting', tone: 'warn' }, sleeping: { label: 'Sleeping' }, paused: { label: 'Paused', tone: 'warn' },
  done: { label: 'Done', tone: 'ok' }, failed: { label: 'Failed', tone: 'bad' }, cancelled: { label: 'Cancelled' }, stopped: { label: 'Stopped' }, skipped: { label: 'Skipped' },
}

/** Why a run needs the owner, or null: an open question, a failure that waits for Resume, or a pause. */
export function needKind(r: WorkflowRun): NeedKind | null {
  if (r.status === 'waiting' && r.waiting?.kind === 'ask') return 'question'
  if (r.status === 'failed') return 'failed'
  if (r.status === 'paused') return 'paused'
  return null
}
export interface Filters { workflow: string; kind: NeedKind | 'all'; order: 'newest' | 'oldest'; skipped: boolean; text: string }
export const NO_FILTERS: Filters = { workflow: '', kind: 'all', order: 'newest', skipped: false, text: '' }

const hay = (r: WorkflowRunRow): string => [r.title, r.workflow, r.subject, r.waiting?.text, r.error, r.server?.label, ...r.tags].filter(Boolean).join(' ').toLowerCase()
/** Runs for the shown list: filters, search text and order. Skipped runs are hidden unless asked for. */
export function visibleRuns<T extends WorkflowRunRow>(runs: T[], f: Filters, tab: 'needs' | 'all'): T[] {
  const q = f.text.trim().toLowerCase()
  const out = runs.filter((r) => (!f.workflow || r.workflow === f.workflow)
    && (f.skipped || r.status !== 'skipped')
    && (tab === 'all' || (needKind(r) !== null && (f.kind === 'all' || needKind(r) === f.kind)))
    && (!q || hay(r).includes(q)))
  return out.sort((a, b) => (f.order === 'newest' ? b.startedAt - a.startedAt : a.startedAt - b.startedAt))
}

/** Steps finished over steps seen so far, from the journal (a run does not know its total up front). */
export function progress(journal: WorkflowJournalEntry[]): { done: number; total: number } {
  return { done: journal.filter((j) => j.state !== 'started').length, total: journal.length }
}
export const isEnded = (r: WorkflowRun): boolean => WORKFLOW_TERMINAL.includes(r.status)
/** The run's subject when it is a web link (`w.subject(url)`): what L opens. */
export const linkOf = (r: WorkflowRun): string | null => (r.subject && /^https?:\/\/\S+$/i.test(r.subject.trim()) ? r.subject.trim() : null)

/** The row to select after the list changed: the same run if it is still shown, else the neighbour that took its place (moves on after an answer). */
export function selectAfter(prev: string[], next: string[], current: string | null): string | null {
  if (current && next.includes(current)) return current
  if (!next.length) return null
  const at = current ? prev.indexOf(current) : -1
  return next[Math.min(Math.max(at, 0), next.length - 1)] ?? null
}

export type Key = { act: 'move'; by: 1 | -1 } | { act: 'pick'; n: number } | { act: 'answer' } | { act: 'reason' } | { act: 'link' } | { act: 'open' } | { act: 'filter' }
/** J/K move, 1-9 pick an option, Enter answers the picked one, R answers with a reason (on a failed or paused run it resumes), L opens the link, O opens the run, / filters. Null for any other key or a modified one. */
export function keyOf(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): Key | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null
  const k = e.key.toLowerCase()
  if (k === 'j' || e.key === 'ArrowDown') return { act: 'move', by: 1 }
  if (k === 'k' || e.key === 'ArrowUp') return { act: 'move', by: -1 }
  if (/^[1-9]$/.test(e.key)) return { act: 'pick', n: Number(e.key) }
  if (e.key === 'Enter') return { act: 'answer' }
  if (k === 'r') return { act: 'reason' }
  if (k === 'l') return { act: 'link' }
  if (k === 'o') return { act: 'open' }
  if (e.key === '/') return { act: 'filter' }
  return null
}

const ago = (ms: number): string => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago` }
export const when = ago

/** The `?server=` part of a route for a run on a linked computer; nothing for this server. */
export const serverQuery = (server: string | undefined): string => (server && server !== 'this' && server !== 'all' ? `?server=${encodeURIComponent(server)}` : '')
/** A run tab's ref: the run id, with its linked server in front when it is not on this one. */
export const runRef = (r: { id: string; server?: { id: string } }): string => (r.server && r.server.id !== 'this' ? `${r.server.id}/${r.id}` : r.id)
export const parseRunRef = (ref: string): { server?: string; id: string } => { const i = ref.indexOf('/'); return i > 0 ? { server: ref.slice(0, i), id: ref.slice(i + 1) } : { id: ref } }
/** What `R` does for the selected run: type a reason for an open question, resume a failed or paused run, else nothing. */
export const reasonTarget = (r: WorkflowRun | null | undefined): 'reason' | 'resume' | null => (!r ? null : needKind(r) === 'question' ? 'reason' : r.status === 'failed' || r.status === 'paused' || r.status === 'stopped' ? 'resume' : null)
/** The body of an answer: the choice (null withdraws) and the optional reason, trimmed. */
export const answerBody = (name: string, choice: string | null, reason?: string): { name: string; choice: string | null; reason?: string } => { const why = reason?.trim(); return { name, choice, ...(why ? { reason: why } : {}) } }
