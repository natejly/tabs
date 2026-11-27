import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { createApp } from './http.js'
import { net } from './plugins/google/client.js'
import { validateEdits } from './plugins/google/calendar.js'
import { accounts, FULL_PERMS, LEGACY_SCOPES, sealRefresh } from './plugins/google/client.js'
import { drafts } from './plugins/google/widgets.js'
import { HOLD_MS, outbox, sweep } from './plugins/google/outbox.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import { widgetPoster } from './toolpipeline.js'
import type { ToolCtx } from './tools/types.js'

type Req = { url: URL; method: string; body: any }
let calls: Req[] = []
let handler: (r: Req) => { status?: number; json?: unknown } | undefined = () => undefined
const realFetch = net.fetch
const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }

beforeEach(() => {
  calls = []
  handler = () => undefined
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'csecret'
  net.fetch = async (input, init) => {
    const url = new URL(String(input))
    const raw = typeof init?.body === 'string' ? init.body : ''
    const ct = (init?.headers as Record<string, string> | undefined)?.['content-type'] ?? ''
    const body = ct.includes('json') ? JSON.parse(raw) : ct.includes('x-www-form') ? Object.fromEntries(new URLSearchParams(raw)) : undefined
    const req: Req = { url, method: init?.method ?? 'GET', body }
    calls.push(req)
    let r = handler(req)
    if (!r && url.href.startsWith('https://oauth2.googleapis.com/token')) r = { json: { access_token: 'tok', expires_in: 3600, refresh_token: 'r' } }
    if (!r && url.host === 'openidconnect.googleapis.com') r = { json: { email: 'me@example.com' } }
    r ??= { status: 404, json: { error: { message: `unhandled ${req.method} ${url.href}` } } }
    const status = r.status ?? 200
    return new Response(status === 204 ? null : JSON.stringify(r.json ?? {}), { status, headers: { 'content-type': 'application/json' } })
  }
})
afterEach(() => { net.fetch = realFetch })

async function mk(script: ConstructorParameters<typeof FakeClaude>[0] = []) {
  const fake = new FakeClaude(script)
  const m = makeCtx(fake)
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'google'] })
  const post = (p: string, body?: unknown) => app.request(p, { method: 'POST', headers: H, body: JSON.stringify(body ?? {}) })
  const start = (await (await post('/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/callback' })).json()) as { url: string }
  await post('/api/apps/google/connect', { step: 'finish', code: 'c', state: new URL(start.url).searchParams.get('state') })
  for (const a of accounts(m.ctx).list()) accounts(m.ctx).put({ ...a, perms: FULL_PERMS, granted: LEGACY_SCOPES }) // a new account is Read; these tests exercise every tool
  const t = { agent: m.ctx.agents.get(main.id)!, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }
  const run = (name: string, input: Record<string, unknown>) => {
    const turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    const c: ToolCtx = { ctx: m.ctx, t, signal: new AbortController().signal, toolUseId: 'tu', toolEntryId: '', authorizedBy: 'standing', tail() {}, attach() {}, source: 'user', isChild: false, turn, widget: widgetPoster(m.ctx, 'google', t, turn, 'tu') }
    return m.ctx.plugins.get('google')!.tools.find((x) => x.name === name)!.run(input, c)
  }
  const cards = (type?: string): Entry[] => m.ctx.tx.page(main.id).filter((e) => e.body.kind === 'widget' && (!type || e.body.type === type))
  const act = (e: Entry, action: string, input?: unknown) => post(`/api/widgets/${e.entryId}/action`, { action, input })
  const state = (e: Entry) => { const b = m.ctx.tx.get(e.entryId)!.body; return b.kind === 'widget' ? b : (() => { throw new Error('not widget') })() }
  return { ...m, fake, app, main, post, run, cards, act, state }
}
const msg = (id: string, o: Record<string, unknown> = {}) => ({
  id, threadId: `th${id}`, snippet: 'Lunch Friday?', labelIds: ['INBOX', 'UNREAD'], internalDate: '1761000000000',
  payload: { headers: [{ name: 'From', value: '"Sam Lee" <sam@x.com>' }, { name: 'Subject', value: 'Lunch <b>Friday</b>' }, { name: 'Date', value: 'Tue' }] }, ...o,
})

test('gmail_search posts at most 5 email cards; text result is the plain row list', async () => {
  const s = await mk()
  handler = (r) => {
    if (r.url.pathname.endsWith('/messages')) return { json: { messages: Array.from({ length: 7 }, (_, k) => ({ id: `m${k}` })) } }
    const id = r.url.pathname.split('/').pop()!
    return { json: msg(id) }
  }
  const out = JSON.parse(await s.run('gmail_search', { query: 'x' }))
  assert.equal(out.length, 7)
  assert.deepEqual(out[0], { id: 'm0', threadId: 'thm0', from: '"Sam Lee" <sam@x.com>', subject: 'Lunch <b>Friday</b>', date: 'Tue', snippet: 'Lunch Friday?' })
  const cs = s.cards('google.email')
  assert.equal(cs.length, 5)
  const b = cs[0]!.body as { data: any; fallback: string }
  assert.deepEqual([b.data.from, b.data.unread, b.data.id], [{ name: 'Sam Lee', email: 'sam@x.com' }, true, 'm0'])
  assert.ok(b.fallback.length <= 600 && !/[<>]/.test(b.fallback))
  s.cleanup()
})

test('archive runs gmail_modify with the stored id, ignoring the client; card becomes Archived', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('/messages/batchModify') ? { json: {} } : r.url.pathname.endsWith('/messages') ? { json: { messages: [{ id: 'STORED' }] } } : { json: msg('STORED') })
  await s.run('gmail_search', { query: 'x' })
  const card = s.cards('google.email')[0]!
  const r = await s.act(card, 'archive', { id: 'EVIL', ids: ['EVIL'] })
  assert.equal(r.status, 200)
  const mod = calls.find((c) => c.url.pathname.endsWith('batchModify'))!
  assert.deepEqual(mod.body, { ids: ['STORED'], addLabelIds: [], removeLabelIds: ['INBOX'] })
  assert.equal(s.state(card).note, 'Archived')
  assert.equal(s.state(card).state, 'done')
  s.cleanup()
})

test('archive of a vanished message fails cleanly and the card stays active', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('batchModify') ? { status: 404, json: { error: { message: 'Requested entity was not found.' } } } : r.url.pathname.endsWith('/messages') ? { json: { messages: [{ id: 'A' }] } } : { json: msg('A') })
  await s.run('gmail_search', { query: 'x' })
  const card = s.cards()[0]!
  const r = await s.act(card, 'archive')
  assert.equal(r.status, 500)
  assert.match(((await r.json()) as any).error, /That message is gone/)
  assert.equal(s.state(card).state, 'active')
  s.cleanup()
})

