// Jira Cloud through its REST API (site, account email and API token; the scope is a project key). Unverified against a real site.
import { call } from './net.js'
import { IssueError, type Actor, type Caps, type Conn, type IssueComment, type IssueDetail, type IssueEvent, type IssueState, type IssueSummary, type ListQuery, type Options, type Patch, type Tracker } from './types.js'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const caps: Caps = { create: true, edit: true, comment: true, labels: true, assignees: true, linkedPullRequests: false, events: true, search: true, mentions: false, internalComments: true }
export const SITE = /^[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$/i
const PROJECT = /^[A-Z][A-Z0-9_]{1,19}$/, KEY = /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/
const FIELDS = 'summary,status,creator,reporter,assignee,labels,created,updated,resolutiondate,comment'

/** Atlassian Document Format to plain text (paragraphs, lists, code, mentions and links survive as text). */
export function adfText(n: J | string | null | undefined): string {
  if (!n) return ''
  if (typeof n === 'string') return n
  const kids = (): string => ((n.content ?? []) as J[]).map(adfText).join('')
  switch (n.type) {
    case 'text': return String(n.text ?? '')
    case 'hardBreak': return '\n'
    case 'mention': return String(n.attrs?.text ?? '@user')
    case 'emoji': return String(n.attrs?.text ?? n.attrs?.shortName ?? '')
    case 'inlineCard': return String(n.attrs?.url ?? '')
    case 'paragraph': case 'heading': return `${kids()}\n\n`
    case 'codeBlock': return `\`\`\`\n${kids()}\n\`\`\`\n\n`
    case 'listItem': return `- ${kids().trim()}\n`
    case 'rule': return '---\n\n'
    default: return kids()
  }
}
/** Plain text to ADF: blank lines separate paragraphs, single newlines become line breaks. */
export function textAdf(t: string): J {
  const paras = t.replace(/\r\n/g, '\n').split(/\n{2,}/).filter((p) => p.trim())
  return { type: 'doc', version: 1, content: (paras.length ? paras : ['']).map((p) => ({ type: 'paragraph', content: p ? p.split('\n').flatMap((l, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(l ? [{ type: 'text', text: l }] : [])]) : [] })) }
}

const base = (c: Conn): string => { const s = c.account?.site ?? ''; if (!SITE.test(s)) throw new IssueError('The Jira site must be like yourteam.atlassian.net', 400); return `https://${s.toLowerCase()}/rest/api/3` }
const proj = (c: Conn): string => { if (!PROJECT.test(c.scope.scope)) throw new IssueError(`"${c.scope.scope}" is not a Jira project key`, 400); return c.scope.scope }
const key = (k: string): string => { if (!KEY.test(k)) throw new IssueError('Not a Jira issue key like ABC-12', 400); return k }
async function jira<T = J>(c: Conn, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (!c.token || !c.account?.email) throw new IssueError('Jira has no saved sign-in. Add the email and API token in Settings.', 401)
  return call<T>(`${base(c)}${path}`, { method: init.method ?? 'GET', headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${c.account.email}:${c.token}`).toString('base64')}` }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) }, 'Jira')
}
const actor = (u: J | null | undefined): Actor | null => (u ? { login: String(u.emailAddress ?? u.displayName ?? u.accountId ?? ''), name: String(u.displayName ?? '') || undefined } as Actor : null)
const stateOf = (s: J): IssueState => (s?.statusCategory?.key === 'done' ? { category: 'closed', name: String(s.name), closeReason: 'completed' } : { category: 'open', name: String(s?.name ?? 'To Do') })

