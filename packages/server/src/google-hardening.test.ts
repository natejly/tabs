import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from './http.js'
import { accessToken, accounts, net, saveAccount, sealRefresh } from './plugins/google/client.js'
import { watched, cursors, pollGmail } from './plugins/google/gmail-trigger.js'
import { clearOutbox, outbox, STALE_MS, sweep, type Held } from './plugins/google/outbox.js'
import { threadContext } from './plugins/google/tools.js'
import { drafts, googleWidgets } from './plugins/google/widgets.js'
import { open } from './secrets.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import type { ToolCtx } from './tools/types.js'

// Fake Google (same shape as google-accounts.test.ts). Access tokens: refresh 'ref-x' -> 'acc-of-ref-x'; the sign-in code 'a' -> 'acc-a'.
const PEOPLE: Record<string, { sub?: string; email: string }> = { 'acc-a': { sub: 'sa', email: 'a@x.com' }, 'acc-b': { sub: 'sb', email: 'b@x.com' }, 'acc-c': { sub: 'sc', email: 'c@x.com' } }
type Api = (auth: string, url: URL, method: string, body: any) => unknown
let calls: { url: URL; method: string; auth: string; form?: Record<string, string>; body?: any }[] = []
let apiFor: Api = () => ({})
let badRefresh = new Set<string>()
let sendDelay = 0
let tokenDelay = 0
let readBack: (auth: string) => unknown = () => copy()
const real = net.fetch

const b64 = (x: string) => Buffer.from(x).toString('base64url')
/** The Sent-mail copy Gmail would return for `gmail_send {to:'p@y.com', subject:'Hello there', body:'Hi **there**\nline2'}`. */
const copy = (o: { labels?: string[]; to?: string; cc?: string; bcc?: string; subject?: string; body?: string } = {}) => ({
  id: 'sent1', labelIds: o.labels ?? ['SENT'],
  payload: {
    mimeType: 'multipart/alternative',
    headers: [{ name: 'To', value: o.to ?? 'Pat <P@y.com>' }, ...(o.cc ? [{ name: 'Cc', value: o.cc }] : []), ...(o.bcc ? [{ name: 'Bcc', value: o.bcc }] : []), { name: 'Subject', value: o.subject ?? 'Hello  there' }],
    parts: [{ mimeType: 'text/plain', body: { data: b64(o.body ?? 'Hi there\r\nline2  \r\n') } }, { mimeType: 'text/html', body: { data: b64('<div>x</div>') } }],
  },
})
const boom = () => new Response(JSON.stringify({ error: { message: 'nope' } }), { status: 500, headers: { 'content-type': 'application/json' } })
const base: Api = (auth, url) => (url.pathname.endsWith('/messages/send') ? { id: 'sent1', threadId: 'th1' } : url.pathname.endsWith('/messages/sent1') ? readBack(auth) : {})

beforeEach(() => {
  calls = []; badRefresh = new Set(); apiFor = base; sendDelay = 0; tokenDelay = 0; readBack = () => copy()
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
      if (tokenDelay) await new Promise((r) => setTimeout(r, tokenDelay))
      if (form!.grant_type === 'refresh_token') return badRefresh.has(form!.refresh_token!) ? json({ error: 'invalid_grant' }, 400) : json({ access_token: `acc-of-${form!.refresh_token}`, expires_in: 3600 })
      return json({ access_token: `acc-${form!.code}`, refresh_token: `ref-${form!.code}`, expires_in: 3600 })
    }
    if (url.host === 'openidconnect.googleapis.com') { const p = PEOPLE[auth.replace('Bearer ', '')]; return p ? json(p) : json({}, 401) }
    if (url.pathname === '/revoke') return json({})
    if (url.pathname.endsWith('/messages/send') && sendDelay) await new Promise((r) => setTimeout(r, sendDelay))
    const r = apiFor(auth, url, init?.method ?? 'GET', body)
    return r instanceof Response ? r : json(r)
  }
})
afterEach(() => { net.fetch = real })