test('reply drafts through gmail_draft and posts a draft card; the email card stays active', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('/drafts') ? { json: { id: 'D1' } } : r.url.pathname.endsWith('/messages') ? { json: { messages: [{ id: 'A' }] } } : { json: msg('A') })
  await s.run('gmail_search', { query: 'x' })
  const email = s.cards('google.email')[0]!
  assert.equal((await s.act(email, 'reply', { body: '' })).status, 400)
  assert.equal((await s.act(email, 'reply', { body: 'Sounds good', to: 'evil@x.com' })).status, 200)
  const d = drafts(s.ctx).get('D1')!
  assert.deepEqual([d.to, d.subject, d.body, d.threadId], [['sam@x.com'], 'Re: Lunch <b>Friday</b>', 'Sounds good', 'thA'])
  assert.equal(s.cards('google.draft').length, 1)
  assert.equal(s.state(email).state, 'active')
  s.cleanup()
})

test('draft: save updates the row and the Gmail draft; send queues the hold with the saved body, nothing is sent early, second send 409', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.includes('/drafts') ? { json: { id: 'D1' } } : { json: {} })
  await s.run('gmail_draft', { to: 'a@b.co', subject: 'Hi', body: 'v1' })
  const card = s.cards('google.draft')[0]!
  assert.equal((await s.act(card, 'save', { body: 'v2', subject: 'Hello' })).status, 200)
  assert.equal(drafts(s.ctx).get('D1')!.body, 'v2')
  assert.ok(calls.some((c) => c.method === 'PUT' && c.url.pathname.endsWith('/drafts/D1')))
  assert.equal((s.state(card).data as any).body, 'v2')
  assert.equal((await s.act(card, 'save', { to: 'not an address' })).status, 400)
  const r = await s.act(card, 'send')
  assert.equal(r.status, 200)
  const [held] = outbox(s.ctx).list()
  assert.deepEqual([held!.to, held!.subject, held!.body, held!.status], [['a@b.co'], 'Hello', 'v2', 'held'])
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.pathname.endsWith('/drafts/D1')))
  assert.equal(drafts(s.ctx).get('D1'), undefined)
  assert.equal(s.state(card).state, 'done')
  await sweep(s.ctx, Date.now() + HOLD_MS - 5000)
  assert.ok(!calls.some((c) => c.url.pathname.endsWith('/messages/send')))
  assert.equal((await s.act(card, 'send')).status, 409)
  assert.equal(outbox(s.ctx).list().length, 1)
  s.cleanup()
})

test('draft: send is 403 when gmail_send is blocked; discard deletes the draft', async () => {
  const s = await mk()
  handler = () => ({ json: { id: 'D1' } })
  await s.run('gmail_draft', { to: 'a@b.co', subject: 'Hi', body: 'v1' })
  const card = s.cards('google.draft')[0]!
  s.ctx.settings.put({ ...s.ctx.settings.get(), toolPolicy: { gmail_send: 'block' } }, 'owner')
  assert.equal((await s.act(card, 'send')).status, 403)
  assert.equal(outbox(s.ctx).list().length, 0)
  assert.equal((await s.act(card, 'discard')).status, 200)
  assert.equal(drafts(s.ctx).list().length, 0)
  assert.equal(s.state(card).note, 'Discarded')
  s.cleanup()
})

const event = (o: Record<string, unknown> = {}) => ({
  id: 'e1', summary: 'Standup', start: { dateTime: '2026-10-21T09:00:00-04:00' }, end: { dateTime: '2026-10-21T09:30:00-04:00' }, htmlLink: 'https://calendar.google.com/event?eid=x',
  attendees: [{ email: 'boss@x.com', responseStatus: 'accepted' }, { email: 'me@example.com', responseStatus: 'needsAction', self: true }], organizer: { email: 'boss@x.com' }, ...o,
})

test('calendar_events posts one agenda and the text is unchanged; created event card has invitee data', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('/calendarList') ? undefined : { json: { items: [event(), event({ id: 'e2', summary: 'Lunch', start: { date: '2026-10-21' }, end: { date: '2026-10-22' } })] } })
  const out = JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' }))
  assert.deepEqual(out.find((e: any) => e.id === 'e1'), { id: 'e1', title: 'Standup', start: '2026-10-21T09:00:00-04:00', end: '2026-10-21T09:30:00-04:00', attendees: ['boss@x.com', 'me@example.com'], link: 'https://calendar.google.com/event?eid=x', calendar: 'Calendar' })
  assert.equal(s.cards('google.agenda').length, 1)
  assert.match((s.cards('google.agenda')[0]!.body as any).fallback, /^2026-10-21: /)
  handler = () => ({ json: event() })
  await s.run('calendar_create', { title: 'Standup', start: '2026-10-21T09:00', end: '2026-10-21T09:30' })
  const ev = (s.cards('google.event')[0]!.body as any).data
  assert.deepEqual([ev.myResponse, ev.organizerIsMe, ev.attendees[0].status], ['needsAction', false, 'accepted'])
  s.cleanup()
})

test('rsvp sends the right status; refused for the organizer', async () => {
  const s = await mk()
  handler = (r) => (r.method === 'PATCH' ? { json: event({ attendees: [{ email: 'me@example.com', responseStatus: 'accepted', self: true }] }) } : { json: event() })
  await s.run('calendar_create', { title: 'x', start: '2026-10-21T09:00', end: '2026-10-21T09:30' })
  const card = s.cards('google.event')[0]!
  assert.equal((await s.act(card, 'rsvp', { response: 'sure' })).status, 400)
  assert.equal((await s.act(card, 'rsvp', { response: 'yes' })).status, 200)
  const patch = calls.find((c) => c.method === 'PATCH')!
  assert.equal(patch.url.searchParams.get('sendUpdates'), 'all')
  assert.deepEqual(patch.body.attendees.map((a: any) => [a.email, a.responseStatus]), [['boss@x.com', 'accepted'], ['me@example.com', 'accepted']])
  assert.equal((s.state(card).data as any).myResponse, 'accepted')
  handler = () => ({ json: event({ organizer: { self: true, email: 'me@example.com' } }) })
  await s.run('calendar_create', { title: 'mine', start: '2026-10-21T09:00', end: '2026-10-21T09:30' })
  const mine = s.cards('google.event')[1]!
  calls = []
  assert.equal((await s.act(mine, 'rsvp', { response: 'yes' })).status, 400)
  assert.ok(!calls.some((c) => c.method === 'PATCH'))
  s.cleanup()
})