function summary(i: J, c: Conn): IssueSummary {
  const f: J = i.fields ?? {}, st = stateOf(f.status)
  return {
    tracker: 'jira', host: String(c.account?.site ?? ''), scope: c.scope.scope, key: String(i.key), displayKey: String(i.key), title: String(f.summary ?? ''), url: `https://${c.account?.site}/browse/${i.key}`,
    author: actor(f.creator ?? f.reporter), createdAt: String(f.created ?? ''), updatedAt: String(f.updated ?? f.created ?? ''), closedAt: st.category === 'closed' ? String(f.resolutiondate ?? f.updated ?? '') || null : null,
    state: st, assignees: f.assignee ? [actor(f.assignee)!] : [], labels: ((f.labels ?? []) as string[]).map((name) => ({ name })), commentCount: Number(f.comment?.total) || 0, ...(c.account ? { accountId: c.account.id } : {}),
  }
}
export const jql = (project: string, q: ListQuery): string => {
  const esc = (s: string): string => s.replace(/["\\]/g, '')
  const w = [`project = "${project}"`]
  if (q.state === 'open') w.push('statusCategory != Done')
  if (q.state === 'closed') w.push('statusCategory = Done')
  if (q.involvement === 'assigned') w.push('assignee = currentUser()')
  if (q.involvement === 'authored') w.push('reporter = currentUser()')
  if (q.label) w.push(`labels = "${esc(q.label)}"`)
  if (q.q) w.push(`summary ~ "${esc(q.q)}"`)
  return `${w.join(' AND ')} ORDER BY ${q.sort === 'created' ? 'created' : 'updated'} DESC`
}

export const jiraTracker: Tracker = {
  kind: 'jira', caps,
  async list(c, q): Promise<IssueSummary[]> {
    if (q.involvement === 'mentioned') return []
    const r = await jira(c, `/search/jql?jql=${encodeURIComponent(jql(proj(c), q))}&fields=${FIELDS}&maxResults=100`)
    return ((r.issues ?? []) as J[]).map((i) => summary(i, c))
  },
  async detail(c, k): Promise<IssueDetail> {
    const kk = key(k)
    const [i, tr, me] = await Promise.all([jira(c, `/issue/${kk}?fields=${FIELDS},description,project&expand=changelog`), jira(c, `/issue/${kk}/transitions`).catch(() => ({ transitions: [] })), jira(c, '/myself').catch(() => ({} as J))])
    const f: J = i.fields ?? {}
    const cs = (f.comment?.comments ?? []) as J[]
    const comments: IssueComment[] = cs.map((x) => ({ id: String(x.id), author: actor(x.author), body: adfText(x.body).trim(), createdAt: String(x.created ?? ''), url: null, ...(x.jsdPublic === false ? { internal: true } : {}) }))
    const events: IssueEvent[] = []
    for (const h of ((i.changelog?.histories ?? []) as J[])) for (const it of (h.items ?? []) as J[]) {
      const base = { id: `${h.id}:${it.field}`, actor: actor(h.author), createdAt: String(h.created ?? '') }
      if (it.field === 'status') events.push({ ...base, kind: 'state-changed', detail: String(it.toString ?? '') })
      else if (it.field === 'assignee') events.push({ ...base, kind: it.to ? 'assigned' : 'unassigned', detail: String(it.toString ?? it.fromString ?? '') || null })
      else if (it.field === 'summary') events.push({ ...base, kind: 'renamed', detail: String(it.toString ?? '') })
      else if (it.field === 'labels') events.push({ ...base, kind: 'labeled', detail: String(it.toString ?? '') || null })
    }
    const cur = stateOf(f.status)
    const states = [cur, ...((tr.transitions ?? []) as J[]).map((t) => stateOf(t.to))].filter((s, n, a) => a.findIndex((x) => x.name === s.name) === n)
    const jsm = f.project?.projectTypeKey === 'service_desk' || cs.some((x) => typeof x.jsdPublic === 'boolean')
    return { ...summary(i, c), body: adfText(f.description).trim(), caps, states, viewer: String(me.emailAddress ?? me.displayName ?? '') || null, comments, events, linkedPullRequests: [], ...(jsm ? { commentAudiences: true } : {}) }
  },
  async update(c, k, p: Patch) {
    const kk = key(k)
    const fields: J = {}, upd: J = {}
    if (p.title !== undefined) fields.summary = p.title
    if (p.body !== undefined) fields.description = textAdf(p.body)
    if (p.addLabels?.length || p.removeLabels?.length) upd.labels = [...(p.addLabels ?? []).map((add) => ({ add })), ...(p.removeLabels ?? []).map((remove) => ({ remove }))]
    if (Object.keys(fields).length || Object.keys(upd).length) await jira(c, `/issue/${kk}`, { method: 'PUT', body: { ...(Object.keys(fields).length ? { fields } : {}), ...(Object.keys(upd).length ? { update: upd } : {}) } })
    if (p.addAssignees?.[0] || p.removeAssignees?.length) {
      let accountId: string | null = null
      if (p.addAssignees?.[0]) { const u = (await jira<J[]>(c, `/user/assignable/search?issueKey=${kk}&query=${encodeURIComponent(p.addAssignees[0])}&maxResults=5`))[0]; if (!u) throw new IssueError(`No assignable Jira user "${p.addAssignees[0]}"`, 400); accountId = String(u.accountId) }
      await jira(c, `/issue/${kk}/assignee`, { method: 'PUT', body: { accountId } })
    }
    if (p.state) {
      const t = (((await jira(c, `/issue/${kk}/transitions`)).transitions ?? []) as J[]).find((x) => String(x.to?.name).toLowerCase() === p.state!.toLowerCase() || String(x.name).toLowerCase() === p.state!.toLowerCase())
      if (!t) throw new IssueError(`Jira has no transition to "${p.state}" from here`, 400)
      await jira(c, `/issue/${kk}/transitions`, { method: 'POST', body: { transition: { id: t.id } } })
    }
  },
  async comment(c, k, body, audience) {
    await jira(c, `/issue/${key(k)}/comment`, { method: 'POST', body: { body: textAdf(body), ...(audience === 'internal' ? { properties: [{ key: 'sd.public.comment', value: { internal: true } }] } : {}) } })
  },
  async create(c, n) {
    const r = await jira(c, '/issue', { method: 'POST', body: { fields: { project: { key: proj(c) }, summary: n.title, description: textAdf(n.body ?? ''), issuetype: { name: 'Task' }, ...(n.labels?.length ? { labels: n.labels } : {}) } } })
    return jiraTracker.detail(c, String(r.key))
  },
  async options(c): Promise<Options> {
    const [l, p] = await Promise.all([jira(c, '/label?maxResults=100').catch(() => ({ values: [] })), jira<J[]>(c, `/user/assignable/search?project=${proj(c)}&maxResults=50`).catch(() => [])])
    return { labels: ((l.values ?? []) as string[]).map((name) => ({ name })), people: p.map((u) => String(u.displayName)) }
  },
  async viewer(c) { const me = await jira(c, '/myself'); return String(me.displayName ?? me.emailAddress ?? 'signed in') },
}