const H = { authorization: 'Bearer tok' }
const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'google'] })
  const posted: { type: string; data: any }[] = []
  const toolCtx = (extra: Partial<ToolCtx> = {}): ToolCtx => ({
    ctx: m.ctx, t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId },
    signal: new AbortController().signal, toolUseId: 't', toolEntryId: '', authorizedBy: 'standing', widget: (type, data) => (posted.push({ type, data }), ''), tail() {}, source: 'user', isChild: false,
    turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' }, ...extra,
  })
  const tool = (n: string) => m.ctx.plugins.get('google')!.tools.find((t) => t.name === n)!
  const run = (n: string, i: Record<string, unknown>) => tool(n).run(i, toolCtx())
  const req = (method: string, p: string, body?: unknown) => app.request(p, { method, headers: { ...H, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const start = async (port = 5555, accountId?: string) => (await (await req('POST', '/api/apps/google/connect', { step: 'start', redirectUri: `http://127.0.0.1:${port}/callback`, ...(accountId ? { accountId } : {}) })).json()) as { url: string; error?: string }
  const finish = (url: string, code: string, state?: string) => req('POST', '/api/apps/google/connect', { step: 'finish', code, state: state ?? new URL(url).searchParams.get('state') })
  const signIn = async (code: string) => { const f = await start(); const r = await finish(f.url, code); assert.equal(r.status, 200) }
  const audits = (kind: string) => m.ctx.audit.list({ limit: 500 }).filter((e) => e.kind === kind)
  const entry = (id: string) => m.ctx.tx.get(id)!.body as any
  const w = (data: unknown, agentId = main.id) => ({ agentId, sessionId: main.currentSessionId, body: { data } }) as any
  return { ...m, app, main, toolCtx, tool, run, req, start, finish, signIn, posted, audits, entry, w }
}
type S = ReturnType<typeof mk>
const put = (s: S, id: string, email: string, extra: object = {}) =>
  accounts(s.ctx).put({ id, email, color: 'blue', refresh: sealRefresh(s.ctx, `ref-${id}`), connectedAt: 1, ...extra })
const tokenOf = (id: string) => `Bearer acc-of-ref-${id}`
const sends = () => calls.filter((c) => c.url.pathname.endsWith('/messages/send'))
const reads = () => calls.filter((c) => c.url.pathname.endsWith('/messages/sent1'))
const queue = (s: S, account = 'a', extra: Record<string, unknown> = {}) => s.run('gmail_send', { to: 'p@y.com', subject: 'Hello there', body: 'Hi **there**\nline2', account, ...extra })
const row = (s: S) => outbox(s.ctx).list()[0]!
const post = (s: S, p: string) => s.req('POST', p, {})

// ============ 1. read-back verify ============
const CASES: [string, Record<string, unknown>, () => unknown, string[]][] = [
  ['ok (case, display name, whitespace and CRLF do not matter)', {}, () => copy(), []],
  ['subject', {}, () => copy({ subject: 'Hello' }), ['Subject differs']],
  ['recipient', {}, () => copy({ to: 'q@y.com' }), ['To differs: approved p@y.com, Gmail has q@y.com']],
  ['extra Cc', {}, () => copy({ cc: 'z@y.com' }), ['Cc differs: approved none, Gmail has z@y.com']],
  ['missing Bcc', { bcc: 'e@y.com' }, () => copy(), ['Bcc differs: approved e@y.com, Gmail has none']],
  ['body', {}, () => copy({ body: 'Something else entirely' }), ['Body differs']],
  ['not in Sent mail', {}, () => copy({ labels: ['DRAFT'] }), ['Not in Sent mail']],
]

test('verify: after the hold the sent message is read back and compared (ok, subject, recipient, cc, bcc, body, not in Sent)', async () => {
  for (const [name, extra, rb, diffs] of CASES) {
    calls = []
    readBack = rb
    const s = mk()
    put(s, 'a', 'a@x.com')
    await queue(s, 'a', extra)
    assert.equal(outbox(s.ctx).list()[0]!.verify, undefined, name)
    await sweep(s.ctx, Date.now() + 100_000)
    const h = row(s)
    assert.equal(h.status, 'sent', name) // a difference never marks it failed
    assert.deepEqual(h.verify, diffs.length ? { state: 'differs', diffs } : { state: 'ok' }, name)
    assert.deepEqual(s.entry(h.entryId).verify, h.verify, name)
    assert.equal(s.entry(h.entryId).status, 'sent')
    assert.equal(s.audits(diffs.length ? 'google_send_verify_diff' : 'google_send_verified').length, 1, name)
    await sweep(s.ctx, Date.now() + 200_000)
    assert.equal(sends().length, 1, name)
    s.cleanup()
  }
})

test('verify: an unreadable Sent copy is "unread", the message still counts as sent and is never resent', async () => {
  readBack = boom
  const s = mk()
  put(s, 'a', 'a@x.com')
  await queue(s)
  await sweep(s.ctx, Date.now() + 100_000)
  const h = row(s)
  assert.equal(h.status, 'sent')
  assert.equal(h.verify!.state, 'unread')
  assert.match(h.verify!.diffs![0]!, /500/)
  assert.equal(s.entry(h.entryId).status, 'sent')
  assert.equal(s.audits('google_send_verify_unread').length, 1)
  await sweep(s.ctx, Date.now() + 300_000)
  assert.equal(sends().length, 1)
  // no id in the send response: also unread
  s.cleanup()
  const s2 = mk()
  put(s2, 'a', 'a@x.com')
  apiFor = (auth, url, m, b) => (url.pathname.endsWith('/messages/send') ? {} : base(auth, url, m, b))
  await queue(s2)
  await sweep(s2.ctx, Date.now() + 100_000)
  assert.equal(row(s2).verify!.state, 'unread')
  assert.equal(row(s2).status, 'sent')
  s2.cleanup()
})

test('verify: uses the sending account\'s token and never the other account\'s', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  await queue(s, 'b')
  await sweep(s.ctx, Date.now() + 100_000)
  assert.equal(row(s).verify!.state, 'ok')
  assert.deepEqual(reads().map((c) => c.auth), [tokenOf('b')])
  assert.ok(!calls.some((c) => c.auth === tokenOf('a') || c.form?.refresh_token === 'ref-a'))
  s.cleanup()
})

test('verify: send-now and hold 0 are read back too; a difference never throws or resends', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com')
  await queue(s)
  const r = await post(s, `/api/apps/google/outbox/${row(s).id}/send-now`)
  assert.equal(r.status, 200)
  assert.equal(((await r.json()) as any).status, 'sent')
  assert.deepEqual(row(s).verify, { state: 'ok' })
  assert.deepEqual(s.entry(row(s).entryId).verify, { state: 'ok' })
  // send-now with a difference
  readBack = () => copy({ subject: 'Changed' })
  await queue(s)
  const h2 = outbox(s.ctx).list().find((h) => h.status === 'held')!
  assert.equal((await post(s, `/api/apps/google/outbox/${h2.id}/send-now`)).status, 200)
  assert.deepEqual(outbox(s.ctx).get(h2.id)!.verify, { state: 'differs', diffs: ['Subject differs'] })
  // hold 0: the card is born with the verify result
  accounts(s.ctx).put({ ...accounts(s.ctx).get('a')!, holdSeconds: 0 })
  readBack = () => copy()
  assert.equal(await queue(s), 'Sent')
  const born = outbox(s.ctx).list().at(-1)!
  assert.deepEqual([born.status, born.verify], ['sent', { state: 'ok' }])
  assert.deepEqual(s.entry(born.entryId).verify, { state: 'ok' })
  readBack = () => copy({ to: 'q@y.com' })
  assert.equal(await queue(s), 'Sent') // never throws because of a difference
  const d0 = outbox(s.ctx).list().at(-1)!
  assert.equal(d0.verify!.state, 'differs')
  assert.equal(s.entry(d0.entryId).verify.state, 'differs')
  readBack = boom
  assert.equal(await queue(s), 'Sent')
  assert.equal(s.entry(outbox(s.ctx).list().at(-1)!.entryId).verify.state, 'unread')
  assert.equal(sends().length, 5)
  s.cleanup()
})

