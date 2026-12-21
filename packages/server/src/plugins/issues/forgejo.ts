// Forgejo and Gitea issues through `tea api` (their REST JSON matches GitHub's closely). Unverified against a real instance.
import { cliFor, type Pat } from '../claude-code/forge/cli.js'
import { REPO } from './github.js'
import { commentOf, REACTIONS, summaryOf, timelineOf } from './rest.js'
import { IssueError, type Caps, type Conn, type IssueDetail, type IssueState, type IssueSummary, type Options, type Patch, type Tracker } from './types.js'

const re = (r: RegExp): Pat => (a) => r.test(a)
const R = '[\\w.-]+/[\\w.-]+'
const body = (max: number): Pat => (a) => a.length <= max && a.startsWith('{') && !a.includes('\0')
const ep = (tail: string): Pat => re(new RegExp(`^repos/${R}/${tail}$`))
export const SHAPES: Pat[][] = [
  ['api', 'user'],
  ['api', ep('issues\\?state=(open|closed|all)&type=issues&limit=50(&(assigned_by|created_by|mentioned_by|labels)=[\\w%.,:@ -]{1,200})*')],
  ['api', ep('issues/\\d{1,9}')], ['api', ep('issues/\\d{1,9}/(comments|timeline)')], ['api', ep('(labels|assignees)')],
  ['api', '-X', 'PATCH', ep('issues/\\d{1,9}'), '-d', body(200_000)],
  ['api', '-X', 'POST', ep('issues/\\d{1,9}/comments'), '-d', body(80_000)],
  ['api', '-X', 'POST', ep('issues/\\d{1,9}/labels'), '-d', body(2_000)],
  ['api', '-X', 'DELETE', ep('issues/\\d{1,9}/labels/\\d{1,12}')],
  ['api', '-X', 'POST', ep('issues'), '-d', body(80_000)],
  // Reactions (Gitea API): list, add (POST) and remove the caller's own (DELETE with the same body), on the issue or one of its comments. Unverified against a real instance.
  ['api', ep('issues/(\\d{1,9}|comments/\\d{1,15})/reactions')],
  ['api', '-X', 'POST', ep('issues/(\\d{1,9}|comments/\\d{1,15})/reactions'), '-d', (a) => reactionBody(a)],
  ['api', '-X', 'DELETE', ep('issues/(\\d{1,9}|comments/\\d{1,15})/reactions'), '-d', (a) => reactionBody(a)],
]
/** `{"content":"heart"}` and nothing else. */
export const reactionBody = (a: string): boolean => { try { const j = JSON.parse(a) as Record<string, unknown>; return Object.keys(j).length === 1 && typeof j.content === 'string' && REACTIONS.includes(j.content) } catch { return false } }
/** Gitea's reaction list ([{ user, content }]) as counts per reaction. */
export const countReactions = (rows: unknown): { content: string; count: number }[] => {
  const n = new Map<string, number>()
  for (const r of Array.isArray(rows) ? rows : []) { const c = (r as { content?: unknown }).content; if (typeof c === 'string' && REACTIONS.includes(c)) n.set(c, (n.get(c) ?? 0) + 1) }
  return REACTIONS.filter((c) => n.has(c)).map((content) => ({ content, count: n.get(content)! }))
}
const caps: Caps = { create: true, edit: true, comment: true, labels: true, assignees: true, linkedPullRequests: true, events: true, search: false, mentions: true, reactions: true }
const STATES: IssueState[] = [{ category: 'open', name: 'Open' }, { category: 'closed', name: 'Closed', closeReason: 'completed' }]
const tea = (): ReturnType<typeof cliFor> => cliFor('tea', SHAPES, {})
const repoOf = (c: Conn): string => { if (!REPO.test(c.scope.scope)) throw new IssueError(`"${c.scope.scope}" is not owner/repo`, 400); return c.scope.scope }
const keyOf = (k: string): string => { if (!/^\d{1,9}$/.test(k)) throw new IssueError('Not an issue number', 400); return k }
const json = <T>(s: string): T => { try { return JSON.parse(s) as T } catch { throw new IssueError('tea answered with something that is not JSON') } }
const who = async (): Promise<string> => String(json<{ login?: string; username?: string }>(await tea()(['api', 'user'])).login ?? '')
const labelIds = async (r: string): Promise<Map<string, number>> => new Map(json<{ id: number; name: string }[]>(await tea()(['api', `repos/${r}/labels`])).map((l) => [l.name, l.id]))
const host = (c: Conn): string => c.scope.host ?? 'codeberg.org'

