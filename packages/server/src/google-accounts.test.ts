import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from './http.js'
import google from './plugins/google/index.js'
import { accounts, net, sealRefresh } from './plugins/google/client.js'
import { cursors, pollGmail } from './plugins/google/gmail-trigger.js'
import { outbox, sweep } from './plugins/google/outbox.js'
import { drafts, googleWidgets } from './plugins/google/widgets.js'
import { pick } from './plugins/google/accounts.js'
import { runOwnerTool } from './toolpipeline.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { ToolCtx } from './tools/types.js'

// A fake Google with several people. Auth code 'a' -> access 'acc-a' / refresh 'ref-a'; userinfo maps access tokens to people.
const PEOPLE: Record<string, { sub?: string; email: string }> = { 'acc-a': { sub: 'sa', email: 'a@x.com' }, 'acc-b': { sub: 'sb', email: 'B@x.com' }, 'acc-a2': { sub: 'sa', email: 'a-new@x.com' }, 'acc-bmail': { email: 'b@X.com' } }
let calls: { url: URL; method: string; auth: string; form?: Record<string, string>; body?: any }[] = []
let apiFor: (auth: string, url: URL, method: string, body: any) => unknown = () => ({})
let badRefresh = new Set<string>()
const real = net.fetch
beforeEach(() => {
  calls = []; badRefresh = new Set(); apiFor = () => ({})
  process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'cs'
  net.fetch = async (input, init) => {
    const url = new URL(String(input))
    const raw = typeof init?.body === 'string' ? init.body : ''
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization ?? ''
    const ct = (init?.headers as Record<string, string> | undefined)?.['content-type'] ?? ''
    const form = ct.includes('x-www-form') ? Object.fromEntries(new URLSearchParams(raw)) : undefined
    const body = ct.includes('json') ? JSON.parse(raw) : undefined
    calls.push({ url, method: init?.method ?? 'GET', auth, form, body })
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
    if (url.pathname === '/token') {
      if (form!.grant_type === 'refresh_token') return badRefresh.has(form!.refresh_token!) ? json({ error: 'invalid_grant' }, 400) : json({ access_token: `acc-of-${form!.refresh_token}`, expires_in: 3600 })
      return json({ access_token: `acc-${form!.code}`, refresh_token: `ref-${form!.code}`, expires_in: 3600 })
    }
    if (url.host === 'openidconnect.googleapis.com') { const p = PEOPLE[auth.replace('Bearer ', '')]; return p ? json(p) : json({}, 401) }
    if (url.pathname === '/revoke') return json({})
    return json(apiFor(auth, url, init?.method ?? 'GET', body))
  }
})
afterEach(() => { net.fetch = real })