test('verify: a saved draft is read back (ok, differs, unread) and the result is in the tool text', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com')
  let draftMsg: () => unknown = () => ({ ...copy({ labels: ['DRAFT'] }) })
  apiFor = (auth, url, m, b) => (url.pathname.endsWith('/drafts') ? { id: 'd1' } : url.pathname.endsWith('/drafts/d1') ? (draftMsg() instanceof Response ? draftMsg() : { id: 'd1', message: draftMsg() }) : base(auth, url, m, b))
  const d = (n: string) => JSON.parse(n)
  assert.deepEqual(d(await s.run('gmail_draft', { to: 'p@y.com', subject: 'Hello there', body: 'Hi **there**\nline2', account: 'a' })), { draftId: 'd1', saved: true, verify: 'ok' })
  draftMsg = () => copy({ labels: ['DRAFT'], subject: 'x' })
  assert.equal(d(await s.run('gmail_draft', { to: 'p@y.com', subject: 'Hello there', body: 'Hi **there**\nline2', account: 'a' })).verify, 'differs: Subject differs')
  draftMsg = boom
  assert.equal(d(await s.run('gmail_draft', { to: 'p@y.com', subject: 'Hello there', body: 'Hi **there**\nline2', account: 'a' })).verify, 'unread')
  s.cleanup()
})

test('verify: calendar_create and calendar_update read the event back and put verify in the result; never throw', async () => {
  const s = mk()
  s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner') // the test hard-codes -04:00; do not depend on the machine zone
  put(s, 'a', 'a@x.com')
  let stored: any = {}
  let getEvent: () => unknown = () => stored
  apiFor = (auth, url, m, b) => {
    if (url.pathname.endsWith('/events') && m === 'POST') return (stored = { id: 'ev1', ...b })
    if (url.pathname.endsWith('/events/ev1') && m === 'PATCH') return (stored = { ...stored, ...b })
    if (url.pathname.endsWith('/events/ev1') && m === 'GET') return getEvent()
    return base(auth, url, m, b)
  }
  const input = { title: 'Lunch', start: '2026-10-21T12:00', end: '2026-10-21T13:00', attendees: ['p@y.com'], location: 'Cafe', account: 'a' }
  assert.equal(JSON.parse(await s.run('calendar_create', input)).verify, 'ok')
  getEvent = () => ({ ...stored, summary: 'Brunch', location: 'Elsewhere', attendees: [] })
  assert.equal(JSON.parse(await s.run('calendar_create', input)).verify, 'differs: title; location; attendees (missing p@y.com)')
  getEvent = () => ({ ...stored, start: { dateTime: '2026-10-21T15:00:00-04:00' } })
  assert.match(JSON.parse(await s.run('calendar_update', { id: 'ev1', start: '2026-10-21T12:00', account: 'a' })).verify, /^differs: start/)
  getEvent = boom
  assert.equal(JSON.parse(await s.run('calendar_update', { id: 'ev1', title: 'Lunch', account: 'a' })).verify, 'unread')
  getEvent = () => stored
  assert.equal(JSON.parse(await s.run('calendar_update', { id: 'ev1', title: 'Lunch 2', account: 'a' })).verify, 'ok')
  s.cleanup()
})

