// Issues page logic with no React: filters, saved views, the activity feed (T3 git-review-61/62).
import type { Comment, Event, ListParams, Summary, Tracker } from './api'

export interface Filters { state: 'open' | 'closed' | 'all'; involvement: 'all' | 'assigned' | 'authored' | 'mentioned'; sort: 'updated' | 'created'; q: string; label: string; assignee: string; tracker: 'any' | Tracker; scope: string }
export const DEFAULT_FILTERS: Filters = { state: 'open', involvement: 'all', sort: 'updated', q: '', label: 'any', assignee: 'any', tracker: 'any', scope: 'any' }
export interface SavedView { id: string; name: string; filters: Filters }

export const INVOLVEMENT = [{ value: 'all', label: 'All involvement' }, { value: 'assigned', label: 'Assigned to me' }, { value: 'authored', label: 'Opened by me' }, { value: 'mentioned', label: 'Mentioning me' }]
export const SORTS = [{ value: 'updated', label: 'Recently updated' }, { value: 'created', label: 'Newest' }]
export const STATES = [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All states' }]
export const TRACKER_NAME: Record<Tracker, string> = { github: 'GitHub', gitlab: 'GitLab', forgejo: 'Forgejo', azure: 'Azure DevOps', linear: 'Linear', jira: 'Jira', gitcafe: 'GitCafe', tanstack: 'TanStack Source' }

export const sameFilters = (a: Filters, b: Filters): boolean => (Object.keys(a) as (keyof Filters)[]).every((k) => a[k] === b[k])
/** The server's query for these filters ("any" means no filter). */
export const paramsOf = (f: Filters): ListParams => ({
  state: f.state, involvement: f.involvement, sort: f.sort,
  ...(f.q.trim() ? { q: f.q.trim() } : {}), ...(f.label !== 'any' ? { label: f.label } : {}), ...(f.assignee !== 'any' ? { assignee: f.assignee } : {}), ...(f.tracker !== 'any' ? { tracker: f.tracker } : {}), ...(f.scope !== 'any' ? { scope: f.scope } : {}),
})
export function loadViews(raw: string | null): SavedView[] {
  try {
    const v = JSON.parse(raw ?? '[]') as SavedView[]
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && x.filters && typeof x.filters === 'object').map((x) => ({ ...x, filters: { ...DEFAULT_FILTERS, ...x.filters } })).slice(0, 30) : []
  } catch { return [] }
}
export const distinct = (rows: Summary[], pick: (r: Summary) => string[]): string[] => [...new Set(rows.flatMap(pick))].sort((a, b) => a.localeCompare(b))

/** A pasted address, or `owner/repo#12`, that names one issue (so the box opens it). */
export const pastedIssue = (q: string): string | undefined => {
  const t = q.trim()
  return /^https:\/\/\S+$/.test(t) && /\/(issues\/\d+|_workitems\/edit\/\d+|browse\/[A-Z][A-Z0-9_]+-\d+)|\/issue\/[A-Za-z0-9]+-\d+/.test(t) ? t : undefined
}

export type FeedItem = { at: string; kind: 'comment'; c: Comment } | { at: string; kind: 'event'; e: Event }
/** Comments and events in one oldest-first feed. */
export const feedOf = (comments: Comment[], events: Event[]): FeedItem[] =>
  [...comments.map((c): FeedItem => ({ at: c.createdAt, kind: 'comment', c })), ...events.map((e): FeedItem => ({ at: e.createdAt, kind: 'event', e }))].sort((a, b) => a.at.localeCompare(b.at))
const WORDS: Record<string, string> = { closed: 'closed this', reopened: 'reopened this', labeled: 'added label', unlabeled: 'removed label', assigned: 'assigned', unassigned: 'unassigned', renamed: 'renamed it to', referenced: 'mentioned it in', 'state-changed': 'moved it to' }
export const eventText = (e: Event): string => `${e.actor?.login ?? 'Someone'} ${WORDS[e.kind] ?? e.kind}${e.detail ? ` ${e.detail}` : ''}`