const H = { authorization: 'Bearer tok' }
const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'google'] })
  const toolCtx = (extra: Partial<ToolCtx> = {}): ToolCtx => ({
    ctx: m.ctx, t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId },
    signal: new AbortController().signal, toolUseId: 't', toolEntryId: '', authorizedBy: 'standing', widget: (type, data) => (posted.push({ type, data }), ''), tail() {}, source: 'user', isChild: false,
    turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' }, ...extra,
  })
  const posted: { type: string; data: any }[] = []
  const tool = (n: string) => google.tools.find((t) => t.name === n)!
  const run = (n: string, i: Record<string, unknown>) => tool(n).run(i, toolCtx())
  const req = (method: string, p: string, body?: unknown) => app.request(p, { method, headers: { ...H, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const signIn = async (code: string) => {
    const start = (await (await req('POST', '/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/callback' })).json()) as { url: string }
    const r = await req('POST', '/api/apps/google/connect', { step: 'finish', code, state: new URL(start.url).searchParams.get('state') })
    assert.equal(r.status, 200)
  }
  const list = async () => (await (await req('GET', '/api/apps/google/accounts')).json()) as any[]
  return { ...m, app, main, toolCtx, tool, run, req, signIn, list, posted }
}
const put = (s: ReturnType<typeof mk>, id: string, email: string, extra: object = {}) =>
  accounts(s.ctx).put({ id, email, color: 'blue', refresh: sealRefresh(s.ctx, `ref-${id}`), connectedAt: 1, ...extra })

test('two sign-ins make two accounts with distinct colors; the list never shows tokens; label shows both', async () => {
  const s = mk()
  await s.signIn('a'); await s.signIn('b')
  const l = await s.list()
  assert.deepEqual(l.map((a) => a.id), ['sa', 'sb'])
  assert.equal(new Set(l.map((a) => a.color)).size, 2)
  assert.deepEqual(Object.keys(l[0]).sort(), ['color', 'connectedAt', 'email', 'holdSeconds', 'id', 'invalid', 'needsGrant', 'perms'])
  assert.ok(!JSON.stringify(l).includes('ref-'))
  assert.equal(google.account!(s.ctx)!.label, 'a@x.com, B@x.com')
  assert.deepEqual(google.status!(s.ctx), { state: 'ready' })
  s.cleanup()
})

test('signing in again updates the row: by sub (even with a new email), by email, and the legacy main row; clears invalid', async () => {
  const s = mk()
  await s.signIn('a')
  accounts(s.ctx).put({ ...accounts(s.ctx).get('sa')!, invalid: true })
  await s.signIn('a2') // same sub, new address
  let l = await s.list()
  assert.equal(l.length, 1)
  assert.deepEqual([l[0].id, l[0].email, l[0].invalid], ['sa', 'a-new@x.com', false])
  // legacy 'main' row without a sub, same address in other case
  put(s, 'main', 'b@x.com', { invalid: true })
  await s.signIn('b') // sub sb, email B@x.com
  l = await s.list()
  assert.equal(l.length, 2)
  const main = accounts(s.ctx).get('main')!
  assert.deepEqual([main.sub, main.email, main.invalid], ['sb', 'B@x.com', undefined])
  await s.signIn('bmail') // no sub from Google: matches by email
  assert.equal((await s.list()).length, 2)
  s.cleanup()
})

test('migrate is idempotent and keeps the legacy id', () => {
  const s = mk()
  accounts(s.ctx).put({ id: 'main', email: 'me@x.com', refresh: 'v1:x', connectedAt: 1 } as never)
  google.migrate!(s.ctx); google.migrate!(s.ctx)
  const a = accounts(s.ctx).list()
  assert.equal(a.length, 1)
  assert.deepEqual([a[0]!.id, a[0]!.color], ['main', 'blue'])
  assert.equal(calls.length, 0) // no network
  s.cleanup()
})

test('tokens are per account and invalid_grant marks only that account', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  const seen: string[] = []
  apiFor = (auth) => (seen.push(auth), { tasks: [] })
  badRefresh.add('ref-b')
  await s.run('tasks_list', { account: 'a' })
  await assert.rejects(s.run('tasks_list', { account: 'b' }), /expired for b@x\.com/)
  assert.deepEqual(seen, ['Bearer acc-of-ref-a'])
  assert.equal(accounts(s.ctx).get('b')!.invalid, true)
  assert.equal(accounts(s.ctx).get('a')!.invalid, undefined)
  assert.deepEqual(google.status!(s.ctx), { state: 'ready' })
  assert.ok(s.ctx.tx.page(s.main.id).some((e) => e.body.kind === 'notice' && /b@x\.com/.test(e.body.text)))
  assert.deepEqual(s.ctx.inbox.get('google-invalid:b')!.actions, [{ id: 'reconnect', label: 'Reconnect', style: 'primary', navigate: 'connect:google:b' }])
  await s.ctx.inbox.act('google-invalid:b', 'reconnect') // a client without navigate support: harmless no-op
  await assert.rejects(s.run('tasks_list', { account: 'b@x.com' }), /sign in again/)
  accounts(s.ctx).put({ ...accounts(s.ctx).get('a')!, invalid: true })
  assert.deepEqual(google.status!(s.ctx), { state: 'needs_connection', hint: 'Sign in with a Google account.' })
  s.cleanup()
})

