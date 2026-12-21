// The issue JSON GitHub and Gitea/Forgejo share (their REST shapes agree on the fields used here), mapped to IssueSummary and friends.
import type { Actor, IssueComment, Reaction, IssueEvent, IssueSummary, LinkedPr, TrackerKind } from './types.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- host JSON, read defensively below
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
export const actorOf = (u: unknown): Actor | null => { const j = u as J | null; const login = str(j?.login) || str(j?.username); return login ? { login, ...(str(j?.name) ? { name: str(j?.name) } : {}) } : null }
const iso = (v: unknown, fallback = ''): string => (typeof v === 'string' && v ? v : fallback)

export function summaryOf(j: J, tracker: TrackerKind, scope: string, host: string): IssueSummary | undefined {
  const n = Number(j.number ?? j.index)
  if (!Number.isInteger(n) || n < 1 || j.pull_request) return undefined // GitHub lists pull requests with issues
  const closed = str(j.state) === 'closed'
  const reason = str(j.state_reason)
  return {
    tracker, host, scope, key: String(n), displayKey: `#${n}`, title: str(j.title) || `Issue ${n}`, url: str(j.html_url) || str(j.url),
    author: actorOf(j.user), createdAt: iso(j.created_at), updatedAt: iso(j.updated_at, iso(j.created_at)), closedAt: closed ? iso(j.closed_at) || null : null,
    state: closed ? { category: 'closed', name: reason === 'not_planned' ? 'Closed as not planned' : 'Closed', closeReason: reason === 'not_planned' ? 'not planned' : 'completed' } : { category: 'open', name: 'Open' },
    assignees: (Array.isArray(j.assignees) ? j.assignees : []).map(actorOf).filter((a): a is Actor => !!a),
    labels: (Array.isArray(j.labels) ? j.labels : []).map((l: J) => ({ name: str(l.name), ...(str(l.color) ? { color: str(l.color).replace(/^#/, '') } : {}) })).filter((l: { name: string }) => l.name),
    commentCount: Number(j.comments) || 0,
  }
}
export const REACTIONS = ['+1', '-1', 'laugh', 'hooray', 'confused', 'heart', 'rocket', 'eyes']
/** GitHub's reactions summary object ({ '+1': 2, heart: 1, total_count: 3 }) as chips. */
export const reactionsOf = (j: unknown): Reaction[] => REACTIONS.map((content) => ({ content, count: Number((j as J | undefined)?.[content]) || 0 })).filter((r) => r.count > 0)
export const commentOf = (j: J): IssueComment => ({ id: String(j.id), author: actorOf(j.user), body: str(j.body), createdAt: iso(j.created_at), url: str(j.html_url) || null, ...(reactionsOf(j.reactions).length ? { reactions: reactionsOf(j.reactions) } : {}) })

/** GitHub's issue timeline: what happened to an issue, and the pull requests that cite it. */
export function timelineOf(list: J[]): { events: IssueEvent[]; prs: LinkedPr[] } {
  const events: IssueEvent[] = [], prs: LinkedPr[] = []
  for (const e of list) {
    const base = { id: String(e.id ?? e.node_id ?? events.length), actor: actorOf(e.actor ?? e.user), createdAt: iso(e.created_at) }
    switch (str(e.event ?? e.type)) {
      case 'closed': case 'close': events.push({ ...base, kind: 'closed', detail: str(e.state_reason) || null }); break
      case 'reopened': case 'reopen': events.push({ ...base, kind: 'reopened', detail: null }); break
      case 'labeled': events.push({ ...base, kind: 'labeled', detail: str(e.label?.name) || null }); break
      case 'unlabeled': events.push({ ...base, kind: 'unlabeled', detail: str(e.label?.name) || null }); break
      case 'assigned': events.push({ ...base, kind: 'assigned', detail: str(e.assignee?.login) || null }); break
      case 'unassigned': events.push({ ...base, kind: 'unassigned', detail: str(e.assignee?.login) || null }); break
      case 'renamed': case 'change_title': events.push({ ...base, kind: 'renamed', detail: str(e.rename?.to) || str(e.new_title) || null }); break
      case 'cross-referenced': {
        const i = e.source?.issue as J | undefined
        if (i?.pull_request) {
          const repo = str(i.repository_url).replace(/^.*\/repos\//, '') || str(i.repository?.full_name)
          prs.push({ repository: repo, number: Number(i.number), title: str(i.title), url: str(i.html_url), state: i.pull_request.merged_at ? 'merged' : str(i.state) === 'closed' ? 'closed' : 'open', isDraft: !!i.draft, closesIssue: false })
        } else if (i) events.push({ ...base, kind: 'referenced', detail: `${str(i.title)} (#${i.number})`, url: str(i.html_url) })
        break
      }
    }
  }
  return { events, prs }
}
