// Linear through its GraphQL API with a personal API key (any number of accounts; the scope is a team key). Unverified against a real workspace.
import { call } from './net.js'
import { IssueError, type Actor, type Caps, type Conn, type IssueComment, type IssueDetail, type IssueEvent, type IssueState, type IssueSummary, type LinkedPr, type ListQuery, type Options, type Patch, type Tracker } from './types.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const caps: Caps = { create: true, edit: true, comment: true, labels: true, assignees: true, linkedPullRequests: true, events: true, search: true, mentions: false }
const TEAM = /^[A-Za-z0-9]{1,10}$/, KEY = /^[A-Za-z0-9]{1,10}-\d{1,7}$/
const FIELDS = 'id identifier title url createdAt updatedAt completedAt canceledAt creator{name displayName} assignee{name displayName} state{name type} labels{nodes{name color}}'

async function gql<T = J>(c: Conn, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  if (!c.token) throw new IssueError('Linear has no saved API key. Add one in Settings.', 401)
  const r = await call<{ data?: T; errors?: { message?: string }[] }>('https://api.linear.app/graphql', { method: 'POST', headers: { 'content-type': 'application/json', authorization: c.token }, body: JSON.stringify({ query, variables }) }, 'Linear')
  if (r.errors?.length || !r.data) throw new IssueError(`Linear: ${String(r.errors?.[0]?.message ?? 'no data').slice(0, 200)}`)
  return r.data
}
const team = (c: Conn): string => { if (!TEAM.test(c.scope.scope)) throw new IssueError(`"${c.scope.scope}" is not a Linear team key`, 400); return c.scope.scope }
const key = (k: string): string => { if (!KEY.test(k)) throw new IssueError('Not a Linear issue key like ENG-123', 400); return k.toUpperCase() }
const actor = (u: J | null | undefined): Actor | null => (u ? { login: String(u.displayName ?? u.name ?? ''), ...(u.name ? { name: String(u.name) } : {}) } : null)
const stateOf = (s: J): IssueState => (s.type === 'completed' || s.type === 'canceled' ? { category: 'closed', name: String(s.name), closeReason: s.type === 'canceled' ? 'canceled' : 'completed' } : { category: 'open', name: String(s.name) })

