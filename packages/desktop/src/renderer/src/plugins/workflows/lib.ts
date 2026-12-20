import { WORKFLOW_TERMINAL, type WorkflowJournalEntry, type WorkflowRun, type WorkflowRunStatus } from '@boathouse/protocol'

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

const hay = (r: WorkflowRun): string => [r.title, r.workflow, r.subject, r.waiting?.text, r.error, ...r.tags].filter(Boolean).join(' ').toLowerCase()
/** Runs for the shown list: filters, search text and order. Skipped runs are hidden unless asked for. */
export function visibleRuns(runs: WorkflowRun[], f: Filters, tab: 'needs' | 'all'): WorkflowRun[] {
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

export type Key = { act: 'move'; by: 1 | -1 } | { act: 'pick'; n: number } | { act: 'answer' } | { act: 'resume' } | { act: 'link' } | { act: 'open' } | { act: 'filter' }
/** J/K move, 1-9 pick an option, Enter answers the picked one, R resumes, L opens the link, O opens the run, / filters. Null for any other key or a modified one. */
export function keyOf(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): Key | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null
  const k = e.key.toLowerCase()
  if (k === 'j' || e.key === 'ArrowDown') return { act: 'move', by: 1 }
  if (k === 'k' || e.key === 'ArrowUp') return { act: 'move', by: -1 }
  if (/^[1-9]$/.test(e.key)) return { act: 'pick', n: Number(e.key) }
  if (e.key === 'Enter') return { act: 'answer' }
  if (k === 'r') return { act: 'resume' }
  if (k === 'l') return { act: 'link' }
  if (k === 'o') return { act: 'open' }
  if (e.key === '/') return { act: 'filter' }
  return null
}

const ago = (ms: number): string => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago` }
export const when = ago
