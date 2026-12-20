// GitLab merge requests on the Pull requests page (T3 git-review-37 "every host"): read-only lists through glab, unverified (no account here), skipped quietly when glab is absent or signed out.
import { cliFor } from '../claude-code/forge/cli.js'
import type { PrRow, StateFilter } from './pulls.js'

const FLAGS = ['--reviewer=@me', '--author=@me', '--assignee=@me']
const STATE = ['', '--closed', '--merged', '--all']
const glab = cliFor('glab', FLAGS.flatMap((w) => STATE.map((st) => ['mr', 'list', w, ...(st ? [st] : []), '-F', 'json', '--per-page', '50'])), { NO_PROMPT: '1', GLAB_SEND_TELEMETRY: 'false' })
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- glab JSON, read defensively
const s = (x: unknown, n = 300): string => (typeof x === 'string' ? x.slice(0, n) : '')
const PIPE: Record<string, PrRow['checks']> = { success: 'passed', skipped: 'passed', failed: 'failed', canceled: 'failed', cancelled: 'failed' }

export function glabRow(j: J): PrRow | undefined {
  const url = s(j.web_url, 400)
  if (!/^https:\/\/[\w.-]+(:\d+)?\/[\w./-]+\/-\/merge_requests\/\d+$/.test(url) || typeof j.iid !== 'number') return undefined
  const st = s(j.state, 10)
  const pipe = s(j.head_pipeline?.status ?? j.pipeline?.status, 20)
  return {
    url, number: j.iid, title: s(j.title), repo: s(String(j.references?.full ?? url.split('/-/')[0]!.split('/').slice(3).join('/')).replace(/!\d+$/, ''), 200), author: s(j.author?.username, 80), draft: !!(j.draft ?? j.work_in_progress), state: st === 'merged' ? 'merged' : st === 'closed' ? 'closed' : 'open',
    updatedAt: s(j.updated_at, 40), createdAt: s(j.created_at, 40), labels: (Array.isArray(j.labels) ? j.labels : []).map((l: unknown) => s(l, 60)).filter(Boolean), decision: '', checks: pipe ? (PIPE[pipe] ?? 'pending') : 'none',
    additions: 0, deletions: 0, reviewers: (Array.isArray(j.reviewers) ? j.reviewers : []).map((r: J) => s(r.username, 80)).filter(Boolean), mergeable: j.has_conflicts ? 'conflicting' : '', host: 'gitlab',
  }
}
/** One group of merge requests; any failure (no glab, not signed in) is an empty list. */
export async function glabList(who: 'review' | 'authored' | 'others', state: StateFilter): Promise<PrRow[]> {
  const flag = who === 'review' ? FLAGS[0]! : who === 'authored' ? FLAGS[1]! : FLAGS[2]!
  const st = state === 'closed' ? '--closed' : state === 'merged' ? '--merged' : state === 'all' ? '--all' : ''
  try { return (JSON.parse(await glab(['mr', 'list', flag, ...(st ? [st] : []), '-F', 'json', '--per-page', '50'], undefined, 20_000)) as J[]).map(glabRow).filter((x): x is PrRow => !!x) } catch { return [] }
}
