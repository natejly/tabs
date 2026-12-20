// GitLab issues through `glab api` (the project's REST issues). System notes become the activity events. Unverified against a real account.
import { cliFor, type Pat } from '../claude-code/forge/cli.js'
import { IssueError, type Actor, type Caps, type Conn, type IssueComment, type IssueDetail, type IssueEvent, type IssueState, type IssueSummary, type LinkedPr, type Options, type Patch, type Tracker } from './types.js'

const re = (r: RegExp): Pat => (a) => r.test(a)
const P = 'projects/[\\w.%-]{1,300}'
const txt = (max: number): Pat => (a) => a.length <= max && !a.includes('\0')
const field = (k: string, v: Pat): Pat => (a) => a.startsWith(`${k}=`) && (typeof v === 'string' ? a.slice(k.length + 1) === v : v(a.slice(k.length + 1)))
export const SHAPES: Pat[][] = [
  ['api', 'user'],
  ['api', re(new RegExp(`^${P}/issues\\?state=(opened|closed|all)&per_page=100&order_by=(updated_at|created_at)&sort=desc(&(assignee_username|author_username|labels)=[\\w%.,:@ -]{1,200})*$`))],
  ['api', re(new RegExp(`^${P}/issues/\\d{1,9}$`))],
  ['api', re(new RegExp(`^${P}/issues/\\d{1,9}/(notes\\?per_page=100&sort=asc|related_merge_requests|closed_by)$`))],
  ['api', re(new RegExp(`^${P}/(labels|members/all)\\?per_page=100$`))], ['api', re(/^users\?username=[\w.-]{1,100}$/)],
  ['api', '-X', 'PUT', re(new RegExp(`^${P}/issues/\\d{1,9}$`)), '-f', re(/^(title|description|state_event|add_labels|remove_labels|assignee_ids)=/)],
  ['api', '-X', 'POST', re(new RegExp(`^${P}/issues/\\d{1,9}/notes$`)), '-f', field('body', txt(60_000))],
  ['api', '-X', 'POST', re(new RegExp(`^${P}/issues$`)), '-f', field('title', txt(300)), '-f', field('description', txt(60_000)), '-f', field('labels', txt(500))],
]
const caps: Caps = { create: true, edit: true, comment: true, labels: true, assignees: true, linkedPullRequests: true, events: true, search: false, mentions: false }
const STATES: IssueState[] = [{ category: 'open', name: 'Open' }, { category: 'closed', name: 'Closed', closeReason: 'completed' }]
const glab = (c: Conn) => cliFor('glab', SHAPES, c.scope.host && c.scope.host !== 'gitlab.com' ? { GITLAB_HOST: c.scope.host } : {})
const host = (c: Conn): string => c.scope.host ?? 'gitlab.com'
const proj = (c: Conn): string => { if (!/^[\w.-]+(\/[\w.-]+){1,8}$/.test(c.scope.scope)) throw new IssueError(`"${c.scope.scope}" is not a GitLab project path`, 400); return encodeURIComponent(c.scope.scope) }
const keyOf = (k: string): string => { if (!/^\d{1,9}$/.test(k)) throw new IssueError('Not an issue number', 400); return k }
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const json = <T>(s: string): T => { try { return JSON.parse(s) as T } catch { throw new IssueError('glab answered with something that is not JSON') } }
const actor = (u: J | null | undefined): Actor | null => (u?.username ? { login: String(u.username), ...(u.name ? { name: String(u.name) } : {}) } : null)
const who = async (c: Conn): Promise<string> => String(json<J>(await glab(c)(['api', 'user'])).username ?? '')

function summary(j: J, c: Conn): IssueSummary {
  const closed = j.state === 'closed'
  return {
    tracker: 'gitlab', host: host(c), scope: c.scope.scope, key: String(j.iid), displayKey: `#${j.iid}`, title: String(j.title ?? ''), url: String(j.web_url ?? ''),
    author: actor(j.author), createdAt: String(j.created_at ?? ''), updatedAt: String(j.updated_at ?? j.created_at ?? ''), closedAt: closed ? String(j.closed_at ?? '') || null : null,
    state: closed ? { category: 'closed', name: 'Closed', closeReason: 'completed' } : { category: 'open', name: 'Open' },
    assignees: (j.assignees ?? []).map(actor).filter((a: Actor | null): a is Actor => !!a), labels: (j.labels ?? []).map((n: unknown) => ({ name: String(n) })), commentCount: Number(j.user_notes_count) || 0,
  }
}
/** System notes read like "added ~bug label", "closed", "assigned to @x": mapped to events. */
export function eventOf(n: J): IssueEvent | undefined {
  const t = String(n.body ?? ''), base = { id: String(n.id), actor: actor(n.author), createdAt: String(n.created_at ?? '') }
  if (/^closed\b/.test(t)) return { ...base, kind: 'closed', detail: null }
  if (/^reopened\b/.test(t)) return { ...base, kind: 'reopened', detail: null }
  let m = /^added (.+?) label/.exec(t); if (m) return { ...base, kind: 'labeled', detail: m[1]!.replace(/~/g, '') }
  m = /^removed (.+?) label/.exec(t); if (m) return { ...base, kind: 'unlabeled', detail: m[1]!.replace(/~/g, '') }
  m = /^assigned to (.+)$/.exec(t); if (m) return { ...base, kind: 'assigned', detail: m[1]!.replace(/@/g, '') }
  m = /^unassigned (.+)$/.exec(t); if (m) return { ...base, kind: 'unassigned', detail: m[1]!.replace(/@/g, '') }
  m = /^changed title from .+ to \*\*(.+)\*\*$/.exec(t); if (m) return { ...base, kind: 'renamed', detail: m[1]! }
  m = /^mentioned in (.+)$/.exec(t); if (m) return { ...base, kind: 'referenced', detail: m[1]! }
}
const prOf = (m: J, closes: boolean): LinkedPr => ({ repository: String(m.references?.full ?? '').replace(/!\d+$/, '') || String(m.web_url ?? ''), number: Number(m.iid), title: String(m.title ?? ''), url: String(m.web_url ?? ''), state: m.state === 'merged' ? 'merged' : m.state === 'closed' ? 'closed' : 'open', isDraft: !!(m.draft ?? m.work_in_progress), closesIssue: closes })

