// GitHub issues through gh (an allowlist of argv shapes, no shell). Reads use `gh api` REST, writes use `gh issue`.
import { cliFor, type Pat } from '../claude-code/forge/cli.js'
import { commentOf, REACTIONS, reactionsOf, summaryOf, timelineOf } from './rest.js'
import { IssueError, type Caps, type Conn, type IssueDetail, type IssueState, type IssueSummary, type ListQuery, type Options, type Patch, type Tracker } from './types.js'

export const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/
const re = (r: RegExp): Pat => (a) => r.test(a)
const text = (max: number): Pat => (a) => a.length > 0 && a.length <= max && !a.includes('\0')
const num = re(/^\d{1,9}$/), repo = re(REPO), name = re(/^[\w .:/-]{1,50}$/), login = re(/^[\w][\w-]{0,38}$/)
const R = '[\\w.-]+/[\\w.-]+'
const labels = (n: number): Pat[][] => Array.from({ length: n + 1 }, (_, i) => Array.from({ length: i }, () => ['--label', name]).flat() as Pat[])
export const SHAPES: Pat[][] = [
  ['api', 'user'],
  ['api', re(new RegExp(`^repos/${R}/issues\\?state=(open|closed|all)&per_page=100&sort=(updated|created)&direction=desc(&(assignee|creator|mentioned|labels)=[\\w%.,:@ -]{1,200})*$`))],
  ['api', re(new RegExp(`^repos/${R}/issues/\\d{1,9}$`))],
  ['api', re(new RegExp(`^repos/${R}/issues/\\d{1,9}/(comments|timeline)\\?per_page=100$`))],
  ['api', re(new RegExp(`^repos/${R}/(labels|assignees)\\?per_page=100$`))],
  ['api', re(new RegExp(`^repos/${R}/issues/(\\d{1,9}|comments/\\d{1,15})/reactions\\?per_page=100$`))],
  ['api', '-X', 'POST', re(new RegExp(`^repos/${R}/issues/(\\d{1,9}|comments/\\d{1,15})/reactions$`)), '-f', (a) => a.startsWith('content=') && REACTIONS.includes(a.slice(8))],
  ['api', '-X', 'DELETE', re(new RegExp(`^repos/${R}/issues/(\\d{1,9}|comments/\\d{1,15})/reactions/\\d{1,15}$`))],
  ['issue', 'close', num, '-R', repo], ['issue', 'close', num, '-R', repo, '--reason', (a) => a === 'completed' || a === 'not planned'], ['issue', 'reopen', num, '-R', repo],
  ['issue', 'comment', num, '-R', repo, '--body', text(60_000)],
  ...labels(5).map((l): Pat[] => ['issue', 'create', '-R', repo, '--title', text(300), '--body', (a) => a.length <= 60_000, ...l]),
  ['issue', 'edit', num, '-R', repo, '--title', text(300)], ['issue', 'edit', num, '-R', repo, '--body', (a) => a.length <= 60_000],
  ...['--add-label', '--remove-label'].map((f): Pat[] => ['issue', 'edit', num, '-R', repo, f, name]),
  ...['--add-assignee', '--remove-assignee'].map((f): Pat[] => ['issue', 'edit', num, '-R', repo, f, login]),
]
const caps: Caps = { create: true, edit: true, comment: true, labels: true, assignees: true, linkedPullRequests: true, events: true, search: false, mentions: true, reactions: true }
const STATES: IssueState[] = [{ category: 'open', name: 'Open' }, { category: 'closed', name: 'Closed', closeReason: 'completed' }, { category: 'closed', name: 'Closed as not planned', closeReason: 'not planned' }]
const gh = (c: Conn) => cliFor('gh', SHAPES, { GH_PROMPT_DISABLED: '1', ...(c.scope.host && c.scope.host !== 'github.com' ? { GH_HOST: c.scope.host } : {}) })
const host = (c: Conn): string => c.scope.host ?? 'github.com'
const repoOf = (c: Conn): string => { if (!REPO.test(c.scope.scope)) throw new IssueError(`"${c.scope.scope}" is not owner/repo`, 400); return c.scope.scope }
const keyOf = (k: string): string => { if (!/^\d{1,9}$/.test(k)) throw new IssueError('Not an issue number', 400); return k }
const json = <T>(s: string): T => { try { return JSON.parse(s) as T } catch { throw new IssueError('gh answered with something that is not JSON') } }
const who = async (c: Conn): Promise<string> => String(json<{ login?: string }>(await gh(c)(['api', 'user'])).login ?? '')