// #1216: tasks_list asks Google for open tasks only (showCompleted=false), so completed ones neither show nor eat the cap.
test('tasks: card and text list open only; toggle refuses foreign ids and patches one row', async () => {
  const s = await mk()
  const items = [{ id: 't1', title: 'Milk', status: 'needsAction' }, { id: 't2', title: 'Invoice', status: 'completed' }]
  handler = (r) => (r.method === 'PATCH' ? { json: { id: 'x' } } : { json: { items: r.url.searchParams.get('showCompleted') === 'false' ? items.filter((k) => k.status !== 'completed') : items } })
  assert.deepEqual(JSON.parse(await s.run('tasks_list', {})), [{ id: 't1', title: 'Milk', status: 'needsAction' }])
  assert.equal(calls.find((c) => c.url.pathname.endsWith('/tasks'))!.url.searchParams.get('showCompleted'), 'false')
  const card = s.cards('google.tasks')[0]!
  assert.deepEqual((card.body as any).data.tasks.map((k: any) => k.done), [false])
  assert.equal((await s.act(card, 'toggle', { taskId: 'zzz', done: true })).status, 400)
  assert.equal((await s.act(card, 'toggle', { taskId: 't2', done: false })).status, 400)
  assert.equal((await s.act(card, 'toggle', { taskId: 't1', done: true })).status, 200)
  const p = calls.find((c) => c.method === 'PATCH')!
  assert.deepEqual(p.body, { status: 'completed' })
  assert.ok(p.url.pathname.endsWith('/tasks/t1'))
  assert.deepEqual((s.state(card).data as any).tasks.map((k: any) => k.done), [true])
  assert.equal((await s.act(card, 'toggle', { taskId: 't1', done: false })).status, 200)
  assert.deepEqual(calls.filter((c) => c.method === 'PATCH').at(-1)!.body, { status: 'needsAction', completed: null })
  s.cleanup()
})

test('after disconnect, old cards answer that Google is disconnected', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('/messages') ? { json: { messages: [{ id: 'A' }] } } : { json: msg('A') })
  await s.run('gmail_search', { query: 'x' })
  const card = s.cards()[0]!
  assert.equal((await s.post('/api/apps/google/disconnect')).status, 200)
  const r = await s.act(card, 'archive')
  assert.equal(r.status, 409)
  assert.match(((await r.json()) as any).error, /disconnected/)
  s.cleanup()
})

test('widget data is parsed: bad or hostile fields are trimmed, foreign links dropped', async () => {
  const s = await mk()
  const parse = s.ctx.plugins.get('google')!.widgets!['google.email']!.parse
  const d = parse({ id: 'a', threadId: 't', from: { email: 'x@y.z' }, subject: 's'.repeat(999), snippet: 'n'.repeat(999), date: 1, unread: 1, url: 'javascript:alert(1)', extra: 1 }) as any
  assert.deepEqual([d.subject.length, d.snippet.length, d.url, 'extra' in d], [300, 200, undefined, false])
  assert.equal((parse({ id: 'a', threadId: 't', from: { email: 'x@y.z' }, subject: 's', date: 1, url: 'https://evil.com/x' }) as any).url, undefined)
  assert.throws(() => parse({ id: 1 }))
  s.cleanup()
})

// ---- edge cases ----
import { fromHeader, safeUrl, PREVIEW_MAX } from './plugins/google/widgets.js'

const mkDraft = async (s: Awaited<ReturnType<typeof mk>>, body = 'v1') => {
  handler = (r) => (r.url.pathname.includes('/drafts') ? { json: { id: 'D1' } } : { json: {} })
  await s.run('gmail_draft', { to: 'a@b.co', subject: 'Hi', body })
  return s.cards('google.draft').at(-1)!
}

test('draft save: a bad or empty recipient list is a 400 and changes nothing', async () => {
  const s = await mk()
  const card = await mkDraft(s)
  calls = []
  for (const to of ['not an address', '', ' , ', 'a@b.co, nope', 'x'.repeat(2001)]) {
    const st = (await s.act(card, 'save', { to, body: 'v2' })).status
    assert.equal(st, 400, `to=${to.slice(0, 20)}`)
  }
  assert.equal(drafts(s.ctx).get('D1')!.body, 'v1')
  assert.ok(!calls.some((c) => c.method === 'PUT'))
  assert.equal(s.state(card).state, 'active')
  s.cleanup()
})

test('draft save: header injection in subject is folded, body over 20 KB is rejected', async () => {
  const s = await mk()
  const card = await mkDraft(s)
  assert.equal((await s.act(card, 'save', { subject: 'Hi\r\nBcc: evil@x.com', body: 'ok' })).status, 200)
  const put = calls.filter((c) => c.method === 'PUT').at(-1)!
  const raw = Buffer.from(put.body.message.raw, 'base64url').toString()
  assert.ok(!/^Bcc:/m.test(raw))
  assert.equal((await s.act(card, 'save', { body: 'x'.repeat(20_001) })).status, 400)
  s.cleanup()
})

test('draft save: an unedited 4 KB preview never overwrites a longer stored body', async () => {
  const s = await mk()
  const long = 'abcdefghij'.repeat(1000) // 10 KB
  const card = await mkDraft(s, long)
  assert.equal((s.state(card).data as any).body.length, PREVIEW_MAX)
  assert.equal((await s.act(card, 'save', { body: (s.state(card).data as any).body, subject: 'New' })).status, 200)
  assert.equal(drafts(s.ctx).get('D1')!.body, long)
  assert.equal(drafts(s.ctx).get('D1')!.subject, 'New')
  assert.equal((await s.act(card, 'save', { body: 'short' })).status, 200)
  assert.equal(drafts(s.ctx).get('D1')!.body, 'short')
  s.cleanup()
})

test('draft: send/save with the row gone is 409 and the card stays active; halted send is 403; Gmail delete failure still queues', async () => {
  const s = await mk()
  const card = await mkDraft(s)
  s.ctx.settings.setHalted(true)
  assert.equal((await s.act(card, 'send')).status, 403)
  assert.equal(outbox(s.ctx).list().length, 0)
  s.ctx.settings.setHalted(false)
  handler = (r) => (r.method === 'DELETE' ? { status: 500, json: { error: { message: 'boom' } } } : { json: {} })
  assert.equal((await s.act(card, 'send')).status, 200)
  assert.equal(outbox(s.ctx).list().length, 1)
  const c2 = await mkDraft(s)
  drafts(s.ctx).del('D1')
  assert.equal((await s.act(c2, 'send')).status, 409)
  assert.equal((await s.act(c2, 'save', { body: 'x' })).status, 409)
  assert.equal(s.state(c2).state, 'active')
  assert.equal(outbox(s.ctx).list().length, 1)
  s.cleanup()
})

test('draft: two concurrent sends queue exactly one message', async () => {
  const s = await mk()
  const card = await mkDraft(s)
  const rs = await Promise.all([s.act(card, 'send'), s.act(card, 'send')])
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409])
  assert.equal(outbox(s.ctx).list().length, 1)
  s.cleanup()
})