// ============ 2. account: 'all' with a failing account ============
test("account 'all': one failing account does not fail the call; failures and signed-out accounts are listed; all failing throws", async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com'); put(s, 'c', 'c@x.com')
  const task = (auth: string) => ({ items: [{ id: `t-${auth.slice(-1)}`, title: 't', status: 'needsAction' }] })
  apiFor = (auth, url) => (url.pathname.includes('/tasks') ? (auth === tokenOf('b') ? boom() : task(auth)) : {})
  const r = JSON.parse(await s.run('tasks_list', { account: 'all' }))
  assert.deepEqual(r.rows.map((x: any) => [x.id, x.account]), [['t-a', 'a@x.com'], ['t-c', 'c@x.com']])
  assert.equal(r.errors.length, 1)
  assert.equal(r.errors[0].account, 'b@x.com')
  assert.match(r.errors[0].error, /500/)
  // a signed-out allowed account is mentioned too
  accounts(s.ctx).put({ ...accounts(s.ctx).get('c')!, invalid: true })
  apiFor = (auth, url) => (url.pathname.includes('/tasks') ? task(auth) : {})
  const r2 = JSON.parse(await s.run('tasks_list', { account: 'all' }))
  assert.deepEqual(r2.rows.map((x: any) => x.account), ['a@x.com', 'b@x.com'])
  assert.deepEqual(r2.errors.map((e: any) => e.account), ['c@x.com'])
  assert.match(r2.errors[0].error, /sign in again/)
  // nothing failed: the plain array
  accounts(s.ctx).put({ ...accounts(s.ctx).get('c')!, invalid: undefined })
  assert.ok(Array.isArray(JSON.parse(await s.run('tasks_list', { account: 'all' }))))
  // gmail_search and calendar_events too
  apiFor = (auth, url) => (auth === tokenOf('b') ? boom() : url.pathname.endsWith('/messages') ? { messages: [] } : url.pathname.endsWith('/calendarList') ? { items: [{ id: 'primary', primary: true }] } : { items: [] })
  assert.equal(JSON.parse(await s.run('gmail_search', { query: 'x', account: 'all' })).errors[0].account, 'b@x.com')
  assert.equal(JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22', account: 'all' })).errors[0].account, 'b@x.com')
  // all of them failing: one error naming each
  apiFor = (_a, url) => (url.pathname.includes('/tasks') ? boom() : {})
  await assert.rejects(s.run('tasks_list', { account: 'all' }), (e: Error) => /a@x\.com/.test(e.message) && /b@x\.com/.test(e.message) && /c@x\.com/.test(e.message))
  s.cleanup()
})

// ============ 3. account isolation ============
test('isolation (tools): a Bot limited to account A never reaches B by name, id, label, "all", default, ids or trust', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com', { label: 'Home' })
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: ['a'], default: 'a' })
  apiFor = (auth, url) => (url.pathname.includes('/tasks') ? { items: [{ id: `t-${auth.slice(-1)}`, title: 't', status: 'needsAction' }] }
    : url.pathname.includes('/messages/only-b') ? (auth === tokenOf('b') ? { id: 'only-b', payload: {} } : new Response('{"error":{"message":"Not Found"}}', { status: 404 })) : {})
  const leaked = () => calls.some((c) => c.auth === tokenOf('b') || c.form?.refresh_token === 'ref-b')
  for (const w of ['b@x.com', 'B@X.COM', ' b ', 'Home', 'home']) await assert.rejects(s.run('tasks_list', { account: w }), /Unknown account/, w)
  for (const w of ['b@x.com', 'b', 'Home']) await assert.rejects(s.run('gmail_modify', { ids: ['m'], account: w }), /Unknown account/, w)
  await assert.rejects(s.run('gmail_read', { id: 'only-b', account: 'b' }), /Unknown account/)
  await assert.rejects(s.run('gmail_read', { id: 'only-b' }), /404/) // the default account (A) is used: the id does not exist there
  assert.deepEqual(JSON.parse(await s.run('tasks_list', { account: 'all' })).map((r: any) => r.account), ['a@x.com'])
  assert.equal(JSON.parse(await s.run('tasks_list', {}))[0].id, 't-a')
  // trusted.edited only grants the owner's From when it names 'account' AND the tool has a composer; any other trust value grants nothing
  await assert.rejects(s.tool('tasks_list').run({ account: 'b' }, s.toolCtx({ trusted: { edited: ['subject'] } })), /Unknown account/)
  await assert.rejects(s.tool('gmail_send').run({ to: 'p@y.com', subject: 's', body: 'b', account: 'b' }, s.toolCtx({ trusted: { edited: ['body'] } })), /Unknown account/)
  await assert.rejects(s.tool('tasks_list').run({ account: 'b' }, s.toolCtx({ trusted: { edited: ['account'] } })), /Unknown account/) // no composer on a read tool
  assert.equal(leaked(), false)
  assert.equal(outbox(s.ctx).list().length, 0)
  // the owner edited From: B works, and it is audited with the Bot's own account
  await s.tool('gmail_send').run({ to: 'p@y.com', subject: 's', body: 'b', account: 'b@x.com' }, s.toolCtx({ trusted: { edited: ['account'] } }))
  assert.equal(outbox(s.ctx).list()[0]!.accountId, 'b')
  const ov = s.audits('google_from_override')
  assert.equal(ov.length, 1)
  assert.deepEqual([ov[0]!.agentId, ov[0]!.data.from, ov[0]!.data.botAccount], [s.main.id, 'b@x.com', 'a@x.com'])
  s.cleanup()
})

