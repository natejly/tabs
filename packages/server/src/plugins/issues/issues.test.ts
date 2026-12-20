import assert from 'node:assert/strict'
import { test } from 'node:test'
import { env as cli } from '../claude-code/forge/cli.js'
import { forgejo } from './forgejo.js'
import { github } from './github.js'
import { gitlab, eventOf } from './gitlab.js'
import { adfText, jiraTracker, jql, textAdf } from './jira.js'
import { linear, linearUrl } from './linear.js'
import { net } from './net.js'
import { refOfUrl } from './service.js'
import type { Conn } from './types.js'

const scope = (tracker: Conn['scope']['tracker'], s: string, extra: Partial<Conn> = {}): Conn => ({ scope: { id: 't', tracker, scope: s }, ...extra })
const fakeExec = (answers: Record<string, string>): string[][] => {
  const calls: string[][] = []
  cli.execFile = async (_f, args) => { calls.push(args); const k = Object.keys(answers).find((x) => args.join(' ').includes(x)); if (k === undefined) throw new Error(`unexpected ${args.join(' ')}`); return { stdout: answers[k]! } }
  return calls
}
const issue = { number: 12, title: 'Crash on save', html_url: 'https://github.com/a/b/issues/12', state: 'open', user: { login: 'ann' }, assignees: [{ login: 'bob' }], labels: [{ name: 'bug', color: 'ff0000' }], comments: 2, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z', body: 'It crashes' }

test('github: lists issues (pull requests dropped), reads detail with timeline, edits through gh issue', async () => {
  const calls = fakeExec({
    'api user': '{"login":"me"}',
    'issues?state=open': JSON.stringify([issue, { ...issue, number: 13, pull_request: {} }]),
    'issues/12/comments': '[{"id":1,"user":{"login":"bob"},"body":"hi","created_at":"2026-01-03T00:00:00Z"}]',
    'issues/12/timeline': JSON.stringify([{ event: 'labeled', id: 5, actor: { login: 'ann' }, label: { name: 'bug' }, created_at: '2026-01-02T00:00:00Z' }, { event: 'cross-referenced', id: 6, source: { issue: { number: 40, title: 'Fix', html_url: 'https://github.com/a/b/pull/40', state: 'open', pull_request: {}, repository_url: 'https://api.github.com/repos/a/b' } } }]),
    'issues/12': JSON.stringify(issue),
    'issue ': '',
  })
  const c = scope('github', 'a/b')
  const l = await github.list(c, { state: 'open', involvement: 'assigned', sort: 'updated' })
  assert.deepEqual(l.map((i) => i.displayKey), ['#12'])
  assert.ok(calls.some((a) => a.join(' ').includes('assignee=me')))
  const d = await github.detail(c, '12')
  assert.equal(d.comments.length, 1); assert.equal(d.events[0]!.kind, 'labeled'); assert.equal(d.linkedPullRequests[0]!.number, 40)
  await github.update(c, '12', { title: 'New', addLabels: ['bug'], state: 'Closed as not planned' })
  const writes = calls.filter((a) => a[0] === 'issue').map((a) => a.slice(0, 2).concat(a.slice(5)).join(' '))
  assert.deepEqual(writes, ['issue edit --title New', 'issue edit --add-label bug', 'issue close --reason not planned'])
})
test('github reactions: add posts, remove deletes only the viewer\'s own', async () => {
  const calls = fakeExec({ 'api user': '{"login":"me"}', 'comments/9/reactions?per_page=100': '[{"id":1,"content":"heart","user":{"login":"bob"}},{"id":2,"content":"heart","user":{"login":"me"}}]', 'reactions': '{}' })
  const c = scope('github', 'a/b')
  await github.react!(c, '12', '9', 'heart', true)
  await github.react!(c, '12', '9', 'heart', false)
  assert.ok(calls.some((a) => a.join(' ') === 'api -X POST repos/a/b/issues/comments/9/reactions -f content=heart'))
  assert.ok(calls.some((a) => a.join(' ') === 'api -X DELETE repos/a/b/issues/comments/9/reactions/2'))
  await assert.rejects(github.react!(c, '12', undefined, 'poop', true))
})
test('github allowlist refuses what it never makes', async () => {
  fakeExec({})
  await assert.rejects(github.update(scope('github', 'a/b'), '12', { addLabels: ['x\0y'] }))
  await assert.rejects(github.detail(scope('github', 'a/b;rm'), '12'))
  await assert.rejects(github.detail(scope('github', 'a/b'), '12 --x'))
})
test('forgejo and gitlab map their REST shapes', async () => {
  fakeExec({ 'api user': '{"login":"me"}', 'issues?state=all': JSON.stringify([{ ...issue, state: 'closed', closed_at: '2026-01-05' }]) })
  const f = await forgejo.list(scope('forgejo', 'a/b'), { state: 'all', involvement: 'all', sort: 'updated' })
  assert.equal(f[0]!.state.category, 'closed')
  fakeExec({ 'issues?state=opened': JSON.stringify([{ iid: 3, title: 'T', web_url: 'https://gitlab.com/g/p/-/issues/3', state: 'opened', author: { username: 'ann' }, assignees: [], labels: ['x'], user_notes_count: 1, created_at: 'a', updated_at: 'b' }]) })
  const g = await gitlab.list(scope('gitlab', 'g/p'), { state: 'open', involvement: 'all', sort: 'updated' })
  assert.deepEqual([g[0]!.key, g[0]!.labels[0]!.name], ['3', 'x'])
  assert.equal(eventOf({ id: 1, body: 'added ~bug label', author: { username: 'a' } })!.detail, 'bug')
  assert.equal(eventOf({ id: 2, body: 'closed' })!.kind, 'closed')
})
test('issue addresses resolve to refs', () => {
  assert.deepEqual(refOfUrl('https://github.com/a/b/issues/9'), { tracker: 'github', host: 'github.com', scope: 'a/b', key: '9' })
  assert.equal(refOfUrl('https://gitlab.com/g/sub/p/-/issues/4')!.scope, 'g/sub/p')
  assert.equal(refOfUrl('https://codeberg.org/a/b/issues/2')!.tracker, 'forgejo')
  assert.deepEqual(refOfUrl('https://acme.atlassian.net/browse/ABC-12'), { tracker: 'jira', host: 'acme.atlassian.net', scope: 'ABC', key: 'ABC-12' })
  assert.deepEqual(refOfUrl('https://dev.azure.com/org/My%20Proj/_workitems/edit/7'), { tracker: 'azure', host: 'dev.azure.com', scope: 'org/My Proj', key: '7' })
  assert.deepEqual(linearUrl('https://linear.app/acme/issue/eng-5/some-slug'), { scope: 'ENG', key: 'ENG-5' })
  assert.equal(refOfUrl('http://github.com/a/b/issues/9'), undefined); assert.equal(refOfUrl('https://evil.test/x'), undefined)
})
test('jira: ADF round trip, JQL, list and a state change through a transition', async () => {
  assert.equal(adfText(textAdf('one\ntwo\n\nthree')).trim(), 'one\ntwo\n\nthree')
  assert.equal(jql('ABC', { state: 'open', involvement: 'assigned', sort: 'created', q: 'a "b"' }), 'project = "ABC" AND statusCategory != Done AND assignee = currentUser() AND summary ~ "a b" ORDER BY created DESC')
  const seen: string[] = []
  net.fetch = async (url, init) => {
    seen.push(`${init.method} ${url.replace('https://acme.atlassian.net/rest/api/3', '')}`)
    const u = String(url)
    const body = u.includes('/transitions') && init.method !== 'POST' ? { transitions: [{ id: '31', name: 'Done', to: { name: 'Done', statusCategory: { key: 'done' } } }] }
      : u.includes('/search/jql') ? { issues: [{ key: 'ABC-1', fields: { summary: 'S', status: { name: 'To Do', statusCategory: { key: 'new' } }, created: 'c', updated: 'u', labels: [] } }] } : {}
    return new Response(JSON.stringify(body), { status: 200 })
  }
  const c: Conn = { scope: { id: 't', tracker: 'jira', scope: 'ABC' }, account: { id: 'a', kind: 'jira', label: 'x', site: 'acme.atlassian.net', email: 'me@x.io', secret: '' }, token: 'tok' }
  assert.equal((await jiraTracker.list(c, { state: 'open', involvement: 'all', sort: 'updated' }))[0]!.displayKey, 'ABC-1')
  await jiraTracker.update(c, 'ABC-1', { state: 'Done' })
  assert.ok(seen.includes('POST /issue/ABC-1/transitions'))
  await assert.rejects(jiraTracker.list({ ...c, account: { ...c.account!, site: 'evil.example.com' } }, { state: 'open', involvement: 'all', sort: 'updated' }), /atlassian\.net/)
})
test('linear: lists a team, moves state by name, never leaks the key into errors', async () => {
  const sent: { query: string; variables: Record<string, any> }[] = [] // eslint-disable-line @typescript-eslint/no-explicit-any
  net.fetch = async (_u, init) => {
    const b = JSON.parse(String(init.body)); sent.push(b)
    const data = b.query.includes('issues(filter') ? { issues: { nodes: [{ identifier: 'ENG-1', title: 'T', url: 'u', createdAt: 'c', updatedAt: 'u', state: { name: 'In Review', type: 'started' }, labels: { nodes: [] } }] } }
      : b.query.includes('issueUpdate') ? { issueUpdate: { success: true } } : { issue: { id: 'uuid', labels: { nodes: [] }, team: { id: 't', states: { nodes: [{ id: 's1', name: 'Done' }] }, labels: { nodes: [] } } } }
    return new Response(JSON.stringify({ data }), { status: 200 })
  }
  const c: Conn = { scope: { id: 't', tracker: 'linear', scope: 'ENG' }, token: 'lin_api_SECRET' }
  const l = await linear.list(c, { state: 'open', involvement: 'authored', sort: 'updated' })
  assert.deepEqual([l[0]!.key, l[0]!.state.name], ['ENG-1', 'In Review'])
  assert.deepEqual(sent[0]!.variables.filter.creator, { isMe: { eq: true } })
  await linear.update(c, 'ENG-1', { state: 'done' })
  assert.equal(sent.at(-1)!.variables.input.stateId, 's1')
  net.fetch = async () => new Response('lin_api_SECRET nope', { status: 401 })
  await assert.rejects(linear.list(c, { state: 'open', involvement: 'all', sort: 'updated' }), (e: Error) => !e.message.includes('SECRET'))
})

test('forgejo reactions: add posts, remove deletes the caller\'s own, detail reads chips', async () => {
  const calls = fakeExec({ 'api user': '{"login":"me"}', 'reactions': '[{"content":"heart","user":{"login":"bob"}},{"content":"heart","user":{"login":"me"}}]', '-X ': '{}' })
  const c = scope('forgejo', 'a/b')
  await forgejo.react!(c, '12', '9', 'heart', true)
  await forgejo.react!(c, '12', undefined, 'heart', false)
  assert.ok(calls.some((a) => a.join(' ') === 'api -X POST repos/a/b/issues/comments/9/reactions -d {"content":"heart"}'))
  assert.ok(calls.some((a) => a.join(' ') === 'api -X DELETE repos/a/b/issues/12/reactions -d {"content":"heart"}'))
  await assert.rejects(forgejo.react!(c, '12', undefined, 'poop', true))
  await assert.rejects(forgejo.react!(c, '12', '9;x', 'heart', true))
  assert.equal(forgejo.caps.reactions, true)
})