test('draft: gmail_draft with a body over 20 KB is refused or capped, and the card preview is 4 KB', async () => {
  const s = await mk()
  handler = () => ({ json: { id: 'D9' } })
  await s.run('gmail_draft', { to: 'a@b.co', subject: 'Big', body: 'z'.repeat(30_000) }).catch(() => {})
  const row = drafts(s.ctx).get('D9')
  if (row) assert.ok(row.body.length <= 20_000)
  for (const c of s.cards('google.draft')) assert.ok(((c.body as any).data.body as string).length <= PREVIEW_MAX)
  s.cleanup()
})

test('rsvp: missing or odd response is 400 and sends nothing; an event with no self attendee has no RSVP', async () => {
  const s = await mk()
  handler = () => ({ json: event() })
  await s.run('calendar_create', { title: 'x', start: '2026-10-21T09:00', end: '2026-10-21T09:30' })
  handler = () => ({ json: event({ attendees: [{ email: 'boss@x.com', responseStatus: 'accepted' }] }) })
  await s.run('calendar_create', { title: 'y', start: '2026-10-21T09:00', end: '2026-10-21T09:30' })
  const [a, b] = s.cards('google.event')
  calls = []
  for (const input of [undefined, {}, { response: 'YES' }, { response: 5 }, { response: 'accepted' }]) assert.equal((await s.act(a!, 'rsvp', input)).status, 400)
  assert.equal((await s.act(b!, 'rsvp', { response: 'yes' })).status, 400)
  assert.ok(!calls.some((c) => c.method === 'PATCH'))
  s.cleanup()
})

test('tasks toggle: bad done type, missing taskId and a Google error leave the card unchanged', async () => {
  const s = await mk()
  handler = () => ({ json: { items: [{ id: 't1', title: 'Milk', status: 'needsAction' }] } })
  await s.run('tasks_list', {})
  const card = s.cards('google.tasks')[0]!
  for (const input of [{ taskId: 't1' }, { taskId: 't1', done: 'yes' }, { done: true }, {}, undefined]) assert.equal((await s.act(card, 'toggle', input)).status, 400)
  handler = (r) => (r.method === 'PATCH' ? { status: 500, json: { error: { message: 'down' } } } : { json: { items: [] } })
  assert.ok((await s.act(card, 'toggle', { taskId: 't1', done: true })).status >= 500)
  assert.deepEqual((s.state(card).data as any).tasks.map((k: any) => k.done), [false])
  assert.equal(s.state(card).state, 'active')
  s.cleanup()
})

test('agenda: 40 events are kept, an empty day reads nothing scheduled, fallback is within 600 and has no tags', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('/calendarList') ? undefined : { json: { items: Array.from({ length: 40 }, (_, i) => event({ id: `e${i}`, summary: `<b>Meeting ${i}</b> ${'x'.repeat(50)}` })) } })
  await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' })
  const a = s.cards('google.agenda')[0]!.body as any
  assert.equal(a.data.events.length, 40)
  assert.ok(a.fallback.length <= 600 && !/[<>]/.test(a.fallback))
  handler = () => ({ json: { items: [] } })
  await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' })
  assert.match((s.cards('google.agenda')[1]!.body as any).fallback, /nothing scheduled/)
  s.cleanup()
})

test('tool-posted cards are skipped on quiet turns and the tool text is unchanged', async () => {
  const s = await mk()
  handler = () => ({ json: { items: [{ id: 't1', title: 'Milk', status: 'needsAction' }] } })
  const t = { agent: s.ctx.agents.get(s.main.id)!, tAgentId: s.main.id, tSessionId: s.main.currentSessionId, mSessionId: s.main.currentSessionId }
  const turn = { quiet: true, tainted: false, sources: new Set<string>(), source: 'heartbeat' as const }
  const c = { ctx: s.ctx, t, signal: new AbortController().signal, toolUseId: 'q', toolEntryId: '', authorizedBy: 'standing', tail() {}, attach() {}, source: 'heartbeat', isChild: false, turn, widget: widgetPoster(s.ctx, 'google', t, turn, 'q') } as ToolCtx
  const out = await s.ctx.plugins.get('google')!.tools.find((x) => x.name === 'tasks_list')!.run({}, c)
  assert.deepEqual(JSON.parse(out), [{ id: 't1', title: 'Milk', status: 'needsAction' }])
  assert.equal(s.cards().length, 0)
  s.cleanup()
})

test('thread card: reply goes to the last sender, archive uses every stored id', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('/drafts') ? { json: { id: 'DT' } } : { json: {} })
  const t = { agent: s.ctx.agents.get(s.main.id)!, tAgentId: s.main.id, tSessionId: s.main.currentSessionId, mSessionId: s.main.currentSessionId }
  const turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
  widgetPoster(s.ctx, 'google', t, turn, 'x')('google.thread', { threadId: 'T', subject: 'Plan', count: 2, messages: [{ id: 'm1', from: { email: 'a@x.co' }, date: 1, snippet: 's' }, { id: 'm2', from: { email: 'b@x.co' }, date: 2, snippet: 's' }] }, 'fb')
  const card = s.cards('google.thread')[0]!
  assert.equal((await s.act(card, 'reply', { body: 'hi' })).status, 200)
  assert.deepEqual(drafts(s.ctx).get('DT')!.to, ['b@x.co'])
  assert.equal((await s.act(card, 'archive')).status, 200)
  assert.deepEqual(calls.find((c) => c.url.pathname.endsWith('batchModify'))!.body.ids, ['m1', 'm2'])
  s.cleanup()
})

test('safeUrl and fromHeader edge cases', () => {
  for (const u of ['http://mail.google.com/x', 'https://mail.google.com.evil.com/x', 'https://evil.com/?https://mail.google.com', 'https://user:pw@mail.google.com/x', 'https://mail.google.com:8443/x', 'javascript:alert(1)', 'data:text/html,hi', '//mail.google.com/x', '', 5, null]) assert.equal(safeUrl(u), undefined, String(u))
  assert.ok(safeUrl('https://mail.google.com/mail/u/0/#inbox'))
  assert.ok(safeUrl('https://docs.google.com/document/d/1'))
  assert.deepEqual(fromHeader('sam@x.com'), { email: 'sam@x.com' })
  assert.deepEqual(fromHeader('<sam@x.com>'), { email: 'sam@x.com' })
  assert.deepEqual(fromHeader('"Lee, Sam" <sam@x.com>'), { name: 'Lee, Sam', email: 'sam@x.com' })
  assert.deepEqual(fromHeader(''), { email: '' })
})