test('Bot prefs: validated, resolve by email or label, errors list the choices, writes need an explicit account', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com', { label: 'Work' }); put(s, 'b', 'b@x.com'); put(s, 'c', 'c@x.com')
  const url = `/api/apps/google/bots/${s.main.id}`
  assert.deepEqual(await (await s.req('GET', url)).json(), { allowed: null, default: null })
  assert.equal((await s.req('PUT', url, { allowed: ['a', 'zz'], default: null })).status, 400)
  assert.equal((await s.req('PUT', url, { allowed: ['a', 'b'], default: 'c' })).status, 400)
  assert.equal((await s.req('PUT', '/api/apps/google/bots/nope', { allowed: null, default: null })).status, 404)
  assert.equal((await s.req('PUT', url, { allowed: ['a', 'b'], default: null })).status, 200)
  // reads: first by email; writes: must choose
  apiFor = (auth) => ({ tasks: [], auth })
  await s.run('tasks_list', {})
  assert.equal(calls.at(-1)!.auth, 'Bearer acc-of-ref-a')
  await assert.rejects(s.run('tasks_create', { title: 't' }), /a@x\.com \(Work\), b@x\.com/)
  await assert.rejects(s.run('tasks_list', { account: 'c@x.com' }), /Unknown account.*a@x\.com \(Work\), b@x\.com/)
  await s.run('tasks_create', { title: 't', account: 'WORK' })
  assert.equal(calls.at(-1)!.auth, 'Bearer acc-of-ref-a')
  // a default removes the need; a single allowed account too
  await s.req('PUT', url, { allowed: ['a', 'b'], default: 'b' })
  await s.run('tasks_create', { title: 't' })
  assert.equal(calls.at(-1)!.auth, 'Bearer acc-of-ref-b')
  await s.req('PUT', url, { allowed: ['c'], default: null })
  await s.run('tasks_create', { title: 't' })
  assert.equal(calls.at(-1)!.auth, 'Bearer acc-of-ref-c')
  assert.throws(() => pick(s.ctx, s.main.id, 'all', false), /Unknown account/)
  s.cleanup()
})

test("account 'all' merges and tags rows, only on the three read tools", async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  apiFor = (auth, url) => (url.pathname.includes('/tasks') ? { items: [{ id: auth.endsWith('a') ? '1' : '2', title: 't', status: 'needsAction' }] } : {})
  const rows = JSON.parse(await s.run('tasks_list', { account: 'all' }))
  assert.deepEqual(rows.map((r: any) => [r.id, r.account]), [['1', 'a@x.com'], ['2', 'b@x.com']])
  assert.equal(s.posted.length, 2)
  assert.deepEqual(s.posted.map((p) => p.data.account.email), ['a@x.com', 'b@x.com'])
  await assert.rejects(s.run('docs_read', { id: 'x', account: 'all' }), /Unknown account/)
  s.cleanup()
})

test('approval card names the sender, even with one account; ambiguous writes fail before asking', () => {
  const s = mk()
  put(s, 'a', 'a@x.com')
  const x = { ctx: s.ctx, agent: s.main }
  const send = s.tool('gmail_send')
  const i = { to: 'p@y.com', subject: 'Hi', body: 'yo' }
  assert.match(send.summary(i, x), /From: a@x\.com/)
  assert.match(send.detail!(i, x), /^From: a@x\.com\n/)
  assert.match(s.tool('gmail_draft').detail!(i, x), /^From: a@x\.com/)
  assert.match(s.tool('calendar_create').summary({ title: 'e', start: 's', end: 'e' }, x), /From: a@x\.com/)
  put(s, 'b', 'b@x.com')
  assert.throws(() => send.summary(i, x), /a@x\.com, b@x\.com/)
  assert.match(send.summary({ ...i, account: 'b@x.com' }, x), /From: b@x\.com/)
  s.cleanup()
})

