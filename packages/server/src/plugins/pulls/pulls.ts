// Pull requests page (T3 git-review-37/39/40/41/45): read through gh, GitHub only; owner presses only.
import { checksOf, DETAIL_FIELDS, gh, LIST_FIELDS } from '../claude-code/gh.js'

export const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/
export type Action = 'merge' | 'auto-merge' | 'ready' | 'draft' | 'close' | 'reopen' | 'update-branch'
export type Method = 'merge' | 'squash' | 'rebase'
export interface PrRow { url: string; number: number; title: string; repo: string; author: string; draft: boolean; updatedAt: string; labels: string[] }
export interface TimelineItem { at: string; who: string; kind: 'commit' | 'review' | 'comment'; text: string }
export interface PrDetail extends PrRow {
  state: 'open' | 'merged' | 'closed'; body: string; base: string; head: string; checks: ReturnType<typeof checksOf>; mergeable: string; decision: string; autoMerge: boolean
  reviewers: string[]; checkRuns: { name: string; state: string }[]; timeline: TimelineItem[]
}
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- gh JSON, read defensively below
const s = (x: unknown, n = 4000): string => (typeof x === 'string' ? x.slice(0, n) : '')
const login = (a: J | undefined): string => s(a?.login, 80)

export function rowOf(j: J): PrRow | undefined {
  if (typeof j.url !== 'string' || typeof j.number !== 'number' || !PR_URL.test(j.url)) return undefined
  return { url: j.url, number: j.number, title: s(j.title, 300), repo: s(j.repository?.nameWithOwner ?? j.url.split('/').slice(3, 5).join('/'), 200), author: login(j.author), draft: !!j.isDraft, updatedAt: s(j.updatedAt, 40), labels: (Array.isArray(j.labels) ? j.labels : []).map((l: J) => s(l?.name, 60)).filter(Boolean) }
}

/** Commits, reviews and comments in one list, oldest first. */
export function timelineOf(j: J): TimelineItem[] {
  const arr = (x: unknown): J[] => (Array.isArray(x) ? x : [])
  const t: TimelineItem[] = [
    ...arr(j.commits).map((c) => ({ at: s(c.committedDate ?? c.authoredDate, 40), who: s(c.authors?.[0]?.login ?? c.authors?.[0]?.name, 80), kind: 'commit' as const, text: s(c.messageHeadline, 200) })),
    ...arr(j.reviews).map((r) => ({ at: s(r.submittedAt, 40), who: login(r.author), kind: 'review' as const, text: `${s(r.state, 30).toLowerCase().replace(/_/g, ' ')}${r.body ? `: ${s(r.body, 500)}` : ''}` })),
    ...arr(j.comments).map((c) => ({ at: s(c.createdAt, 40), who: login(c.author), kind: 'comment' as const, text: s(c.body, 500) })),
  ]
  return t.filter((x) => x.at).sort((a, b) => a.at.localeCompare(b.at))
}

export function detailOf(j: J): PrDetail | undefined {
  const row = rowOf(j)
  if (!row) return undefined
  const st = s(j.state, 10).toUpperCase()
  const runs = (Array.isArray(j.statusCheckRollup) ? j.statusCheckRollup : []).map((c: J) => ({ name: s(c.name ?? c.context, 120), state: s(c.conclusion || c.state || c.status, 30).toLowerCase() }))
  return { ...row, state: st === 'MERGED' ? 'merged' : st === 'CLOSED' ? 'closed' : 'open', body: s(j.body, 20_000), base: s(j.baseRefName, 200), head: s(j.headRefName, 200), checks: checksOf(j.statusCheckRollup), mergeable: s(j.mergeable, 20).toLowerCase(), decision: s(j.reviewDecision, 30).toLowerCase().replace(/_/g, ' '), autoMerge: !!j.autoMergeRequest, reviewers: (Array.isArray(j.reviewRequests) ? j.reviewRequests : []).map((r: J) => s(r.login ?? r.name, 80)).filter(Boolean), checkRuns: runs, timeline: timelineOf(j) }
}

export async function listPrs(): Promise<{ review: PrRow[]; authored: PrRow[] }> {
  const one = async (flag: string) => (JSON.parse(await gh(['search', 'prs', '--state', 'open', flag, '@me', '--json', LIST_FIELDS, '--limit', '50'], undefined, 30_000)) as J[]).map(rowOf).filter((x): x is PrRow => !!x)
  const [review, authored] = await Promise.all([one('--review-requested'), one('--author')])
  return { review, authored }
}
export const viewPr = async (url: string): Promise<PrDetail | undefined> => detailOf(JSON.parse(await gh(['pr', 'view', url, '--json', DETAIL_FIELDS], undefined, 30_000)))

/** The gh argv of one owner-pressed action. Merge always names its method; nothing here deletes a branch. */
export function actionArgs(a: Action, url: string, method: Method = 'squash'): string[] {
  switch (a) {
    case 'merge': return ['pr', 'merge', url, `--${method}`]
    case 'auto-merge': return ['pr', 'merge', url, '--auto', `--${method}`]
    case 'draft': return ['pr', 'ready', url, '--undo']
    default: return ['pr', a, url]
  }
}
export const act = (a: Action, url: string, method?: Method): Promise<string> => gh(actionArgs(a, url, method), undefined, 60_000)