export const forgejo: Tracker = {
  kind: 'forgejo', caps,
  async list(c, q): Promise<IssueSummary[]> {
    const mine = q.involvement === 'all' ? '' : `&${{ assigned: 'assigned_by', authored: 'created_by', mentioned: 'mentioned_by' }[q.involvement]}=${encodeURIComponent(await who())}`
    const lab = q.label ? `&labels=${encodeURIComponent(q.label)}` : ''
    const rows = json<unknown[]>(await tea()(['api', `repos/${repoOf(c)}/issues?state=${q.state}&type=issues&limit=50${mine}${lab}`], undefined, 30_000))
    return rows.map((j) => summaryOf(j as never, 'forgejo', c.scope.scope, host(c))).filter((s): s is IssueSummary => !!s)
  },
  async detail(c, key): Promise<IssueDetail> {
    const r = repoOf(c), k = keyOf(key), t = tea()
    const [issue, comments, timeline, me] = await Promise.all([t(['api', `repos/${r}/issues/${k}`]), t(['api', `repos/${r}/issues/${k}/comments`]), t(['api', `repos/${r}/issues/${k}/timeline`]).catch(() => '[]'), who().catch(() => '')])
    const j = json<Record<string, unknown>>(issue)
    const s = summaryOf(j as never, 'forgejo', r, host(c))
    if (!s) throw new IssueError('That is a pull request, not an issue', 404)
    const tl = timelineOf(json<unknown[]>(timeline) as never)
    const soft = async (path: string): Promise<{ content: string; count: number }[]> => { try { return countReactions(JSON.parse(await t(['api', path]))) } catch { return [] } } // a failed read shows no chips, not an error
    const cs = json<unknown[]>(comments).map((x) => commentOf(x as never))
    const mine = await Promise.all([soft(`repos/${r}/issues/${k}/reactions`), ...cs.slice(0, 30).map((x) => soft(`repos/${r}/issues/comments/${x.id}/reactions`))])
    cs.slice(0, 30).forEach((x, i) => { if (mine[i + 1]!.length) x.reactions = mine[i + 1]! })
    return { ...s, body: String(j.body ?? ''), reactions: mine[0]!, caps, states: STATES, viewer: me || null, comments: cs, events: tl.events, linkedPullRequests: tl.prs }
  },
  async update(c, key, p: Patch) {
    const r = repoOf(c), k = keyOf(key), t = tea()
    const patch: Record<string, unknown> = {}
    if (p.title !== undefined) patch.title = p.title
    if (p.body !== undefined) patch.body = p.body
    if (p.state === 'Open') patch.state = 'open'
    else if (p.state === 'Closed') patch.state = 'closed'
    else if (p.state) throw new IssueError(`Forgejo has no state "${p.state}"`, 400)
    if (p.addAssignees?.length || p.removeAssignees?.length) {
      const now = new Set((json<{ assignees?: { login: string }[] }>(await t(['api', `repos/${r}/issues/${k}`])).assignees ?? []).map((a) => a.login))
      for (const a of p.removeAssignees ?? []) now.delete(a)
      for (const a of p.addAssignees ?? []) now.add(a)
      patch.assignees = [...now]
    }
    if (Object.keys(patch).length) await t(['api', '-X', 'PATCH', `repos/${r}/issues/${k}`, '-d', JSON.stringify(patch)])
    if (p.addLabels?.length || p.removeLabels?.length) {
      const ids = await labelIds(r)
      const id = (n: string): number => { const v = ids.get(n); if (!v) throw new IssueError(`No label "${n}" in ${r}`, 400); return v }
      if (p.addLabels?.length) await t(['api', '-X', 'POST', `repos/${r}/issues/${k}/labels`, '-d', JSON.stringify({ labels: p.addLabels.map(id) })])
      for (const n of p.removeLabels ?? []) await t(['api', '-X', 'DELETE', `repos/${r}/issues/${k}/labels/${id(n)}`])
    }
  },
  async comment(c, key, b) { await tea()(['api', '-X', 'POST', `repos/${repoOf(c)}/issues/${keyOf(key)}/comments`, '-d', JSON.stringify({ body: b })]) },
  async create(c, n) {
    const r = repoOf(c)
    const ids = n.labels?.length ? await labelIds(r) : new Map<string, number>()
    const out = json<{ number?: number; index?: number }>(await tea()(['api', '-X', 'POST', `repos/${r}/issues`, '-d', JSON.stringify({ title: n.title, body: n.body ?? '', labels: (n.labels ?? []).map((l) => ids.get(l)).filter((x): x is number => !!x) })]))
    const k = out.number ?? out.index
    if (!k) throw new IssueError('Forgejo did not say which issue it filed')
    return forgejo.detail(c, String(k))
  },
  async options(c): Promise<Options> {
    const r = repoOf(c), t = tea()
    const [l, p] = await Promise.all([t(['api', `repos/${r}/labels`]).catch(() => '[]'), t(['api', `repos/${r}/assignees`]).catch(() => '[]')])
    return { labels: json<{ name: string; color?: string }[]>(l).map((x) => ({ name: x.name, ...(x.color ? { color: x.color } : {}) })), people: json<{ login: string }[]>(p).map((x) => x.login) }
  },
  async react(c, key, commentId, content, on) {
    if (commentId !== undefined && !/^\d{1,15}$/.test(commentId)) throw new IssueError('Not a comment id', 400)
    if (!REACTIONS.includes(content)) throw new IssueError(`Forgejo has no reaction "${content}"`, 400)
    // Gitea removes the caller's own reaction of that content, so no id lookup is needed.
    await tea()(['api', '-X', on ? 'POST' : 'DELETE', `repos/${repoOf(c)}/issues/${commentId ? `comments/${commentId}` : keyOf(key)}/reactions`, '-d', JSON.stringify({ content })])
  },
  viewer: who,
}