test('isolation (cards): stored card data cannot act as an account the Bot no longer may use (409); a card for an allowed account runs', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: ['a'], default: 'a' })
  apiFor = () => ({ calendars: {}, items: [] })
  const got: { tool: string; input: any; trusted: any }[] = []
  const runTool = async (tool: string, input: any, trusted: any) => (got.push({ tool, input, trusted }), '')
  const acct = (id: string) => ({ id, email: `${id}@x.com`, color: 'blue' })
  const email = (id: string) => ({ id: 'm1', threadId: 't1', from: { email: 'p@y.com' }, subject: 'S', snippet: '', date: 1, unread: false, account: acct(id) })
  const thread = (id: string) => ({ threadId: 't1', subject: 'S', messages: [{ id: 'm1', from: { email: 'p@y.com' } }], account: acct(id) })
  const event = (id: string) => ({ id: 'e1', myResponse: 'needsAction', organizerIsMe: false, account: acct(id) })
  const tasks = (id: string) => ({ listId: 'l', title: 'T', tasks: [{ id: 't1', title: 'x', done: false }], account: acct(id) })
  const agenda = (id: string) => ({ date: '2026-10-21', account: acct(id) })
  const actions: [string, string, (id: string) => unknown, Record<string, unknown>][] = [
    ['google.email', 'reply', email, { body: 'hi' }], ['google.email', 'archive', email, {}], ['google.thread', 'reply', thread, { body: 'hi' }], ['google.thread', 'archive', thread, {}],
    ['google.event', 'rsvp', event, { response: 'yes' }], ['google.tasks', 'toggle', tasks, { taskId: 't1', done: true }], ['google.agenda', 'week', agenda, {}],
  ]
  for (const [type, action, data, input] of actions) {
    const run = googleWidgets[type]!.actions[action]!.run!
    const before = calls.length, ran = got.length
    await assert.rejects(run(s.ctx, s.w(data('b')), input, runTool), (e: any) => e.status === 409 && e.message === 'This Bot is no longer allowed to use b@x.com', `${type}.${action}`)
    assert.equal(got.length, ran, `${type}.${action}`)
    assert.ok(!calls.slice(before).some((c) => c.auth === tokenOf('b')), `${type}.${action}`)
    await run(s.ctx, s.w(data('a')), input, runTool) // positive control
  }
  assert.ok(got.length >= 6 && got.every((g) => g.trusted.account === 'a'))
  // the Bot allowed again: B works
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: null, default: 'a' })
  await googleWidgets['google.email']!.actions.archive!.run!(s.ctx, s.w(email('b')), {}, runTool)
  assert.equal(got.at(-1)!.trusted.account, 'b')
  // a card of a Bot that is gone
  await assert.rejects(googleWidgets['google.email']!.actions.archive!.run!(s.ctx, s.w(email('a'), 'nobody'), {}, runTool), (e: any) => e.status === 404)
  s.cleanup()
})

test('isolation (composer From): the owner may pick any account in the draft composer, and the choice is audited', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: ['a'], default: 'a' })
  let n = 0
  apiFor = (_a, url, m) => (url.pathname.endsWith('/drafts') && m === 'POST' ? { id: `D${++n}` } : {})
  await s.run('gmail_draft', { to: 'p@y.com', subject: 'S', body: 'B' })
  assert.equal(drafts(s.ctx).list()[0]!.accountId, 'a')
  await assert.rejects(s.run('gmail_draft', { to: 'p@y.com', subject: 'S', body: 'B', account: 'b' }), /Unknown account/) // the model cannot
  assert.equal(drafts(s.ctx).list().length, 1)
  const data = { ...s.posted[0]!.data }
  const save = googleWidgets['google.draft']!.actions.save!.run!
  const r: any = await save(s.ctx, s.w(data), { account: 'b@x.com' }, (async () => '') as never)
  assert.equal(r.data.account.email, 'b@x.com')
  assert.equal(drafts(s.ctx).list()[0]!.accountId, 'b')
  const ov = s.audits('google_from_override')
  assert.equal(ov.length, 1)
  assert.deepEqual([ov[0]!.agentId, ov[0]!.data.from, ov[0]!.data.previous], [s.main.id, 'b@x.com', 'a@x.com'])
  // saving without changing From is not an override
  await save(s.ctx, s.w({ ...r.data }), { subject: 'S2' }, (async () => '') as never)
  assert.equal(s.audits('google_from_override').length, 1)
  s.cleanup()
})

test('isolation (composer From): the model cannot name B; the refusal comes before any approval; the owner can pick B while approving, audited', async () => {
  const m = makeCtx(new FakeClaude([
    [toolUse('u1', 'gmail_send', { to: 'p@y.com', subject: 'S', body: 'B', account: 'b@x.com' })], [text('x')], [text('x')], // the refused call earns one "do not end on a failure" retry
    [toolUse('u2', 'gmail_send', { to: 'p@y.com', subject: 'S', body: 'B', account: 'a@x.com' })], [text('done')],
  ]))
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'google'] })
  const s = { ctx: m.ctx, main } as S
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  await app.request(`/api/apps/google/bots/${main.id}`, { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ allowed: ['a'], default: 'a' }) })
  await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
  await m.ctx.loop.idle(main.id)
  const approvals = () => m.ctx.tx.page(main.id).filter((e) => e.body.kind === 'approval')
  assert.equal(approvals().length, 0) // never asked
  assert.equal(outbox(m.ctx).list().length, 0)
  assert.ok(!calls.some((c) => c.auth === tokenOf('b')))
  await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'again' })
  await waitFor(() => approvals().some((e) => (e.body as any).status === 'pending'))
  const ap = approvals()[0]!.body as any
  assert.deepEqual(ap.review.data.accounts.map((x: any) => x.email).sort(), ['a@x.com', 'b@x.com']) // the owner's select only
  const res = await app.request(`/api/approvals/${ap.approvalId}/resolve`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ resolution: 'allow-once', actionHash: ap.actionHash, edits: { account: 'b@x.com' } }) })
  assert.equal(res.status, 200)
  await m.ctx.loop.idle(main.id)
  assert.equal(outbox(m.ctx).list()[0]!.accountId, 'b')
  const ov = m.ctx.audit.list({ limit: 500 }).filter((e) => e.kind === 'google_from_override')
  assert.equal(ov.length, 1)
  assert.deepEqual([ov[0]!.agentId, ov[0]!.data.from, ov[0]!.data.botAccount], [main.id, 'b@x.com', 'a@x.com'])
  m.cleanup()
})

