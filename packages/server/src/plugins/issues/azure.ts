// Azure DevOps work items through `az boards` (the azure-devops extension). Scope is `organization/project`. Unverified against a real account.
import { cliFor, type Pat } from '../claude-code/forge/cli.js'
import { IssueError, type Actor, type Caps, type Conn, type IssueComment, type IssueDetail, type IssueState, type IssueSummary, type LinkedPr, type Options, type Patch, type Tracker } from './types.js'

const re = (r: RegExp): Pat => (a) => r.test(a)
// az expands a value that starts with @ into a file's contents, so no free text may start with one.
const free = (max: number): Pat => (a) => a.length > 0 && a.length <= max && !a.startsWith('@') && !a.includes('\0')
const org: Pat = re(/^https:\/\/dev\.azure\.com\/[\w.-]{1,60}$/), proj: Pat = re(/^[\w][\w .-]{0,63}$/), id: Pat = re(/^\d{1,9}$/)
const OUT: Pat[] = ['-o', 'json']
export const SHAPES: Pat[][] = [
  ['boards', 'query', '--wiql', (a) => a.startsWith('SELECT ') && a.length < 2_000 && !a.includes('\0'), '--org', org, '--project', proj, ...OUT],
  ['boards', 'work-item', 'show', '--id', id, '--expand', 'relations', '--org', org, ...OUT],
  ['devops', 'invoke', '--area', 'wit', '--resource', 'comments', '--route-parameters', re(/^project=[\w][\w .-]{0,63} workItemId=\d{1,9}$/), '--api-version', '7.1-preview', '--org', org, ...OUT],
  ['boards', 'work-item', 'create', '--title', free(300), '--type', re(/^[\w ]{1,40}$/), '--description', (a) => a.length <= 60_000 && !a.startsWith('@'), '--org', org, '--project', proj, ...OUT],
  ...['--title', '--description', '--discussion', '--state', '--assigned-to'].map((f): Pat[] => ['boards', 'work-item', 'update', '--id', id, f, f === '--description' || f === '--discussion' ? free(60_000) : f === '--assigned-to' ? (a: string) => a.length <= 300 && !a.startsWith('@') : free(300), '--org', org, ...OUT]),
  ['boards', 'work-item', 'update', '--id', id, '--fields', re(/^System\.Tags=[^@\0][^\0]{0,1000}$|^System\.Tags=$/), '--org', org, ...OUT],
  ['devops', 'user', 'show', '--user', 'me', '--org', org, ...OUT],
]
const caps: Caps = { create: true, edit: true, comment: true, labels: true, assignees: true, linkedPullRequests: true, events: false, search: false, mentions: false }
const CLOSED = /^(closed|done|resolved|removed|completed)$/i
const FALLBACK = ['New', 'To Do', 'Active', 'Doing', 'Committed', 'Resolved', 'Done', 'Closed']
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const az = (): ReturnType<typeof cliFor> => cliFor('az', SHAPES, {})
const parts = (c: Conn): { org: string; project: string; url: string } => {
  const m = /^([\w.-]{1,60})\/([\w][\w .-]{0,63})$/.exec(c.scope.scope)
  if (!m) throw new IssueError(`"${c.scope.scope}" is not organization/project`, 400)
  return { org: m[1]!, project: m[2]!, url: `https://dev.azure.com/${m[1]}` }
}
const keyOf = (k: string): string => { if (!/^\d{1,9}$/.test(k)) throw new IssueError('Not a work item id', 400); return k }
const json = <T>(s: string): T => { try { return JSON.parse(s) as T } catch { throw new IssueError('az answered with something that is not JSON') } }
const actor = (u: J | string | null | undefined): Actor | null => { if (!u) return null; if (typeof u === 'string') return { login: u }; const l = String(u.uniqueName ?? u.displayName ?? ''); return l ? { login: l, ...(u.displayName ? { name: String(u.displayName) } : {}) } : null }
const stateOf = (n: string): IssueState => (CLOSED.test(n) ? { category: 'closed', name: n, closeReason: 'completed' } : { category: 'open', name: n })