test('calendar tools run per account: "all" tags events with their account, writes need an account, the preview and cards name it', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  const ev = (id: string) => ({ id, summary: id, start: { dateTime: '2026-10-21T10:00:00-04:00' }, end: { dateTime: '2026-10-21T11:00:00-04:00' } })
  apiFor = (auth, url) => (url.pathname.endsWith('/calendarList') ? { items: [{ id: 'primary', summary: auth.endsWith('a') ? 'A cal' : 'B cal', primary: true }] }
    : url.pathname.endsWith('/events') ? { items: [ev(auth.endsWith('a') ? 'e1' : 'e2')] } : {})
  const rows = JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22', account: 'all' }))
  assert.deepEqual(rows.map((r: any) => [r.id, r.account, r.calendar]), [['e1', 'a@x.com', 'A cal'], ['e2', 'b@x.com', 'B cal']])
  assert.deepEqual(s.posted.map((p) => p.data.account.email), ['a@x.com', 'b@x.com']) // each agenda card is stamped with its own account
  const one = JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22', account: 'b@x.com' }))
  assert.deepEqual(one.map((r: any) => r.id), ['e2'])
  const x = { ctx: s.ctx, agent: s.main }
  const create = s.tool('calendar_create')
  const input = { title: 'Lunch', start: '2026-10-21T12:00', end: '2026-10-21T13:00', attendees: ['p@y.com'] }
  for (const n of ['calendar_create', 'calendar_update', 'calendar_delete', 'calendar_rsvp']) assert.throws(() => s.tool(n).summary({ id: 'e', response: 'yes', ...input }, x), /a@x\.com, b@x\.com/) // several accounts, no default: a write names one
  assert.match(s.tool('calendar_update').summary({ id: 'e', account: 'a@x.com' }, x), /From: a@x\.com/)
  const t = s.toolCtx().t
  const rv = await create.review!(s.ctx, t, { ...input, account: 'b@x.com' })
  assert.equal((rv!.data as any).account.email, 'b@x.com')
  assert.equal(await create.review!(s.ctx, t, input), undefined) // no usable account: nothing to preview, the call fails on its own
  s.cleanup()
})

test('outbox, drafts and the sender are per account; a gone account fails the card clearly', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com', { color: 'green' })
  const sent: string[] = []
  apiFor = (auth, url, m) => (url.pathname.endsWith('/messages/send') ? (sent.push(auth), {}) : url.pathname.endsWith('/drafts') ? { id: `d-${auth}` } : {})
  await s.run('gmail_send', { to: 'p@y.com', subject: 'S1', body: 'b', account: 'a@x.com' })
  await s.run('gmail_send', { to: 'p@y.com', subject: 'S2', body: 'b', account: 'b@x.com' })
  await s.run('gmail_draft', { to: 'p@y.com', subject: 'D', body: 'b', account: 'b@x.com' })
  assert.deepEqual(outbox(s.ctx).list().map((h) => h.accountId), ['a', 'b'])
  const entry = s.ctx.tx.get(outbox(s.ctx).list()[1]!.entryId)!.body as any
  assert.deepEqual(entry.from, { email: 'b@x.com', color: 'green' })
  assert.equal(drafts(s.ctx).list()[0]!.accountId, 'b')
  accounts(s.ctx).del('a')
  await sweep(s.ctx, Date.now() + 100_000)
  assert.deepEqual(sent, ['Bearer acc-of-ref-b'])
  const bad = outbox(s.ctx).list().find((h) => h.accountId === 'a')!
  assert.equal(bad.status, 'failed')
  assert.match((s.ctx.tx.get(bad.entryId)!.body as any).error, /no longer connected/)
  s.cleanup()
})