test('isolation (outbox edit): editing a held send keeps its own account and is not a From override', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: ['a'], default: 'a' })
  apiFor = (auth, url, m, b) => (url.pathname.endsWith('/drafts') ? { id: 'D9' } : base(auth, url, m, b))
  await queue(s, 'a')
  const r = await post(s, `/api/apps/google/outbox/${row(s).id}/edit`)
  assert.equal(r.status, 200)
  assert.equal(((await r.json()) as any).account.email, 'a@x.com')
  assert.equal(drafts(s.ctx).get('D9')!.accountId, 'a')
  assert.equal(s.audits('google_from_override').length, 0)
  assert.ok(!calls.some((c) => c.auth === tokenOf('b')))
  s.cleanup()
})

test('isolation (trigger): new mail in B wakes only routines of Bots allowed to use B; watched() ignores accounts no routine\'s Bot may use', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com'); put(s, 'b', 'b@x.com')
  const other = s.ctx.agents.create({ name: 'Other', emoji: 'x' })
  s.ctx.agents.update(other.id, { plugins: ['core', 'google'] })
  await s.req('PUT', `/api/apps/google/bots/${s.main.id}`, { allowed: ['a'], default: 'a' })
  await s.req('PUT', `/api/apps/google/bots/${other.id}`, { allowed: ['b'], default: 'b' })
  const trig = (key?: string) => ({ kind: 'plugin' as const, pluginId: 'google', event: 'gmail.new_mail', ...(key ? { key } : {}) })
  const rMain = s.ctx.scheduler.create(s.main.id, { name: 'M', prompt: 'p', trigger: trig() })
  const rOther = s.ctx.scheduler.create(other.id, { name: 'O', prompt: 'p', trigger: trig() })
  const rMainB = s.ctx.scheduler.create(s.main.id, { name: 'MB', prompt: 'p', trigger: trig('@b') }) // names an account its Bot may not use
  const woke: string[] = []
  s.ctx.triggers.admit = ((id: string) => (woke.push(id), Promise.resolve())) as never
  assert.deepEqual([...watched(s.ctx)].sort(), ['a', 'b'])
  cursors(s.ctx).put({ id: 'a', historyId: '1' }); cursors(s.ctx).put({ id: 'b', historyId: '1' })
  apiFor = (auth, url) => {
    if (url.pathname.endsWith('/history')) return auth === tokenOf('b') ? { historyId: '9', history: [{ messagesAdded: [{ message: { id: 'mb', labelIds: ['INBOX'] } }] }] } : {}
    return { threadId: 't', snippet: 's', labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: 'p@y.com' }, { name: 'Subject', value: 'hi' }] } }
  }
  assert.equal(await pollGmail(s.ctx, watched(s.ctx)), 1)
  assert.deepEqual(woke, [rOther.id]) // not the Bot restricted to A, not even the routine that keys '@b'
  assert.ok(![rMain.id, rMainB.id].some((id) => woke.includes(id)))
  // only routines of the restricted Bot: B is never polled
  s.ctx.scheduler.list().filter((r) => r.agentId === other.id).forEach((r) => s.ctx.scheduler.remove(r.id))
  assert.deepEqual([...watched(s.ctx)], ['a'])
  calls = []
  await pollGmail(s.ctx, watched(s.ctx))
  assert.ok(!calls.some((c) => c.auth === tokenOf('b')))
  s.cleanup()
})

// ============ 4. races ============
test('race: Edit vs Send now - exactly one wins, and nothing is sent after an Edit succeeded', async () => {
  for (const editFirst of [true, false]) {
    calls = []
    const s = mk()
    put(s, 'a', 'a@x.com')
    sendDelay = 20
    apiFor = (auth, url, m, b) => (url.pathname.endsWith('/drafts') ? { id: 'D1' } : base(auth, url, m, b))
    await queue(s)
    const id = row(s).id
    const edit = () => post(s, `/api/apps/google/outbox/${id}/edit`)
    const now = () => post(s, `/api/apps/google/outbox/${id}/send-now`)
    const [x, y] = await Promise.all(editFirst ? [edit(), now()] : [now(), edit()])
    const [e, n] = editFirst ? [x!, y!] : [y!, x!]
    assert.deepEqual([e.status, n.status].sort(), [200, 409], editFirst ? 'edit first' : 'send-now first')
    assert.equal(sends().length, e.status === 200 ? 0 : 1)
    assert.equal(outbox(s.ctx).get(id)!.status, e.status === 200 ? 'cancelled' : 'sent')
    await sweep(s.ctx, Date.now() + 100_000)
    assert.equal(sends().length, e.status === 200 ? 0 : 1) // a later sweep never sends an edited message
    s.cleanup()
  }
})

test('race: Undo vs Send now via Promise.all - one send or none, never both; cancel after a completed send is 409', async () => {
  for (const cancelFirst of [true, false]) {
    calls = []
    const s = mk()
    put(s, 'a', 'a@x.com')
    sendDelay = 20
    await queue(s)
    const id = row(s).id
    const cancel = () => post(s, `/api/apps/google/outbox/${id}/cancel`)
    const now = () => post(s, `/api/apps/google/outbox/${id}/send-now`)
    const [x, y] = await Promise.all(cancelFirst ? [cancel(), now()] : [now(), cancel()])
    const [c, n] = cancelFirst ? [x!, y!] : [y!, x!]
    assert.deepEqual([c.status, n.status].sort(), [200, 409])
    assert.equal(sends().length, c.status === 200 ? 0 : 1)
    assert.equal(outbox(s.ctx).get(id)!.status, c.status === 200 ? 'cancelled' : 'sent')
    if (c.status !== 200) assert.equal((await post(s, `/api/apps/google/outbox/${id}/cancel`)).status, 409) // after the send completed
    s.cleanup()
  }
})