// ---- every calendar, the week card, the editable create/update preview ----
const CALS = [
  { id: 'me@example.com', summary: 'Me', primary: true, selected: true, backgroundColor: '#9fe1e7', accessRole: 'owner' },
  { id: 'work@group', summary: 'Work', summaryOverride: 'Work cal', selected: true, backgroundColor: '#fa573c', accessRole: 'writer' },
  { id: 'holidays', summary: 'Holidays', selected: false, backgroundColor: '#16a765', accessRole: 'reader' },
  { id: 'old', summary: 'Old', selected: true, hidden: true, backgroundColor: '#ff7537', accessRole: 'owner' },
]
const multi = (per: Record<string, unknown[]> = {}) => (r: Req) => {
  if (r.url.pathname.endsWith('/calendarList')) return { json: { items: CALS } }
  const m = /\/calendars\/([^/]+)\/events$/.exec(r.url.pathname)
  if (m && r.method === 'GET') return { json: { items: per[decodeURIComponent(m[1]!)] ?? [] } }
  return undefined
}
const at = (id: string, summary: string, h: number, d = '2026-10-21') => ({ id, summary, start: { dateTime: `${d}T${String(h).padStart(2, '0')}:00:00-04:00` }, end: { dateTime: `${d}T${String(h).padStart(2, '0')}:30:00-04:00` } })
const eventCalls = () => calls.filter((c) => c.method === 'GET' && c.url.pathname.endsWith('/events')).map((c) => decodeURIComponent(c.url.pathname.split('/')[4]!))

test('calendar_events queries every visible calendar, merges and tags them; hidden and unchecked ones are skipped; list is cached', async () => {
  const s = await mk()
  s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
  handler = multi({ 'me@example.com': [at('a', 'Mine', 10)], 'work@group': [at('b', 'Board', 9)] })
  const out = JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' }))
  assert.deepEqual(eventCalls().sort(), ['me@example.com', 'work@group'])
  assert.deepEqual(out.map((e: any) => [e.title, e.calendar]), [['Board', 'Work cal'], ['Mine', 'Me']])
  const d = (s.cards('google.agenda')[0]!.body as any).data
  assert.deepEqual(d.events.map((e: any) => [e.calendar, e.color]), [['Work cal', '#fa573c'], ['Me', '#9fe1e7']])
  calls = []
  await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' })
  assert.equal(calls.filter((c) => c.url.pathname.endsWith('/calendarList')).length, 0) // cached
  s.cleanup()
})
test('calendars filter takes names or ids and refuses unknown ones', async () => {
  const s = await mk()
  handler = multi({ 'work@group': [at('b', 'Board', 9)] })
  await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22', calendars: ['work cal'] })
  assert.deepEqual(eventCalls(), ['work@group'])
  calls = []
  await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22', calendars: ['holidays'] }) // the owner asked for it by name
  assert.deepEqual(eventCalls(), ['holidays'])
  await assert.rejects(s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22', calendars: ['nope'] }), /No calendar "nope".*Work cal/)
  s.cleanup()
})
test('calendar_freebusy asks for every visible calendar and tags the blocks', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('/freeBusy') ? { json: { calendars: { 'me@example.com': { busy: [{ start: '2026-10-21T14:00:00Z', end: '2026-10-21T15:00:00Z' }] }, 'work@group': { busy: [{ start: '2026-10-21T13:00:00Z', end: '2026-10-21T13:30:00Z' }] } } } } : multi()(r))
  const out = JSON.parse(await s.run('calendar_freebusy', { from: '2026-10-21', to: '2026-10-22' }))
  assert.deepEqual(calls.find((c) => c.url.pathname.endsWith('/freeBusy'))!.body.items, [{ id: 'me@example.com' }, { id: 'work@group' }])
  assert.deepEqual(out.busy.map((b: any) => b.calendar), ['Work cal', 'Me'])
  s.cleanup()
})
test('a multi-day range makes a week card; the Week button fetches Monday to Sunday', async () => {
  const s = await mk()
  s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
  handler = multi({ 'me@example.com': [at('a', 'Mon', 9, '2026-10-19')] })
  await s.run('calendar_events', { from: '2026-10-19', to: '2026-10-26' })
  const w = (s.cards('google.agenda')[0]!.body as any).data
  assert.deepEqual([w.view, w.days.length, w.days[0], w.days[6]], ['week', 7, '2026-10-19', '2026-10-25'])
  await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' })
  const day = s.cards('google.agenda')[1]!
  assert.equal((day.body as any).data.view, undefined)
  calls = []
  assert.equal((await s.act(day, 'week')).status, 200)
  const nd = (s.state(day).data as any)
  assert.deepEqual([nd.view, nd.days[0], nd.days[6]], ['week', '2026-10-19', '2026-10-25'])
  assert.equal(calls.find((c) => c.url.pathname.endsWith('/events'))!.url.searchParams.get('timeMin'), '2026-10-19T00:00:00-04:00')
  s.cleanup()
})

test('calendar_create review: proposed event among the real events of every calendar; edits are validated and become the input', async () => {
  const s = await mk()
  s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
  handler = multi({ 'me@example.com': [at('a', 'Standup', 10)], 'work@group': [at('b', 'Board', 11)] })
  const def = s.ctx.plugins.get('google')!.tools.find((x) => x.name === 'calendar_create')!
  const t = { agent: s.ctx.agents.get(s.main.id)!, tAgentId: s.main.id, tSessionId: s.main.currentSessionId, mSessionId: s.main.currentSessionId }
  const input = { title: 'Sync', start: '2026-10-21T10:00', end: '2026-10-21T10:30' }
  const rv = (await def.review!(s.ctx, t, input))!
  const d = rv.data as any
  assert.equal(rv.type, 'google.eventReview')
  assert.deepEqual([d.mode, d.date, d.proposed.start, d.proposed.calendarId], ['create', '2026-10-21', '2026-10-21T10:00:00-04:00', 'primary'])
  assert.deepEqual(d.events.map((e: any) => e.title), ['Standup', 'Board'])
  assert.deepEqual(d.calendars.map((c: any) => c.name), ['Me', 'Work cal']) // writable only
  const ok = rv.edit!({ title: ' Planning ', start: '2026-10-21T14:00', end: '2026-10-21T15:00', calendarId: 'work@group', attendees: ['a@b.co'], meet: true, location: 'HQ' })
  assert.deepEqual(ok, { ...input, title: 'Planning', start: '2026-10-21T14:00', end: '2026-10-21T15:00', calendarId: 'work@group', attendees: ['a@b.co'], meet: true, location: 'HQ' })
  for (const bad of [{ calendarId: 'holidays' }, { calendarId: 'random@x' }, { color: 'red' }, { title: '  ' }, { attendees: ['not-an-email'] }, { end: '2026-10-21T09:00' }, { start: '2026-10-21' }, { meet: 'yes' }, { description: 'x' }])
    assert.throws(() => rv.edit!(bad), (e: any) => e.status === 400, JSON.stringify(bad))
  s.cleanup()
})
test('calendar_update review keeps the event on its calendar; created event card carries that day for the grid', async () => {
  const s = await mk()
  s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
  handler = (r) => {
    if (r.method === 'GET' && r.url.pathname.endsWith('/events/e9')) return { json: { ...at('e9', 'Old name', 13), location: 'Room 1', attendees: [{ email: 'p@q.co' }], hangoutLink: 'https://meet.google.com/x' } }
    if (r.method === 'POST' && r.url.pathname.endsWith('/events')) return { json: at('n1', r.body.summary, 15) }
    return multi({ 'me@example.com': [at('e9', 'Old name', 13), at('a', 'Standup', 10)] })(r)
  }
  const def = s.ctx.plugins.get('google')!.tools.find((x) => x.name === 'calendar_update')!
  const t = { agent: s.ctx.agents.get(s.main.id)!, tAgentId: s.main.id, tSessionId: s.main.currentSessionId, mSessionId: s.main.currentSessionId }
  const rv = (await def.review!(s.ctx, t, { id: 'e9', title: 'New name' }))!
  const d = rv.data as any
  assert.deepEqual([d.proposed.id, d.proposed.title, d.proposed.location, d.proposed.attendees, d.proposed.meet, d.locked], ['e9', 'New name', 'Room 1', ['p@q.co'], true, { calendar: true, meet: true }])
  assert.deepEqual(d.events.map((e: any) => e.id), ['a']) // the event being changed is not shown twice
  assert.throws(() => rv.edit!({ calendarId: 'work@group' }), (e: any) => e.status === 400)
  await s.run('calendar_create', { title: 'Sync', start: '2026-10-21T15:00', end: '2026-10-21T15:30' })
  const g = (s.cards('google.event')[0]!.body as any).data.grid
  assert.deepEqual([g.date, g.tz, g.events.length > 0], ['2026-10-21', 'America/New_York', true])
  s.cleanup()
})