export const gitlab: Tracker = {
  kind: 'gitlab', caps,
  async list(c, q): Promise<IssueSummary[]> {
    const mine = q.involvement === 'all' ? '' : q.involvement === 'mentioned' ? '' : `&${q.involvement === 'assigned' ? 'assignee_username' : 'author_username'}=${encodeURIComponent(await who(c))}`
    if (q.involvement === 'mentioned') return []
    const lab = q.label ? `&labels=${encodeURIComponent(q.label)}` : ''
    const st = q.state === 'open' ? 'opened' : q.state
    return json<J[]>(await glab(c)(['api', `projects/${proj(c)}/issues?state=${st}&per_page=100&order_by=${q.sort === 'created' ? 'created_at' : 'updated_at'}&sort=desc${mine}${lab}`], undefined, 30_000)).map((j) => summary(j, c))
  },
  async detail(c, key): Promise<IssueDetail> {
    const base = `projects/${proj(c)}/issues/${keyOf(key)}`, cli = glab(c)
    const [issue, notes, rel, closed, me] = await Promise.all([cli(['api', base]), cli(['api', `${base}/notes?per_page=100&sort=asc`]), cli(['api', `${base}/related_merge_requests`]).catch(() => '[]'), cli(['api', `${base}/closed_by`]).catch(() => '[]'), who(c).catch(() => '')])
    const j = json<J>(issue), ns = json<J[]>(notes)
    const closers = new Set(json<J[]>(closed).map((m) => m.iid))
    const comments: IssueComment[] = ns.filter((n) => !n.system).map((n) => ({ id: String(n.id), author: actor(n.author), body: String(n.body ?? ''), createdAt: String(n.created_at ?? ''), url: null }))
    return { ...summary(j, c), body: String(j.description ?? ''), caps, states: STATES, viewer: me || null, comments, events: ns.filter((n) => n.system).map(eventOf).filter((e): e is IssueEvent => !!e), linkedPullRequests: json<J[]>(rel).map((m) => prOf(m, closers.has(m.iid))) }
  },
  async update(c, key, p: Patch) {
    const base = `projects/${proj(c)}/issues/${keyOf(key)}`, cli = glab(c)
    const put = (f: string): Promise<string> => cli(['api', '-X', 'PUT', base, '-f', f])
    if (p.title !== undefined) await put(`title=${p.title}`)
    if (p.body !== undefined) await put(`description=${p.body}`)
    if (p.addLabels?.length) await put(`add_labels=${p.addLabels.join(',')}`)
    if (p.removeLabels?.length) await put(`remove_labels=${p.removeLabels.join(',')}`)
    if (p.addAssignees?.length || p.removeAssignees?.length) {
      const now = new Map((json<J>(await cli(['api', base])).assignees as J[] ?? []).map((a) => [String(a.username), Number(a.id)]))
      for (const u of p.removeAssignees ?? []) now.delete(u)
      for (const u of p.addAssignees ?? []) { const f = json<J[]>(await cli(['api', `users?username=${u}`]))[0]; if (!f) throw new IssueError(`No GitLab user ${u}`, 400); now.set(u, Number(f.id)) }
      await put(`assignee_ids=${[...now.values()].join(',') || '0'}`)
    }
    if (p.state === 'Open') await put('state_event=reopen')
    else if (p.state === 'Closed') await put('state_event=close')
    else if (p.state) throw new IssueError(`GitLab has no state "${p.state}"`, 400)
  },
  async comment(c, key, body) { await glab(c)(['api', '-X', 'POST', `projects/${proj(c)}/issues/${keyOf(key)}/notes`, '-f', `body=${body}`]) },
  async create(c, n) {
    const j = json<J>(await glab(c)(['api', '-X', 'POST', `projects/${proj(c)}/issues`, '-f', `title=${n.title}`, '-f', `description=${n.body ?? ''}`, '-f', `labels=${(n.labels ?? []).join(',')}`]))
    return gitlab.detail(c, String(j.iid))
  },
  async options(c): Promise<Options> {
    const cli = glab(c), p = `projects/${proj(c)}`
    const [l, m] = await Promise.all([cli(['api', `${p}/labels?per_page=100`]).catch(() => '[]'), cli(['api', `${p}/members/all?per_page=100`]).catch(() => '[]')])
    return { labels: json<J[]>(l).map((x) => ({ name: String(x.name), ...(x.color ? { color: String(x.color).replace(/^#/, '') } : {}) })), people: json<J[]>(m).map((x) => String(x.username)) }
  },
  viewer: who,
}
