// Pull requests page logic with no React: filters, search qualifiers, sorting, saved views (git-review-37/38).
export interface Row {
  url: string; number: number; title: string; repo: string; author: string; draft: boolean; state: 'open' | 'merged' | 'closed'
  updatedAt: string; createdAt: string; labels: string[]; decision: string; checks: string; additions: number; deletions: number; reviewers: string[]; mergeable: string; host?: 'gitlab' | 'azure' | 'forgejo'
}
export type Sort = 'updated' | 'stale' | 'newest' | 'oldest' | 'blocked' | 'readiness' | 'largest'
export const SORTS: { value: Sort; label: string }[] = [
  { value: 'updated', label: 'Recently updated' }, { value: 'stale', label: 'Least recently updated' }, { value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' },
  { value: 'blocked', label: 'Blocked on me' }, { value: 'readiness', label: 'Merge readiness' }, { value: 'largest', label: 'Largest' },
]
export type StateFilter = 'open' | 'closed' | 'merged' | 'all'
export type Group = 'review' | 'authored' | 'others'
export interface Filters { state: StateFilter; involvement: 'all' | Group; drafts: 'all' | 'hide' | 'only'; review: string; checks: string; label: string; author: string; q: string; sort: Sort }
export const DEFAULT_FILTERS: Filters = { state: 'open', involvement: 'all', drafts: 'all', review: 'any', checks: 'any', label: 'any', author: 'any', q: '', sort: 'updated' }
export interface SavedView { id: string; name: string; filters: Filters }

/** `label:bug -author:bot repo:a/b is:draft checks:failed review:approved` plus free words; a leading `-` negates. Quotes group `label:"good first issue"`. */
export interface Query { words: string[]; quals: { key: string; value: string; neg: boolean }[] }
export function parseQuery(q: string): Query {
  const out: Query = { words: [], quals: [] }
  for (const m of q.matchAll(/(-?)([a-z]+):(?:"([^"]*)"|(\S*))|(\S+)/gi)) {
    if (m[5] !== undefined) out.words.push(m[5].toLowerCase())
    else out.quals.push({ key: m[2]!.toLowerCase(), value: (m[3] ?? m[4] ?? '').toLowerCase(), neg: m[1] === '-' })
  }
  return out
}
const has = (r: Row, key: string, v: string): boolean => {
  switch (key) {
    case 'label': return r.labels.some((l) => l.toLowerCase() === v)
    case 'author': return r.author.toLowerCase() === v
    case 'repo': return r.repo.toLowerCase() === v || r.repo.toLowerCase().endsWith(`/${v}`)
    case 'is': return v === 'draft' ? r.draft : v === 'ready' ? !r.draft : r.state === v
    case 'checks': return r.checks === v
    case 'review': return r.decision.replace(/ /g, '-') === v || r.decision === v
    case 'reviewer': return r.reviewers.some((x) => x.toLowerCase() === v)
    default: return true // an unknown qualifier filters nothing
  }
}
const PR_ADDR = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/
/** The pull request address a search box holds (pasted), or undefined. */
export const pastedPr = (q: string): string | undefined => { const m = PR_ADDR.exec(q.trim()); return m ? m[0] : undefined }

export function matches(r: Row, f: Filters): boolean {
  if (f.drafts === 'hide' && r.draft) return false
  if (f.drafts === 'only' && !r.draft) return false
  if (f.review !== 'any' && r.decision !== f.review) return false
  if (f.checks !== 'any' && r.checks !== f.checks) return false
  if (f.label !== 'any' && !r.labels.includes(f.label)) return false
  if (f.author !== 'any' && r.author !== f.author) return false
  const q = parseQuery(f.q)
  if (q.quals.some((x) => has(r, x.key, x.value) === x.neg)) return false
  const hay = `${r.title} ${r.repo} #${r.number} ${r.author} ${r.labels.join(' ')}`.toLowerCase()
  return q.words.every((w) => hay.includes(w))
}

const t = (s: string): number => Date.parse(s) || 0
/** 0 is the most blocked on `me`: asked to review (and not approved), or my own PR that needs me (changes requested, failing checks, a conflict). */
export function blockedRank(r: Row, me: string): number {
  if (r.state !== 'open') return 3
  if (r.reviewers.includes(me) && r.author !== me) return 0
  if (r.author === me && (r.decision === 'changes requested' || r.checks === 'failed' || r.mergeable === 'conflicting')) return 1
  return 2
}
/** Lower is closer to merging: approved, checks green, no conflict, not a draft. */
export function readinessRank(r: Row): number {
  return (r.draft ? 8 : 0) + (r.mergeable === 'conflicting' ? 4 : 0) + (r.checks === 'passed' ? 0 : r.checks === 'pending' || r.checks === 'none' ? 1 : 2) + (r.decision === 'approved' ? 0 : r.decision === 'changes requested' ? 3 : 1)
}
export function sortRows(rows: Row[], sort: Sort, me: string): Row[] {
  const by: Record<Sort, (a: Row, b: Row) => number> = {
    updated: (a, b) => t(b.updatedAt) - t(a.updatedAt), stale: (a, b) => t(a.updatedAt) - t(b.updatedAt), newest: (a, b) => t(b.createdAt) - t(a.createdAt), oldest: (a, b) => t(a.createdAt) - t(b.createdAt),
    blocked: (a, b) => blockedRank(a, me) - blockedRank(b, me) || t(b.updatedAt) - t(a.updatedAt), readiness: (a, b) => readinessRank(a) - readinessRank(b) || t(b.updatedAt) - t(a.updatedAt),
    largest: (a, b) => b.additions + b.deletions - (a.additions + a.deletions),
  }
  return [...rows].sort(by[sort])
}

/** The values a filter select can offer, taken from the loaded rows. */
export const distinct = (rows: Row[], pick: (r: Row) => string[]): string[] => [...new Set(rows.flatMap(pick))].filter(Boolean).sort((a, b) => a.localeCompare(b))

/** Views are kept per device. A stored value of the wrong shape is dropped. */
export function loadViews(raw: string | null): SavedView[] {
  try {
    const v = JSON.parse(raw || '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is SavedView => !!x && typeof x.id === 'string' && typeof x.name === 'string' && !!x.filters && typeof x.filters === 'object').map((x) => ({ ...x, filters: { ...DEFAULT_FILTERS, ...x.filters } })) : []
  } catch { return [] }
}
export const sameFilters = (a: Filters, b: Filters): boolean => (Object.keys(DEFAULT_FILTERS) as (keyof Filters)[]).every((k) => a[k] === b[k])

const SIGNS: Record<string, string> = { '+1': '👍', '-1': '👎', laugh: '😄', hooray: '🎉', confused: '😕', heart: '❤️', rocket: '🚀', eyes: '👀' }
/** GitHub's name for a reaction (REST `+1`, GraphQL `THUMBS_UP`) as its sign. */
export const reactionSign = (c: string): string => SIGNS[c === 'THUMBS_UP' ? '+1' : c === 'THUMBS_DOWN' ? '-1' : c.toLowerCase()] ?? c

/** A merge button's guard: a PR that is a draft, closed, or has failing checks needs the owner to mean it. */
export const mergeRisk = (r: Pick<Row, 'checks' | 'decision' | 'mergeable'>): string => (r.checks === 'failed' ? 'Checks are failing. ' : r.mergeable === 'conflicting' ? 'It has conflicts. ' : r.decision === 'changes requested' ? 'Changes were requested. ' : '')