export function summary(i: J, c: Conn): IssueSummary {
  const st = stateOf(i.state ?? { name: 'Backlog', type: 'backlog' })
  return {
    tracker: 'linear', host: 'linear.app', scope: c.scope.scope, key: String(i.identifier), displayKey: String(i.identifier), title: String(i.title ?? ''), url: String(i.url ?? ''),
    author: actor(i.creator), createdAt: String(i.createdAt ?? ''), updatedAt: String(i.updatedAt ?? i.createdAt ?? ''), closedAt: st.category === 'closed' ? String(i.completedAt ?? i.canceledAt ?? '') || null : null,
    state: st, assignees: i.assignee ? [actor(i.assignee)!] : [], labels: (i.labels?.nodes ?? []).map((l: J) => ({ name: String(l.name), ...(l.color ? { color: String(l.color).replace(/^#/, '') } : {}) })), commentCount: Number(i.commentCount) || 0, ...(c.account ? { accountId: c.account.id } : {}),
  }
}
const OPEN = ['triage', 'backlog', 'unstarted', 'started'], CLOSED = ['completed', 'canceled']
const GH_PR = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/

export const linear: Tracker = {
  kind: 'linear', caps,
  async list(c, q: ListQuery): Promise<IssueSummary[]> {
    if (q.involvement === 'mentioned') return []
    const filter: J = { team: { key: { eq: team(c) } } }
    if (q.state !== 'all') filter.state = { type: { in: q.state === 'open' ? OPEN : CLOSED } }
    if (q.involvement === 'assigned') filter.assignee = { isMe: { eq: true } }
    if (q.involvement === 'authored') filter.creator = { isMe: { eq: true } }
    if (q.label) filter.labels = { name: { eqIgnoreCase: q.label } }
    if (q.q) filter.title = { containsIgnoreCase: q.q }
    const d = await gql(c, `query($filter:IssueFilter,$order:PaginationOrderBy){issues(filter:$filter,first:100,orderBy:$order){nodes{${FIELDS}}}}`, { filter, order: q.sort === 'created' ? 'createdAt' : 'updatedAt' })
    return (d.issues.nodes as J[]).map((i) => summary(i, c))
  },
  async detail(c, k): Promise<IssueDetail> {
    const d = await gql(c, `query($k:String!){viewer{displayName name} issue(id:$k){${FIELDS} description comments(first:100){nodes{id body createdAt url user{name displayName}}} history(first:50){nodes{id createdAt actor{name displayName} fromState{name} toState{name} addedLabels{name} removedLabels{name} fromAssignee{displayName} toAssignee{displayName} toTitle}} attachments{nodes{url title}} team{states{nodes{name type position}}}}}`, { k: key(k) })
    const i: J = d.issue
    if (!i) throw new IssueError('No such Linear issue', 404)
    const comments: IssueComment[] = (i.comments.nodes as J[]).map((x) => ({ id: String(x.id), author: actor(x.user), body: String(x.body ?? ''), createdAt: String(x.createdAt ?? ''), url: x.url ? String(x.url) : null }))
    const events: IssueEvent[] = []
    for (const h of (i.history.nodes ?? []) as J[]) {
      const base = { actor: actor(h.actor), createdAt: String(h.createdAt ?? '') }
      if (h.toState) events.push({ ...base, id: `${h.id}:s`, kind: 'state-changed', detail: String(h.toState.name) })
      for (const l of h.addedLabels ?? []) events.push({ ...base, id: `${h.id}:+${l.name}`, kind: 'labeled', detail: String(l.name) })
      for (const l of h.removedLabels ?? []) events.push({ ...base, id: `${h.id}:-${l.name}`, kind: 'unlabeled', detail: String(l.name) })
      if (h.toAssignee) events.push({ ...base, id: `${h.id}:a`, kind: 'assigned', detail: String(h.toAssignee.displayName) })
      else if (h.fromAssignee) events.push({ ...base, id: `${h.id}:u`, kind: 'unassigned', detail: String(h.fromAssignee.displayName) })
      if (h.toTitle) events.push({ ...base, id: `${h.id}:t`, kind: 'renamed', detail: String(h.toTitle) })
    }
    const prs: LinkedPr[] = ((i.attachments?.nodes ?? []) as J[]).map((a): LinkedPr | undefined => { const m = GH_PR.exec(String(a.url)); return m ? { repository: m[1]!, number: Number(m[2]), title: String(a.title ?? 'Pull request'), url: String(a.url), state: 'open' as const, isDraft: false, closesIssue: false } : undefined }).filter((x): x is LinkedPr => !!x)
    const states = ([...i.team.states.nodes] as J[]).sort((a, b) => a.position - b.position).map(stateOf)
    return { ...summary(i, c), commentCount: comments.length, body: String(i.description ?? ''), caps, states, viewer: String(d.viewer?.displayName ?? d.viewer?.name ?? '') || null, comments, events, linkedPullRequests: prs }
  },
  async update(c, k, p: Patch) {
    const d = await gql(c, 'query($k:String!){issue(id:$k){id labels{nodes{id name}} team{id states{nodes{id name}} labels{nodes{id name}}}}}', { k: key(k) })
    const i: J = d.issue
    if (!i) throw new IssueError('No such Linear issue', 404)
    const input: J = {}
    if (p.title !== undefined) input.title = p.title
    if (p.body !== undefined) input.description = p.body
    if (p.state) { const s = (i.team.states.nodes as J[]).find((x) => String(x.name).toLowerCase() === p.state!.toLowerCase()); if (!s) throw new IssueError(`Linear has no state "${p.state}" in ${team(c)}`, 400); input.stateId = s.id }
    if (p.addLabels?.length || p.removeLabels?.length) {
      const all = new Map<string, string>((i.team.labels.nodes as J[]).map((l) => [String(l.name).toLowerCase(), String(l.id)]))
      const have = new Map<string, string>((i.labels.nodes as J[]).map((l) => [String(l.name).toLowerCase(), String(l.id)]))
      for (const n of p.removeLabels ?? []) have.delete(n.toLowerCase())
      for (const n of p.addLabels ?? []) { const id = all.get(n.toLowerCase()); if (!id) throw new IssueError(`No label "${n}" on team ${team(c)}`, 400); have.set(n.toLowerCase(), id) }
      input.labelIds = [...have.values()]
    }
    if (p.addAssignees?.[0]) input.assigneeId = await userId(c, p.addAssignees[0])
    else if (p.removeAssignees?.length) input.assigneeId = null
    if (Object.keys(input).length) await gql(c, 'mutation($id:String!,$input:IssueUpdateInput!){issueUpdate(id:$id,input:$input){success}}', { id: i.id, input })
  },
  async comment(c, k, body) {
    const d = await gql(c, 'query($k:String!){issue(id:$k){id}}', { k: key(k) })
    if (!d.issue) throw new IssueError('No such Linear issue', 404)
    await gql(c, 'mutation($input:CommentCreateInput!){commentCreate(input:$input){success}}', { input: { issueId: d.issue.id, body } })
  },
  async create(c, n) {
    const d = await gql(c, 'query($t:String!){teams(filter:{key:{eq:$t}}){nodes{id labels{nodes{id name}}}}}', { t: team(c) })
    const t: J | undefined = d.teams.nodes[0]
    if (!t) throw new IssueError(`No Linear team ${team(c)}`, 404)
    const ids = new Map<string, string>((t.labels.nodes as J[]).map((l) => [String(l.name).toLowerCase(), String(l.id)]))
    const r = await gql(c, `mutation($input:IssueCreateInput!){issueCreate(input:$input){success issue{${FIELDS}}}}`, { input: { teamId: t.id, title: n.title, description: n.body ?? '', labelIds: (n.labels ?? []).map((l) => ids.get(l.toLowerCase())).filter(Boolean) } })
    if (!r.issueCreate?.issue) throw new IssueError('Linear did not file the issue')
    return summary(r.issueCreate.issue, c)
  },
  async options(c): Promise<Options> {
    const d = await gql(c, 'query($t:String!){teams(filter:{key:{eq:$t}}){nodes{labels{nodes{name color}} members{nodes{displayName}}}}}', { t: team(c) })
    const t: J = d.teams.nodes[0] ?? { labels: { nodes: [] }, members: { nodes: [] } }
    return { labels: (t.labels.nodes as J[]).map((l) => ({ name: String(l.name), ...(l.color ? { color: String(l.color).replace(/^#/, '') } : {}) })), people: (t.members.nodes as J[]).map((m) => String(m.displayName)) }
  },
  async viewer(c) { const d = await gql(c, '{viewer{displayName email}}'); return String(d.viewer.displayName ?? d.viewer.email ?? 'signed in') },
}
async function userId(c: Conn, who: string): Promise<string> {
  const d = await gql(c, 'query($n:String!){users(filter:{or:[{displayName:{eqIgnoreCase:$n}},{name:{eqIgnoreCase:$n}},{email:{eqIgnoreCase:$n}}]}){nodes{id}}}', { n: who })
  const u = d.users.nodes[0]
  if (!u) throw new IssueError(`No Linear user "${who}"`, 400)
  return String(u.id)
}
/** `https://linear.app/<workspace>/issue/ENG-123/slug` -> the team key and identifier; no binding is needed to read it. */
export function linearUrl(url: string): { scope: string; key: string } | undefined {
  const m = /^https:\/\/linear\.app\/[\w.-]+\/issue\/([A-Za-z0-9]{1,10})-(\d{1,7})(?:\/|$)/.exec(url)
  return m ? { scope: m[1]!.toUpperCase(), key: `${m[1]!.toUpperCase()}-${m[2]}` } : undefined
}