test('removing one account revokes only its token and purges only its rows', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  apiFor = (_a, url) => (url.pathname.endsWith('/drafts') ? { id: `d${Math.random()}` } : {})
  await s.run('gmail_send', { to: 'p@y.com', subject: 'S', body: 'b', account: 'a' })
  await s.run('gmail_send', { to: 'p@y.com', subject: 'S', body: 'b', account: 'b' })
  await s.run('gmail_draft', { to: 'p@y.com', subject: 'D', body: 'b', account: 'a' })
  await s.run('gmail_draft', { to: 'p@y.com', subject: 'D', body: 'b', account: 'b' })
  cursors(s.ctx).put({ id: 'a', historyId: '1' }); cursors(s.ctx).put({ id: 'b', historyId: '2' })
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: ['a', 'b'], default: 'a' })
  const r = await s.req('DELETE', '/api/apps/google/accounts/a')
  assert.equal(r.status, 200)
  assert.deepEqual(calls.filter((c) => c.url.pathname === '/revoke').map((c) => c.form!.token), ['ref-a'])
  assert.deepEqual((await s.list()).map((a) => a.id), ['b'])
  assert.deepEqual(outbox(s.ctx).list().map((h) => h.accountId), ['b'])
  assert.deepEqual(drafts(s.ctx).list().map((d) => d.accountId), ['b'])
  assert.deepEqual(cursors(s.ctx).list().map((c) => c.id), ['b'])
  assert.deepEqual(await (await s.req('GET', `/api/apps/google/bots/${s.main.id}`)).json(), { allowed: ['b'], default: null })
  assert.equal((await s.req('DELETE', '/api/apps/google/accounts/a')).status, 404)
  s.cleanup()
})

test('PATCH label and color are validated; a label is unique', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  assert.deepEqual(await (await s.req('PATCH', '/api/apps/google/accounts/a', { label: 'Work', color: 'teal' })).json(), { id: 'a', email: 'a@x.com', label: 'Work', color: 'teal', invalid: false, connectedAt: 1, holdSeconds: 90, perms: { gmail: 'full', calendar: 'full', drive: 'full' }, needsGrant: false })
  assert.equal((await s.req('PATCH', '/api/apps/google/accounts/a', { label: 'x'.repeat(31) })).status, 400)
  assert.equal((await s.req('PATCH', '/api/apps/google/accounts/a', { color: '#fff' })).status, 400)
  assert.equal((await s.req('PATCH', '/api/apps/google/accounts/b', { label: 'work' })).status, 409)
  assert.equal(((await (await s.req('PATCH', '/api/apps/google/accounts/a', { label: '' })).json()) as any).label, undefined)
  s.cleanup()
})

test('card actions run as the card account whatever the model or client says, but only while the card\'s Bot may use it; gone account fails clearly', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: ['a'], default: 'a' })
  apiFor = () => ({})
  const t = { agent: s.main, tAgentId: s.main.id, tSessionId: s.main.currentSessionId, mSessionId: s.main.currentSessionId }
  // the pipeline: trusted wins over input.account and over the Bot's allowed list
  await runOwnerTool(s.ctx, { t, plugin: 'google', tool: 'gmail_modify', input: { ids: ['m1'], archive: true, account: 'a@x.com' }, trusted: { account: 'b' } })
  assert.equal(calls.at(-1)!.auth, 'Bearer acc-of-ref-b')
  // the widget action passes the card's account
  const got: { tool: string; input: any; trusted: any }[] = []
  const runTool = async (tool: string, input: any, trusted: any) => (got.push({ tool, input, trusted }), '')
  const data = { id: 'm1', threadId: 't1', from: { email: 'p@y.com' }, subject: 'S', snippet: '', date: 1, unread: false, account: { id: 'b', email: 'b@x.com', color: 'blue' } }
  const w = { agentId: s.main.id, sessionId: s.main.currentSessionId, body: { data } } as any
  // the Bot excludes b: a stored card for b is refused (409), whatever the client sends
  await assert.rejects(googleWidgets['google.email']!.actions.archive!.run!(s.ctx, w, { account: 'a' }, runTool), (e: any) => e.status === 409 && /This Bot is no longer allowed to use b@x\.com/.test(e.message))
  assert.equal(got.length, 0)
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: ['a', 'b'], default: 'a' })
  await googleWidgets['google.email']!.actions.archive!.run!(s.ctx, w, { account: 'a' }, runTool)
  assert.deepEqual([got[0]!.input.account, got[0]!.trusted], ['b@x.com', { account: 'b' }])
  accounts(s.ctx).del('b')
  await assert.rejects(googleWidgets['google.email']!.actions.archive!.run!(s.ctx, w, {}, runTool), /b@x\.com is no longer connected/)
  // old cards without an account still parse
  const { account: _x, ...old } = data
  assert.equal((googleWidgets['google.email']!.parse(old) as any).account, undefined)
  assert.deepEqual((googleWidgets['google.email']!.parse(data) as any).account, data.account)
  s.cleanup()
})