test('restart mid-hold: held-not-due stays held, due sends once, a row left "sending" becomes failed "Interrupted" and is never resent, old rows go stale', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com')
  const now = Date.now()
  const mkRow = (id: string, status: Held['status'], dueAt: number): Held => {
    const entryId = s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'outbox', id, pluginId: 'google', summary: id, dueAt, status: 'held', from: { email: 'a@x.com', color: 'blue' }, to: ['p@y.com'], subject: id, preview: '' } as never).entryId
    return outbox(s.ctx).put({ id, agentId: s.main.id, tAgentId: s.main.id, entryId, accountId: 'a', to: ['p@y.com'], subject: id, body: 'b', dueAt, status })
  }
  mkRow('future', 'held', now + 60_000)
  mkRow('due', 'held', now - 1000)
  mkRow('mid', 'sending', now - 1000)
  mkRow('old', 'held', now - STALE_MS - 1000)
  mkRow('done', 'sent', now - 1000)
  // the "restarted" server: nothing in flight, rows from the previous run
  await sweep(s.ctx, now)
  const st = (id: string) => outbox(s.ctx).get(id)!
  assert.deepEqual(['future', 'due', 'mid', 'old', 'done'].map((i) => st(i).status), ['held', 'sent', 'failed', 'stale', 'sent'])
  assert.match(s.entry(st('mid').entryId).error, /Interrupted/)
  assert.equal(sends().length, 1)
  assert.match(Buffer.from(sends()[0]!.body.raw, 'base64url').toString(), /Subject: due/)
  await sweep(s.ctx, now + 1000); await sweep(s.ctx, now + 2000)
  assert.equal(sends().length, 1) // nothing is resent
  assert.equal(st('mid').status, 'failed')
  await sweep(s.ctx, now + 120_000) // the future one is due later: sent once
  assert.equal(sends().length, 2)
  s.cleanup()
})

test('race: removing the account during an in-flight send does not bring its outbox row back', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com')
  sendDelay = 40
  await queue(s)
  const h = row(s)
  const p = post(s, `/api/apps/google/outbox/${h.id}/send-now`)
  await waitFor(() => outbox(s.ctx).get(h.id)?.status === 'sending')
  clearOutbox(s.ctx, 'a') // what removing the account does
  assert.equal(outbox(s.ctx).list().length, 0)
  assert.equal((await p).status, 200)
  assert.equal(outbox(s.ctx).list().length, 0) // setStatus did not re-put the deleted row
  assert.equal(s.entry(h.entryId).status, 'sent') // the card still tells the truth
  s.cleanup()
})

// ============ 5. OAuth ============
test('oauth: two flows started together and finished in reverse order use their own verifier and redirectUri and make two accounts', async () => {
  const s = mk()
  const f1 = await s.start(5001), f2 = await s.start(5002)
  const q = (u: string) => new URL(u).searchParams
  assert.notEqual(q(f1.url).get('state'), q(f2.url).get('state'))
  assert.notEqual(q(f1.url).get('code_challenge'), q(f2.url).get('code_challenge'))
  assert.equal((await s.finish(f2.url, 'b')).status, 200)
  const a1Before = (await s.finish(f1.url, 'a'))
  assert.equal(a1Before.status, 200)
  const tokens = calls.filter((c) => c.url.pathname === '/token' && c.form!.grant_type === 'authorization_code').map((c) => c.form!)
  for (const [t, f] of [[tokens[0]!, f2], [tokens[1]!, f1]] as const) {
    assert.equal(t.redirect_uri, q(f.url).get('redirect_uri'))
    assert.equal(createHash('sha256').update(t.code_verifier!).digest('base64url'), q(f.url).get('code_challenge'))
  }
  assert.deepEqual(accounts(s.ctx).list().map((a) => a.id).sort(), ['sa', 'sb'])
  s.cleanup()
})

test('oauth: adding a second account never changes the first; a state is single-use; unknown and expired states fail', async () => {
  const s = mk()
  await s.signIn('a')
  const first = accounts(s.ctx).get('sa')!
  await s.signIn('b')
  assert.deepEqual(accounts(s.ctx).get('sa'), first) // id, color, refresh, connectedAt: all untouched
  assert.equal(open(s.ctx.cfg.dataRoot, first.refresh), 'ref-a')
  const f = await s.start()
  assert.equal((await s.finish(f.url, 'c')).status, 200)
  const again = await s.finish(f.url, 'c')
  assert.ok(!again.ok)
  assert.match(JSON.stringify(await again.json()), /expired or unknown/)
  assert.ok(!(await s.finish('', 'c', 'not-a-state')).ok)
  const old = await s.start()
  const now = Date.now
  Date.now = () => now() + 11 * 60_000
  try { assert.ok(!(await s.finish(old.url, 'c')).ok) } finally { Date.now = now }
  assert.equal(accounts(s.ctx).list().length, 3)
  s.cleanup()
})