function summary(w: J, c: Conn): IssueSummary {
  const f: J = w.fields ?? {}, { org: o, project } = parts(c), n = Number(w.id)
  const st = stateOf(String(f['System.State'] ?? 'New'))
  return {
    tracker: 'azure', host: 'dev.azure.com', scope: c.scope.scope, key: String(n), displayKey: `#${n}`, title: String(f['System.Title'] ?? ''), url: `https://dev.azure.com/${o}/${encodeURIComponent(project)}/_workitems/edit/${n}`,
    author: actor(f['System.CreatedBy']), createdAt: String(f['System.CreatedDate'] ?? ''), updatedAt: String(f['System.ChangedDate'] ?? f['System.CreatedDate'] ?? ''), closedAt: st.category === 'closed' ? String(f['Microsoft.VSTS.Common.ClosedDate'] ?? f['System.ChangedDate'] ?? '') || null : null,
    state: st, assignees: [actor(f['System.AssignedTo'])].filter((a): a is Actor => !!a),
    labels: String(f['System.Tags'] ?? '').split(';').map((t) => t.trim()).filter(Boolean).map((name) => ({ name })), commentCount: Number(f['System.CommentCount']) || 0,
  }
}
const wiql = (project: string, q: { state: string; involvement: string; q?: string; sort: string; label?: string }): string => {
  const esc = (s: string): string => s.replace(/'/g, "''")
  const where = [`[System.TeamProject] = '${esc(project)}'`]
  if (q.state === 'open') where.push("[System.State] NOT IN ('Closed','Done','Resolved','Removed','Completed')")
  if (q.state === 'closed') where.push("[System.State] IN ('Closed','Done','Resolved','Removed','Completed')")
  if (q.involvement === 'assigned') where.push('[System.AssignedTo] = @Me')
  if (q.involvement === 'authored') where.push('[System.CreatedBy] = @Me')
  if (q.label) where.push(`[System.Tags] CONTAINS '${esc(q.label)}'`)
  if (q.q) where.push(`[System.Title] CONTAINS '${esc(q.q)}'`)
  return `SELECT [System.Id],[System.Title],[System.State],[System.CreatedBy],[System.AssignedTo],[System.Tags],[System.CreatedDate],[System.ChangedDate] FROM WorkItems WHERE ${where.join(' AND ')} ORDER BY [System.${q.sort === 'created' ? 'CreatedDate' : 'ChangedDate'}] DESC`
}

export const azure: Tracker = {
  kind: 'azure', caps,
  async list(c, q): Promise<IssueSummary[]> {
    if (q.involvement === 'mentioned') return []
    const { url, project } = parts(c)
    const ids = json<J[]>(await az()(['boards', 'query', '--wiql', wiql(project, q), '--org', url, '--project', project, '-o', 'json'], undefined, 30_000)).slice(0, 100)
    return ids.map((w) => summary(w, c))
  },
  async detail(c, key): Promise<IssueDetail> {
    const { url, project } = parts(c), k = keyOf(key), cli = az()
    const [w, cm] = await Promise.all([
      cli(['boards', 'work-item', 'show', '--id', k, '--expand', 'relations', '--org', url, '-o', 'json']),
      cli(['devops', 'invoke', '--area', 'wit', '--resource', 'comments', '--route-parameters', `project=${project} workItemId=${k}`, '--api-version', '7.1-preview', '--org', url, '-o', 'json']).catch(() => '{}'),
    ])
    const j = json<J>(w), f: J = j.fields ?? {}
    const prs: LinkedPr[] = ((j.relations ?? []) as J[]).filter((r) => /PullRequestId/.test(String(r.url))).map((r) => ({ repository: project, number: Number(String(r.url).split('%2F').pop()) || 0, title: String(r.attributes?.name ?? 'Pull request'), url: String(r.url), state: 'open' as const, isDraft: false, closesIssue: false }))
    const comments: IssueComment[] = ((json<J>(cm).comments ?? []) as J[]).map((x) => ({ id: String(x.id), author: actor(x.createdBy), body: String(x.text ?? '').replace(/<[^>]+>/g, ''), createdAt: String(x.createdDate ?? ''), url: null }))
    const cur = String(f['System.State'] ?? 'New')
    const names = [...new Set([...FALLBACK, cur])]
    return { ...summary(j, c), commentCount: comments.length, body: String(f['System.Description'] ?? '').replace(/<[^>]+>/g, ''), caps, states: names.map(stateOf), viewer: null, comments, events: [], linkedPullRequests: prs }
  },
  async update(c, key, p: Patch) {
    const { url } = parts(c), k = keyOf(key), cli = az()
    const up = (flag: string, v: string): Promise<string> => cli(['boards', 'work-item', 'update', '--id', k, flag, v, '--org', url, '-o', 'json'])
    if (p.title !== undefined) await up('--title', p.title)
    if (p.body !== undefined) await up('--description', p.body)
    if (p.state) await up('--state', p.state)
    if (p.addAssignees?.[0]) await up('--assigned-to', p.addAssignees[0])
    else if (p.removeAssignees?.length) await up('--assigned-to', '')
    if (p.addLabels?.length || p.removeLabels?.length) {
      const now = String(json<J>(await cli(['boards', 'work-item', 'show', '--id', k, '--expand', 'relations', '--org', url, '-o', 'json'])).fields?.['System.Tags'] ?? '').split(';').map((t: string) => t.trim()).filter(Boolean)
      const next = [...new Set([...now.filter((t: string) => !(p.removeLabels ?? []).includes(t)), ...(p.addLabels ?? [])])]
      await cli(['boards', 'work-item', 'update', '--id', k, '--fields', `System.Tags=${next.join('; ')}`, '--org', url, '-o', 'json'])
    }
  },
  async comment(c, key, body) { await az()(['boards', 'work-item', 'update', '--id', keyOf(key), '--discussion', body, '--org', parts(c).url, '-o', 'json']) },
  async create(c, n) {
    const { url, project } = parts(c)
    const j = json<J>(await az()(['boards', 'work-item', 'create', '--title', n.title, '--type', 'Issue', '--description', n.body ?? '', '--org', url, '--project', project, '-o', 'json']))
    return azure.detail(c, String(j.id))
  },
  async options(): Promise<Options> { return { labels: [], people: [] } },
  async viewer(c) { return String(json<J>(await az()(['devops', 'user', 'show', '--user', 'me', '--org', parts(c).url, '-o', 'json'])).displayName ?? 'signed in') },
}
