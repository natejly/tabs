// GitCafe and TanStack Source issues (T3 git-review-61) through the token store's forge gateway: the owner's token, fixed endpoint templates, no Bot ever holds the token.
// GitCafe issues are read-only here, as in T3. Unverified: no account here; tested against a fake server.
import { forgeJson, ForgeCallError } from '../sourcecontrol/gateway.js'
import { REPO } from './github.js'
import { IssueError, type Actor, type Caps, type Conn, type IssueComment, type IssueDetail, type IssueEvent, type IssueState, type IssueSummary, type Options, type Patch, type Tracker } from './types.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- host JSON, read defensively below
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const iso = (v: unknown): string => (typeof v === 'number' && Number.isFinite(v) ? new Date(v).toISOString() : str(v))
const key = (k: string): string => { if (!/^[1-9]\d{0,9}$/.test(k)) throw new IssueError('Not an issue number', 400); return k }
const repo = (c: Conn): string => { const r = c.scope.scope.replace(/^@/, ''); if (!REPO.test(r)) throw new IssueError(`"${c.scope.scope}" is not owner/repo`, 400); return r }
const wrap = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f() } catch (e) { if (e instanceof ForgeCallError) throw new IssueError(e.message, e.status === 401 ? 401 : e.status === 404 ? 404 : 503); throw e } }
const OPEN: IssueState = { category: 'open', name: 'Open' }, CLOSED: IssueState = { category: 'closed', name: 'Closed' }