// ---- approval edits: security ----
const pendingApproval = async (s: Awaited<ReturnType<typeof mk>>) => {
  await waitFor(() => s.ctx.tx.page(s.main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
  const b = s.ctx.tx.page(s.main.id).find((e) => e.body.kind === 'approval' && e.body.status === 'pending')!.body
  return b.kind === 'approval' ? b : (() => { throw new Error('x') })()
}
const resolveWith = (s: Awaited<ReturnType<typeof mk>>, id: string, body: unknown, headers: Record<string, string> = H) =>
  s.app.request(`/api/approvals/${id}/resolve`, { method: 'POST', headers, body: JSON.stringify({ actionHash: s.ctx.approvals.pending().find((x) => x.approvalId === id)?.actionHash ?? "0".repeat(64), ...(body as object) }) })
const auditRows = (s: Awaited<ReturnType<typeof mk>>) =>
  (s.ctx.db as unknown as { prepare(q: string): { all(): { kind: string; data: string }[] } }).prepare('SELECT kind, data FROM audit ORDER BY seq').all().map((r) => ({ kind: r.kind, data: JSON.parse(r.data) }))

test('owner edits end to end: only the owner route edits; refused edits leave the card waiting; the edited input runs; audit has both versions; the model is told', async () => {
  const model = { title: 'Lunch', start: '2026-10-21T12:00', end: '2026-10-21T13:00', attendees: ['sam@x.com'], edits: { title: 'Model-supplied edit', attendees: ['evil@x.com'] } }
  const s = await mk([[toolUse('t1', 'calendar_create', model)], [text('done')]])
  s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
  handler = (r) => {
    if (r.method === 'POST' && r.url.pathname.endsWith('/events')) return { json: at('n1', r.body.summary, 12) }
    return multi({})(r)
  }
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm1', text: 'go' })
  const card = await pendingApproval(s)
  assert.equal(card.review?.type, 'google.eventReview')
  assert.equal(card.surface, 'outbound')
  // no token, no edit
  assert.equal((await resolveWith(s, card.approvalId, { resolution: 'allow-once', edits: { title: 'x' } }, { 'content-type': 'application/json' })).status, 401)
  // refused: Always allow with edits, a field outside the editable set, a tool name, a bad value, a calendar that is not the owner's; none of them settle the card
  for (const [body, re] of [
    [{ resolution: 'always', edits: { title: 'x' } }, /standing allow/],
    [{ resolution: 'allow-once', edits: { description: 'x' } }, /can't be edited/],
    [{ resolution: 'allow-once', edits: { name: 'gmail_send' } }, /can't be edited/],
    [{ resolution: 'allow-once', edits: { id: 'other' } }, /can't be edited/],
    [{ resolution: 'allow-once', edits: { attendees: ['nope'] } }, /email/],
    [{ resolution: 'allow-once', edits: { calendarId: 'someone@else.com' } }, /your calendars/],
    [{ resolution: 'allow-once', edits: { end: '2026-10-21T11:00' } }, /after the start/],
  ] as const) {
    const r = await resolveWith(s, card.approvalId, body)
    assert.equal(r.status, 400, JSON.stringify(body))
    assert.match(JSON.stringify(await r.json()), re)
  }
  assert.equal(s.ctx.tx.page(s.main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'), true)
  assert.equal(calls.some((c) => c.method === 'POST' && c.url.pathname.endsWith('/events')), false)
  // the owner adds an attendee (outbound already, so this very approval covers it) and renames
  const okEdit = await resolveWith(s, card.approvalId, { resolution: 'allow-once', edits: { title: 'Dinner', attendees: ['sam@x.co'] } })
  assert.equal(okEdit.status, 200, JSON.stringify(await okEdit.clone().json()))
  await s.ctx.loop.idle(s.main.id)
  const post = calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith('/events'))!
  assert.equal(post.body.summary, 'Dinner')
  assert.deepEqual(post.body.attendees, [{ email: 'sam@x.co' }]) // the model's `edits` key changed nothing
  assert.equal(post.url.searchParams.get('sendUpdates'), 'all')
  const done = s.ctx.tx.page(s.main.id)
  const ap = done.find((e) => e.body.kind === 'approval')!.body
  assert.deepEqual([ap.kind === 'approval' && ap.status, ap.kind === 'approval' && ap.edited], ['approved', ['title', 'attendees']])
  const tc = done.find((e) => e.body.kind === 'tool_call')!.body
  assert.equal(tc.kind === 'tool_call' && (tc.input as any).title, 'Dinner')
  assert.equal(s.fake.calls.length, 2)
  assert.match(JSON.stringify(s.fake.calls[1]!.messages), /The owner edited this before approving it: title \\"Lunch\\" -> \\"Dinner\\"/)
  // audit: the model's original in the request, the final input in the decision, edited keys named
  const rows = auditRows(s)
  const asked = rows.find((r) => r.kind === 'approval_requested')!.data
  const decided = rows.filter((r) => r.kind === 'approval_decided').at(-1)!.data
  assert.equal(asked.input.title, 'Lunch')
  assert.deepEqual([decided.edited, decided.input.title, decided.input.attendees, decided.input.start], [['title', 'attendees'], 'Dinner', ['sam@x.co'], '2026-10-21T12:00'])
  s.cleanup()
})

test('an approval without edits, and Approve with an empty or unchanged edit, runs the model input untouched', async () => {
  const s = await mk([[toolUse('t1', 'calendar_create', { title: 'Lunch', start: '2026-10-21T12:00', end: '2026-10-21T13:00', attendees: ['sam@x.com'] })], [text('done')]])
  handler = (r) => (r.method === 'POST' && r.url.pathname.endsWith('/events') ? { json: at('n1', r.body.summary, 12) } : multi({})(r))
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm1', text: 'go' })
  const card = await pendingApproval(s)
  assert.equal((await resolveWith(s, card.approvalId, { resolution: 'allow-once', edits: { title: 'Lunch' } })).status, 200) // same value: not an edit
  await s.ctx.loop.idle(s.main.id)
  assert.equal(calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith('/events'))!.body.summary, 'Lunch')
  const ap = s.ctx.tx.page(s.main.id).find((e) => e.body.kind === 'approval')!.body
  assert.equal(ap.kind === 'approval' && ap.edited, undefined)
  assert.doesNotMatch(JSON.stringify(s.fake.calls[1]!.messages), /owner edited/)
  s.cleanup()
})

test('end-after-start is checked on real instants, so DST days are right', () => {
  const NY = 'America/New_York'
  const ids = new Set(['primary'])
  const v = (e: Record<string, unknown>, input: Record<string, unknown> = { title: 't', start: '2026-03-08T01:30', end: '2026-03-08T04:00' }) => validateEdits(input, e, 'create', ids, { start: '2026-03-08T01:30:00-05:00', end: '2026-03-08T04:00:00-04:00' }, NY)
  assert.ok(v({ end: '2026-03-08T03:15' })) // spring forward: 1:30 EST to 3:15 EDT is 45 minutes
  assert.throws(() => v({ end: '2026-03-08T01:00' }), /after the start/)
  // an offset-carrying end is compared as an instant: 06:30Z is 1:30 EST, i.e. not after a 3:00 EDT start, although "06:30" > "03:00" as clock text
  assert.throws(() => v({ start: '2026-03-08T03:00', end: '2026-03-08T06:30:00Z' }), /after the start/)
  assert.ok(v({ start: '2026-03-08T03:00', end: '2026-03-08T07:30:00Z' }))
  // fall back: 12:30 to 03:00 spans 4.5 hours of elapsed time, still valid; same-hour repeat resolves to one offset, so equal text is refused
  assert.ok(v({ start: '2026-11-01T00:30', end: '2026-11-01T03:00' }))
  assert.throws(() => v({ start: '2026-11-01T02:00', end: '2026-11-01T02:00' }), /after the start/)
})

test('calendar list cache: 30 s TTL per account id; signing in again or another account never gets the old list', async () => {
  const s = await mk()
  handler = multi({})
  const id = accounts(s.ctx).list()[0]!.id
  const { calendars } = await import('./plugins/google/calendar.js')
  const listCalls = () => calls.filter((c) => c.url.pathname.endsWith('/calendarList')).length
  await calendars(s.ctx, id); await calendars(s.ctx, id)
  assert.equal(listCalls(), 1)
  const realNow = Date.now
  try {
    Date.now = () => realNow() + 31_000
    await calendars(s.ctx, id)
    assert.equal(listCalls(), 2) // TTL
    Date.now = realNow
    await calendars(s.ctx, id)
    assert.equal(listCalls(), 2)
    const a = accounts(s.ctx).get(id)!
    ;(s.ctx.store('google_account') as any).put({ ...a, email: 'other@example.com', connectedAt: a.connectedAt + 1 })
    await calendars(s.ctx, id)
    assert.equal(listCalls(), 3) // signed in again (new connectedAt)
    accounts(s.ctx).put({ id: 'second', email: 'second@example.com', color: 'teal', refresh: sealRefresh(s.ctx, 'r2'), connectedAt: 1 })
    await calendars(s.ctx, 'second') // another account id has its own list
    assert.equal(listCalls(), 4)
    ;(s.ctx.store('google_account') as any).del(id)
    await calendars(s.ctx, id)
    assert.equal(listCalls(), 5) // signed out: nothing served from the old account
  } finally { Date.now = realNow }
  s.cleanup()
})

test('free/busy-only calendars do not fail the call; unreadable ones are named, never reported as free', async () => {
  const s = await mk()
  s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
  const FB = [...CALS.slice(0, 2), { id: 'spouse', summary: 'Spouse', selected: true, backgroundColor: '#123456', accessRole: 'freeBusyReader' }]
  handler = (r) => {
    if (r.url.pathname.endsWith('/calendarList')) return { json: { items: FB } }
    if (r.url.pathname.endsWith('/freeBusy')) return { json: { calendars: { 'me@example.com': { busy: [] }, 'work@group': { errors: [{ reason: 'notFound' }], busy: [] }, spouse: { busy: [{ start: '2026-10-21T15:00:00Z', end: '2026-10-21T16:00:00Z' }] } } } }
    if (/\/calendars\/spouse\/events$/.test(r.url.pathname)) return { status: 403, json: { error: { message: 'forbidden' } } }
    if (/\/calendars\/work%40group\/events$/.test(r.url.pathname)) return { status: 500, json: { error: { message: 'boom' } } }
    if (/\/events$/.test(r.url.pathname)) return { json: { items: [at('a', 'Mine', 10)] } }
    return undefined
  }
  const res = JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' }))
  assert.deepEqual(res.unreadable, ['Work cal']) // named, so the Bot never reports that calendar as free
  assert.deepEqual(res.events.map((e: any) => [e.title, e.calendar]), [['Mine', 'Me'], ['Busy', 'Spouse']]) // one failing calendar and a busy-only one do not break the rest
  assert.equal(calls.some((c) => c.url.pathname.includes('/calendars/spouse/events')), false)
  const fb = JSON.parse(await s.run('calendar_freebusy', { from: '2026-10-21', to: '2026-10-22' }))
  assert.deepEqual([fb.busy.map((b: any) => b.calendar), fb.unreadable], [['Spouse'], ['Work cal']])
  s.cleanup()
})

test('invite titles render as plain text: preview data is server built, colours are validated, and the card never takes HTML', async () => {
  const s = await mk()
  s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
  const evil = { ...at('x', '<img src=x onerror=alert(1)>', 10), htmlLink: 'javascript:alert(1)' }
  handler = (r) => (r.url.pathname.endsWith('/calendarList') ? { json: { items: [{ ...CALS[0], backgroundColor: 'red;background:url(//evil)' }] } } : multi({ 'me@example.com': [evil] })(r))
  const def = s.ctx.plugins.get('google')!.tools.find((x) => x.name === 'calendar_create')!
  const t = { agent: s.ctx.agents.get(s.main.id)!, tAgentId: s.main.id, tSessionId: s.main.currentSessionId, mSessionId: s.main.currentSessionId }
  const rv = (await def.review!(s.ctx, t, { title: 'Sync', start: '2026-10-21T10:00', end: '2026-10-21T10:30' }))!
  const d = rv.data as any
  assert.equal(d.events[0].title, '<img src=x onerror=alert(1)>') // data stays text; React renders it as text (no dangerouslySetInnerHTML anywhere in the widgets)
  assert.equal(d.events[0].color, undefined)
  assert.equal('url' in d.events[0], false)
  s.cleanup()
})

// ---- all calendars: pagination, overrides, declined, dedupe, chunking, meetings ----
const RANGE = { from: '2026-10-21', to: '2026-10-22' }
const GET = (s: Awaited<ReturnType<typeof mk>>, p: string) => s.app.request(p, { headers: H })
const PUT = (s: Awaited<ReturnType<typeof mk>>, p: string, body: unknown) => s.app.request(p, { method: 'PUT', headers: H, body: JSON.stringify(body) })

test('calendarList follows nextPageToken with maxResults 250', async () => {
  const s = await mk()
  handler = (r) => {
    if (!r.url.pathname.endsWith('/calendarList')) return multi({ 'work@group': [at('b', 'Board', 9)] })(r)
    return r.url.searchParams.get('pageToken') === 'p2' ? { json: { items: [CALS[1]] } } : { json: { items: [CALS[0]], nextPageToken: 'p2' } }
  }
  const out = JSON.parse(await s.run('calendar_events', RANGE))
  const lists = calls.filter((c) => c.url.pathname.endsWith('/calendarList'))
  assert.equal(lists.length, 2)
  assert.equal(lists[0]!.url.searchParams.get('maxResults'), '250')
  assert.deepEqual(out.map((e: any) => e.title), ['Board'])
  s.cleanup()
})

test('per-calendar override: include an unchecked or hidden calendar, exclude a selected one; invalidates the cache', async () => {
  const s = await mk()
  handler = multi()
  const id = accounts(s.ctx).list()[0]!.id
  const list = async () => (await (await GET(s, `/api/apps/google/accounts/${id}/calendars`)).json()) as any[]
  assert.deepEqual((await list()).map((c) => [c.id, c.googleSelected, c.included]), [['me@example.com', true, true], ['work@group', true, true], ['holidays', false, false], ['old', false, false]])
  assert.equal((await PUT(s, `/api/apps/google/accounts/${id}/calendars`, { calendarId: 'holidays', included: true })).status, 200)
  assert.equal((await PUT(s, `/api/apps/google/accounts/${id}/calendars`, { calendarId: 'old', included: true })).status, 200)
  assert.equal((await PUT(s, `/api/apps/google/accounts/${id}/calendars`, { calendarId: 'work@group', included: false })).status, 200)
  assert.equal((await PUT(s, `/api/apps/google/accounts/${id}/calendars`, { calendarId: 'x', included: 'yes' })).status, 400)
  calls = []
  await s.run('calendar_events', RANGE)
  assert.deepEqual(eventCalls().sort(), ['holidays', 'me@example.com', 'old'])
  await PUT(s, `/api/apps/google/accounts/${id}/calendars`, { calendarId: 'work@group', included: null }) // back to Google's flag
  calls = []
  await s.run('calendar_events', RANGE)
  assert.deepEqual(eventCalls().sort(), ['holidays', 'me@example.com', 'old', 'work@group'])
  s.cleanup()
})

test('declined events are dropped, duplicates across calendars show once on the primary, events carry calendar and account', async () => {
  const s = await mk()
  const dup = { ...at('a', 'Sync', 10), iCalUID: 'u1' }
  handler = multi({
    'me@example.com': [dup, { ...at('d', 'Skipped', 11), attendees: [{ email: 'me@example.com', self: true, responseStatus: 'declined' }] }],
    'work@group': [{ ...dup, id: 'a2' }, { ...at('k', 'Kept', 12), attendees: [{ email: 'me@example.com', self: true, responseStatus: 'accepted' }] }],
  })
  const { rangeEvents, calendars } = await import('./plugins/google/calendar.js')
  const id = accounts(s.ctx).list()[0]!.id
  const evs = await rangeEvents(s.ctx, id, '2026-10-21T00:00:00-04:00', '2026-10-22T00:00:00-04:00', 'America/New_York', await calendars(s.ctx, id))
  assert.deepEqual(evs.map((e) => [e.summary, e.calendarName, e.color, e.account]), [['Sync', 'Me', '#9fe1e7', 'me@example.com'], ['Kept', 'Work cal', '#fa573c', 'me@example.com']])
  s.cleanup()
})

test('one calendar failing does not hide the others', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.includes('/work%40group/') ? { status: 500, json: { error: { message: 'boom' } } } : multi({ 'me@example.com': [at('a', 'Mine', 10)] })(r))
  const out = JSON.parse(await s.run('calendar_events', RANGE))
  assert.deepEqual(out.events.map((e: any) => e.title), ['Mine'])
  assert.equal(out.unreadable.length, 1)
  s.cleanup()
})

test('calendar_freebusy sends at most 50 calendars per request and merges', async () => {
  const s = await mk()
  const many = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, summary: `C${i}`, selected: true, accessRole: 'owner' }))
  handler = (r) => {
    if (r.url.pathname.endsWith('/calendarList')) return { json: { items: many } }
    if (r.url.pathname.endsWith('/freeBusy')) return { json: { calendars: Object.fromEntries(r.body.items.map((x: any) => [x.id, { busy: x.id === 'c55' ? [{ start: '2026-10-21T14:00:00Z', end: '2026-10-21T15:00:00Z' }] : [] }])) } }
    return undefined
  }
  const out = JSON.parse(await s.run('calendar_freebusy', RANGE))
  assert.deepEqual(calls.filter((c) => c.url.pathname.endsWith('/freeBusy')).map((c) => c.body.items.length), [50, 10])
  assert.deepEqual(out.busy.map((b: any) => b.calendar), ['C55'])
  s.cleanup()
})

test('meetings upcoming finds a meeting on a non-primary calendar once', async () => {
  const s = await mk()
  const { env } = await import('./plugins/meetings/store.js')
  const now = Date.parse('2026-10-21T14:00:00Z'), real = env.now
  env.now = () => now
  const ev = { id: 'm1', iCalUID: 'u9', summary: 'Board sync', start: { dateTime: '2026-10-21T14:05:00Z' }, end: { dateTime: '2026-10-21T14:35:00Z' }, attendees: [{ email: 'boss@x.com' }] }
  handler = multi({ 'work@group': [ev], 'me@example.com': [] })
  try {
    const out = (await (await GET(s, '/api/meetings/upcoming')).json()) as any[]
    assert.deepEqual(out.map((m) => [m.id, m.title, m.attendees]), [['m1', 'Board sync', ['boss@x.com']]])
  } finally { env.now = real }
  s.cleanup()
})