export const github: Tracker = {
  kind: 'github', caps,
  async list(c, q: ListQuery): Promise<IssueSummary[]> {
    const mine = q.involvement === 'all' ? '' : `&${{ assigned: 'assignee', authored: 'creator', mentioned: 'mentioned' }[q.involvement]}=${encodeURIComponent(await who(c))}`
    const lab = q.label ? `&labels=${encodeURIComponent(q.label)}` : ''
    const rows = json<unknown[]>(await gh(c)(['api', `repos/${repoOf(c)}/issues?state=${q.state}&per_page=100&sort=${q.sort}&direction=desc${mine}${lab}`], undefined, 30_000))
    return rows.map((j) => summaryOf(j as never, 'github', c.scope.scope, host(c))).filter((s): s is IssueSummary => !!s)
  },
  async detail(c, key): Promise<IssueDetail> {
    const r = repoOf(c), k = keyOf(key), cli = gh(c)
    const [issue, comments, timeline, me] = await Promise.all([
      cli(['api', `repos/${r}/issues/${k}`]), cli(['api', `repos/${r}/issues/${k}/comments?per_page=100`]), cli(['api', `repos/${r}/issues/${k}/timeline?per_page=100`]).catch(() => '[]'), who(c).catch(() => ''),
    ])
    const j = json<Record<string, unknown>>(issue)
    const s = summaryOf(j as never, 'github', r, host(c))
    if (!s) throw new IssueError('That is a pull request, not an issue', 404)
    const t = timelineOf(json<unknown[]>(timeline) as never)
    return { ...s, body: String(j.body ?? ''), reactions: reactionsOf(j.reactions), caps, states: STATES, viewer: me || null, comments: json<unknown[]>(comments).map((x) => commentOf(x as never)), events: t.events, linkedPullRequests: t.prs }
  },
  async update(c, key, p: Patch) {
    const r = repoOf(c), k = keyOf(key), cli = gh(c), by = ['-R', r]
    if (p.title !== undefined) await cli(['issue', 'edit', k, ...by, '--title', p.title])
    if (p.body !== undefined) await cli(['issue', 'edit', k, ...by, '--body', p.body])
    for (const l of p.addLabels ?? []) await cli(['issue', 'edit', k, ...by, '--add-label', l])
    for (const l of p.removeLabels ?? []) await cli(['issue', 'edit', k, ...by, '--remove-label', l])
    for (const a of p.addAssignees ?? []) await cli(['issue', 'edit', k, ...by, '--add-assignee', a])
    for (const a of p.removeAssignees ?? []) await cli(['issue', 'edit', k, ...by, '--remove-assignee', a])
    if (p.state === 'Open') await cli(['issue', 'reopen', k, ...by])
    else if (p.state === 'Closed') await cli(['issue', 'close', k, ...by, '--reason', 'completed'])
    else if (p.state === 'Closed as not planned') await cli(['issue', 'close', k, ...by, '--reason', 'not planned'])
    else if (p.state) throw new IssueError(`GitHub has no state "${p.state}"`, 400)
  },
  async comment(c, key, body) { await gh(c)(['issue', 'comment', keyOf(key), '-R', repoOf(c), '--body', body]) },
  async create(c, n) {
    const out = (await gh(c)(['issue', 'create', '-R', repoOf(c), '--title', n.title, '--body', n.body ?? '', ...(n.labels ?? []).slice(0, 5).flatMap((l) => ['--label', l])])).trim()
    const k = /\/issues\/(\d{1,9})\s*$/.exec(out)?.[1]
    if (!k) throw new IssueError('gh did not say which issue it filed')
    return (await github.detail(c, k))
  },
  async options(c): Promise<Options> {
    const cli = gh(c), r = repoOf(c)
    const [l, p] = await Promise.all([cli(['api', `repos/${r}/labels?per_page=100`]).catch(() => '[]'), cli(['api', `repos/${r}/assignees?per_page=100`]).catch(() => '[]')])
    return { labels: json<{ name: string; color?: string }[]>(l).map((x) => ({ name: x.name, ...(x.color ? { color: x.color } : {}) })), people: json<{ login: string }[]>(p).map((x) => x.login) }
  },
  async react(c, key, commentId, content, on) {
    const base = `repos/${repoOf(c)}/issues/${commentId ? `comments/${commentId}` : keyOf(key)}/reactions`
    if (commentId !== undefined && !/^\d{1,15}$/.test(commentId)) throw new IssueError('Not a comment id', 400)
    if (!REACTIONS.includes(content)) throw new IssueError(`GitHub has no reaction "${content}"`, 400)
    const cli = gh(c)
    if (on) { await cli(['api', '-X', 'POST', base, '-f', `content=${content}`]); return }
    const me = await who(c)
    const mine = json<{ id: number; content: string; user?: { login?: string } }[]>(await cli(['api', `${base}?per_page=100`])).find((r) => r.content === content && r.user?.login === me)
    if (mine) await cli(['api', '-X', 'DELETE', `${base}/${mine.id}`])
  },
  viewer: who,
}