// ---- GitCafe ----
const GC_HOSTS = ['git.cafe', 'staging.git.cafe']
const gcHost = (c: Conn): string => { const h = c.scope.host ?? 'git.cafe'; if (!GC_HOSTS.includes(h)) throw new IssueError(`GitCafe lives on ${GC_HOSTS.join(' and ')}`, 400); return h }
const gcActor = (a: unknown): Actor | null => { const j = a as J | null; const login = str(j?.handle) || str(j?.login) || str(j?.actor?.handle) || str(j?.actor?.login); return login ? { login, ...(str(j?.displayName) ? { name: str(j?.displayName) } : {}) } : null }
const gcCaps: Caps = { create: false, edit: false, comment: false, labels: false, assignees: false, linkedPullRequests: false, events: false, search: true, mentions: false }
const gcGet = <T>(c: Conn, path: string, query?: Record<string, string | number | undefined>): Promise<T> => wrap(() => forgeJson<T>('gitcafe', { path, host: gcHost(c), ...(query ? { query } : {}) }))
function gcSummary(j: J, c: Conn): IssueSummary {
  const n = Number(j.number), closed = str(j.stateType).toLowerCase() === 'closed' || !!j.closedAt
  return { tracker: 'gitcafe', host: gcHost(c), scope: repo(c), key: String(n), displayKey: `#${n}`, title: str(j.title) || `Issue ${n}`, url: `https://${gcHost(c)}/${repo(c)}/issues/${n}`, author: gcActor(j.author), createdAt: str(j.createdAt), updatedAt: str(j.updatedAt) || str(j.createdAt), closedAt: closed ? str(j.closedAt) || null : null, state: closed ? CLOSED : OPEN, assignees: (Array.isArray(j.assignees) ? j.assignees : []).map(gcActor).filter((a: Actor | null): a is Actor => !!a), labels: (Array.isArray(j.labels) ? j.labels : []).map((l: J) => ({ name: str(l.name), ...(str(l.color) ? { color: str(l.color).replace(/^#/, '') } : {}) })).filter((l: { name: string }) => l.name), commentCount: 0 }
}
const readOnly = (): never => { throw new IssueError('GitCafe issues are read-only in Tabs, as in T3 Code', 400) }
export const gitcafeIssues: Tracker = {
  kind: 'gitcafe', caps: gcCaps,
  async list(c, q) {
    const query: Record<string, string | number | undefined> = { limit: 100, sort: q.sort === 'created' ? 'created' : 'updated', direction: 'desc', ...(q.state !== 'all' ? { statuses: q.state } : {}), ...(q.q?.trim() ? { q: q.q.trim() } : {}) }
    if (q.involvement === 'authored' || q.involvement === 'assigned') { const me = await gcGet<J>(c, '/auth/principal'); query[q.involvement === 'authored' ? 'author' : 'assignee'] = str(me.actorId) }
    const page = await gcGet<{ items?: J[] }>(c, `/repos/${repo(c)}/issues/`, query)
    return (page.items ?? []).filter((j) => Number.isInteger(Number(j.number))).map((j) => gcSummary(j, c))
  },
  async detail(c, k): Promise<IssueDetail> {
    const n = key(k), r = repo(c)
    const [j, cs, me] = await Promise.all([gcGet<J>(c, `/repos/${r}/issues/${n}`), gcGet<{ items?: J[] }>(c, `/repos/${r}/issues/${n}/comments/`, { limit: 100 }).catch(() => ({ items: [] as J[] })), gcGet<J>(c, '/auth/principal').catch(() => undefined)])
    const comments: IssueComment[] = (cs.items ?? []).map((x) => ({ id: str(x.id), author: gcActor(x.author), body: str(x.body), createdAt: str(x.createdAt), url: null }))
    return { ...gcSummary(j, c), commentCount: comments.length, body: str(j.description), caps: gcCaps, states: [], viewer: me ? str(me.handle) || null : null, comments, events: [], linkedPullRequests: [] }
  },
  update: async () => readOnly(), comment: async () => readOnly(), create: async () => readOnly(),
  async options(c): Promise<Options> { const l = await gcGet<{ items?: J[] }>(c, `/repos/${repo(c)}/labels`, { limit: 100 }).catch(() => ({ items: [] as J[] })); return { labels: (l.items ?? []).map((x) => ({ name: str(x.name), ...(str(x.color) ? { color: str(x.color).replace(/^#/, '') } : {}) })).filter((x) => x.name), people: [] } },
  async viewer(c) { return str((await gcGet<J>(c, '/auth/principal')).handle) },
}

// ---- TanStack Source ----
const TS_HOST = 'source.tanstack.com'
const tsCaps: Caps = { create: true, edit: true, comment: true, labels: true, assignees: true, linkedPullRequests: true, events: true, search: true, mentions: true }
const login = (a: unknown): string => (typeof a === 'string' ? a : str((a as J | null)?.username))
const tsActor = (a: unknown): Actor | null => { const l = login(a); return l ? { login: l } : null }
const tsGet = <T>(path: string, query?: Record<string, string | number | undefined>): Promise<T> => wrap(() => forgeJson<T>('tanstack', { path, ...(query ? { query } : {}) }))
const tsSend = (method: 'POST' | 'PUT' | 'PATCH', path: string, body: unknown): Promise<unknown> => wrap(() => forgeJson('tanstack', { method, path, body }))
function tsSummary(j: J, c: Conn, latest?: number): IssueSummary {
  const n = Number(j.number), closed = str(j.state) === 'closed'
  return { tracker: 'tanstack', host: TS_HOST, scope: repo(c), key: String(n), displayKey: `#${n}`, title: str(j.title) || `Issue ${n}`, url: `https://${TS_HOST}/@${repo(c)}/issues/${n}`, author: tsActor(j.author), createdAt: iso(j.createdAt), updatedAt: iso(latest ?? j.createdAt), closedAt: null, state: closed ? CLOSED : OPEN, assignees: (Array.isArray(j.assignees) ? j.assignees : []).map(tsActor).filter((a: Actor | null): a is Actor => !!a), labels: (Array.isArray(j.labels) ? j.labels : []).map((l: unknown) => ({ name: str(l) })).filter((l: { name: string }) => l.name), commentCount: Number(j.comments) || 0 }
}
const EVENT: Record<string, IssueEvent['kind']> = { closed: 'closed', reopened: 'reopened', labeled: 'labeled', unlabeled: 'unlabeled', assigned: 'assigned', unassigned: 'unassigned', renamed: 'renamed', linked_from: 'referenced', referenced: 'referenced' }
export const tanstackIssues: Tracker = {
  kind: 'tanstack', caps: tsCaps,
  async list(c, q) {
    const query: Record<string, string | number | undefined> = { ...(q.q?.trim() ? { query: q.q.trim() } : {}), ...(q.label ? { label: q.label } : {}), ...(q.assignee ? { assignee: q.assignee } : q.involvement === 'assigned' ? { assignee: '@me' } : {}), ...(q.involvement === 'authored' ? { author: '@me' } : {}), ...(q.involvement === 'mentioned' ? { mention: '@me' } : {}) }
    const states = q.state === 'all' ? ['open', 'closed'] : [q.state]
    const pages = await Promise.all(states.map((state) => tsGet<{ items?: J[] }>(`/repos/${repo(c)}/issues`, { ...query, state })))
    return pages.flatMap((p) => p.items ?? []).filter((j) => Number.isInteger(Number(j.number)) && (j.moderation === undefined || j.moderation === 'visible')).map((j) => tsSummary(j, c))
  },
  async detail(c, k): Promise<IssueDetail> {
    const n = key(k), r = repo(c)
    const [j, me] = await Promise.all([tsGet<J>(`/repos/${r}/issues/${n}`), tsGet<J>('/user').catch(() => undefined)])
    if (j.kind === 'pull') throw new IssueError(`#${n} is a pull request, not an issue`, 404)
    const tl = (Array.isArray(j.timeline) ? j.timeline : []) as J[]
    const comments: IssueComment[] = tl.filter((e) => typeof e.comment === 'string' && e.moderation !== 'hidden').map((e) => ({ id: String(e.id ?? ''), author: tsActor(e.author), body: str(e.comment), createdAt: iso(e.at), url: null }))
    const events: IssueEvent[] = tl.filter((e) => typeof e.event === 'string' && EVENT[e.event]).map((e, i) => ({ id: String(e.id ?? `e${i}`), kind: EVENT[e.event]!, actor: tsActor(e.actor), createdAt: iso(e.at), detail: null }))
    const latest = tl.reduce((m, e) => Math.max(m, Number(e.at) || 0), 0)
    return { ...tsSummary(j, c, latest || undefined), commentCount: Number(j.comments) || comments.length, body: str(j.body), caps: tsCaps, states: [OPEN, CLOSED], viewer: me ? login(me) || null : null, comments, events, linkedPullRequests: (Array.isArray(j.fixedBy) ? j.fixedBy : []).map((p: J) => ({ repository: r, number: Number(p.number), title: str(p.title) || `#${p.number}`, url: `https://${TS_HOST}/@${r}/pull/${p.number}`, state: p.state === 'merged' ? 'merged' as const : p.state === 'closed' ? 'closed' as const : 'open' as const, isDraft: false, closesIssue: true })) }
  },
  async update(c, k, p: Patch) {
    const n = key(k), r = repo(c), path = `/repos/${r}/issues/${n}`
    const body: Record<string, unknown> = {}
    if (p.title !== undefined) body.title = p.title
    if (p.body !== undefined) body.body = p.body
    if (p.state === 'Open') body.state = 'open'
    else if (p.state === 'Closed') body.state = 'closed'
    else if (p.state) throw new IssueError(`TanStack Source issues have no "${p.state}" state`, 400)
    if (Object.keys(body).length) await tsSend('PATCH', path, body)
    // Source takes the whole label and assignee lists on their own routes.
    if (p.addLabels?.length || p.removeLabels?.length || p.addAssignees?.length || p.removeAssignees?.length) {
      const cur = await tsGet<J>(path)
      const merge = (now: string[], add?: string[], rm?: string[]): string[] => [...new Set([...now, ...(add ?? [])])].filter((x) => !(rm ?? []).includes(x))
      if (p.addLabels?.length || p.removeLabels?.length) await tsSend('PUT', `${path}/labels`, { labels: merge((cur.labels as string[] | undefined) ?? [], p.addLabels, p.removeLabels) })
      if (p.addAssignees?.length || p.removeAssignees?.length) await tsSend('PUT', `${path}/assignees`, { assignees: merge(((cur.assignees as unknown[] | undefined) ?? []).map(login), p.addAssignees, p.removeAssignees) })
    }
  },
  async comment(c, k, b) { await tsSend('POST', `/repos/${repo(c)}/issues/${key(k)}/comments`, { body: b }) },
  async create(c, n) {
    const r = repo(c)
    const made = (await tsSend('POST', `/repos/${r}/issues`, { title: n.title, ...(n.body?.trim() ? { body: n.body } : {}) })) as J
    if (!Number.isInteger(made?.number)) throw new IssueError('TanStack Source did not say which issue it filed')
    if (n.labels?.length) await tsSend('PUT', `/repos/${r}/issues/${made.number}/labels`, { labels: n.labels })
    return tsSummary({ ...made, title: n.title, state: 'open', labels: n.labels ?? [] }, c, Date.now())
  },
  async options(c): Promise<Options> {
    const [l, me] = await Promise.all([tsGet<J[]>(`/repos/${repo(c)}/labels`).catch(() => [] as J[]), tsGet<J>('/user').catch(() => undefined)])
    return { labels: (Array.isArray(l) ? l : []).map((x) => ({ name: str(x.name), ...(str(x.color) ? { color: str(x.color).replace(/^#/, '') } : {}) })).filter((x) => x.name), people: me && login(me) ? [login(me)] : [] } // Source lists no collaborators: only the viewer is offered
  },
  async viewer() { return login(await tsGet<J>('/user')) },
}