test('oauth: Reconnect as the same person replaces only that token and clears invalid; picking a DIFFERENT person leaves the original untouched and invalid', async () => {
  const s = mk()
  await s.signIn('a'); await s.signIn('b')
  const mark = (id: string) => accounts(s.ctx).put({ ...accounts(s.ctx).get(id)!, invalid: true })
  const b0 = accounts(s.ctx).get('sb')!
  mark('sa')
  const f = await s.start(5555, 'sa')
  assert.equal(new URL(f.url).searchParams.get('login_hint'), 'a@x.com')
  assert.equal((await s.finish(f.url, 'a')).status, 200)
  const a1 = accounts(s.ctx).get('sa')!
  assert.equal(a1.invalid, undefined)
  assert.equal(open(s.ctx.cfg.dataRoot, a1.refresh), 'ref-a')
  assert.deepEqual(accounts(s.ctx).get('sb'), b0)
  // Reconnect for a, but the owner signs in as c: a stays as it was (still invalid), c is added
  mark('sa')
  const a2 = accounts(s.ctx).get('sa')!
  const f2 = await s.start(5555, 'sa')
  assert.equal((await s.finish(f2.url, 'c')).status, 200)
  assert.deepEqual(accounts(s.ctx).get('sa'), a2)
  assert.equal(accounts(s.ctx).get('sa')!.invalid, true)
  assert.deepEqual(accounts(s.ctx).list().map((a) => a.id).sort(), ['sa', 'sb', 'sc'])
  // ...and picking b updates b's row only
  const f3 = await s.start(5555, 'sa')
  assert.equal((await s.finish(f3.url, 'b')).status, 200)
  assert.equal(accounts(s.ctx).get('sa')!.invalid, true)
  assert.equal(accounts(s.ctx).list().length, 3)
  // unknown account id
  const bad = await s.start(5555, 'ghost')
  assert.match(bad.error ?? JSON.stringify(bad), /no longer connected/)
  assert.equal(new URL((await s.start(5555)).url).searchParams.get('login_hint'), null)
  s.cleanup()
})

test('oauth: at most 20 pending sign-ins; the oldest is dropped', async () => {
  const s = mk()
  const flows: string[] = []
  for (let i = 0; i < 22; i++) flows.push((await s.start(6000 + i)).url)
  assert.ok(!(await s.finish(flows[0]!, 'a')).ok)
  assert.ok(!(await s.finish(flows[1]!, 'a')).ok)
  assert.equal((await s.finish(flows[21]!, 'a')).status, 200)
  assert.equal((await s.finish(flows[2]!, 'b')).status, 200)
  s.cleanup()
})

test('oauth: a Reconnect that lands during an in-flight refresh keeps its NEW token (the stale refresh failure never overwrites or invalidates it)', async () => {
  const s = mk()
  await s.signIn('a') // id 'sa', refresh 'ref-a'
  badRefresh.add('ref-a')
  tokenDelay = 40
  const p = accessToken(s.ctx, 'sa', true).catch((e: Error) => e)
  await waitFor(() => calls.some((c) => c.form?.refresh_token === 'ref-a'))
  saveAccount(s.ctx, { sub: 'sa', email: 'a@x.com', refresh: 'ref-new' })
  const e = await p
  assert.ok(e instanceof Error)
  assert.match(e.message, /reconnected/)
  const a = accounts(s.ctx).get('sa')!
  assert.equal(open(s.ctx.cfg.dataRoot, a.refresh), 'ref-new')
  assert.equal(a.invalid, undefined)
  assert.equal(s.ctx.audit.list({ limit: 500 }).filter((x) => x.kind === 'google_invalid_grant').length, 0)
  // without a Reconnect the same failure still marks it
  badRefresh.add('ref-new'); tokenDelay = 0
  await assert.rejects(accessToken(s.ctx, 'sa', true), /sign in again/)
  assert.equal(accounts(s.ctx).get('sa')!.invalid, true)
  s.cleanup()
})

test('oauth: PATCH never puts a stale row (a Reconnect during the request body keeps its new token)', async () => {
  const s = mk()
  await s.signIn('a')
  const body = JSON.stringify({ label: 'Work' })
  const stream = new ReadableStream<Uint8Array>({ start(c) { setTimeout(() => { c.enqueue(new TextEncoder().encode(body)); c.close() }, 40) } })
  const p = s.app.request(new Request('http://localhost/api/apps/google/accounts/sa', { method: 'PATCH', headers: { ...H, 'content-type': 'application/json' }, body: stream, duplex: 'half' } as RequestInit))
  await new Promise((r) => setTimeout(r, 10))
  saveAccount(s.ctx, { sub: 'sa', email: 'a@x.com', refresh: 'ref-new' })
  assert.equal((await p).status, 200)
  const a = accounts(s.ctx).get('sa')!
  assert.equal(a.label, 'Work')
  assert.equal(open(s.ctx.cfg.dataRoot, a.refresh), 'ref-new')
  s.cleanup()
})

// ============ 6. composer safety ============
test('threadContext returns plain text only: scripts and tracking pixels in the email HTML do not survive as markup', async () => {
  const s = mk()
  put(s, 'a', 'a@x.com')
  const html = '<div>hi<script>alert(1)</script><style>p{}</style><img src="https://tracker/p.gif"><iframe src="//evil"></iframe>there <a href="javascript:x()" onclick="y()">click</a></div>'
  apiFor = () => ({ messages: [{ id: 'm', payload: { mimeType: 'text/html', body: { data: b64(html) } } }] })
  const r = await threadContext(s.ctx, 'a', 'T1')
  assert.equal(r.quoted, 'hithere click')
  assert.ok(!/<|>/.test(r.quoted!))
  s.cleanup()
})