test('context block lists only this Bot\'s signed-in accounts, sorted, stable, only with a google tool', async () => {
  const s = mk()
  put(s, 'z', 'z@x.com'); put(s, 'a', 'a@x.com', { label: 'Work' }); put(s, 'k', 'k@x.com', { invalid: true })
  const has = (n: string) => n === 'gmail_search'
  const ctxBlock = () => google.context!(s.ctx, s.main, has)
  assert.equal(ctxBlock(), 'Google accounts you may use (pass one as `account`):\n- a@x.com (Work) (Gmail: full, Calendar: full, Drive: full)\n- z@x.com (Gmail: full, Calendar: full, Drive: full)')
  assert.equal(ctxBlock(), ctxBlock())
  assert.equal(google.context!(s.ctx, s.main, () => false), undefined)
  accounts(s.ctx).put({ ...accounts(s.ctx).get('z')!, label: 'Home' })
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: ['z'], default: 'z' })
  assert.equal(ctxBlock(), 'Google accounts you may use (pass one as `account`):\n- z@x.com (Home) [default] (Gmail: full, Calendar: full, Drive: full)')
  s.cleanup()
})

test('gmail trigger polls each account on its own cursor and fires per account with account-aware keys', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  const events: { payload: any; key: unknown }[] = []
  s.ctx.triggers.fire = ((_p: string, _e: string, payload: unknown, key?: unknown) => (events.push({ payload, key }), 1)) as never
  s.ctx.scheduler.create(s.main.id, { name: 'M', prompt: 'p', trigger: { kind: 'plugin', pluginId: 'google', event: 'gmail.new_mail' } })
  const hist: Record<string, string> = { 'Bearer acc-of-ref-a': '10', 'Bearer acc-of-ref-b': '20' }
  let newMail = false
  apiFor = (auth, url) => {
    if (url.pathname.endsWith('/profile')) return { historyId: hist[auth] }
    if (url.pathname.endsWith('/history')) return newMail ? { historyId: '99', history: [{ messagesAdded: [{ message: { id: `m-${auth.slice(-1)}`, labelIds: ['INBOX'] } }] }] } : {}
    return { threadId: 't', snippet: 's', labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: 'p@y.com' }, { name: 'Subject', value: 'hi' }] } }
  }
  await pollGmail(s.ctx)
  assert.deepEqual(cursors(s.ctx).list().map((c) => [c.id, c.historyId]), [['a', '10'], ['b', '20']])
  newMail = true
  assert.equal(await pollGmail(s.ctx), 2)
  assert.deepEqual(events.map((e) => [e.payload.account, e.payload.messages.map((m: any) => m.account)]), [['a@x.com', ['a@x.com']], ['b@x.com', ['b@x.com']]])
  assert.deepEqual(events[0]!.key, ['INBOX', 'INBOX@a', '@a'])
  // only the watched account is polled when a routine names one
  events.length = 0
  assert.equal(await pollGmail(s.ctx, new Set(['b'])), 1)
  assert.equal(events.length, 1)
  s.cleanup()
})
