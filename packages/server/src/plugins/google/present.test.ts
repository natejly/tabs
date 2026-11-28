import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { accounts, net, sealRefresh } from './client.js'
import googlePlugin from './index.js'
import { lookup } from './present.js'

const realFetch = net.fetch
let routes: Record<string, unknown | ((u: URL) => Response | Promise<Response>)> = {}
let seen: string[] = []
let ctx: Ctx
let cleanup: () => void
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'cs'
  routes = {}
  seen = []
  const m = makeCtx(new FakeClaude([]))
  ctx = m.ctx
  cleanup = m.cleanup
  accounts(ctx).put({ id: 'main', email: 'me@x.com', color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1 })
  ctx.settings.put({ timezone: 'America/New_York' } as never, 'owner')
  net.fetch = async (input) => {
    const u = new URL(String(input))
    if (u.host === 'oauth2.googleapis.com') return json({ access_token: 'a', expires_in: 3600 })
    seen.push(u.pathname)
    const r = routes[u.pathname]
    if (typeof r === 'function') return r(u)
    return r === undefined ? json({ error: { message: 'nope' } }, 404) : json(r)
  }
})
afterEach(() => { net.fetch = realFetch; lookup.ms = 2500; cleanup() })

const present = (name: string, input: Record<string, unknown>) =>
  googlePlugin.tools.find((t) => t.name === name)!.present!(ctx, input, { agent: {} as Agent })
const msg = (id: string, subject: string, from: string, date: string) => ({ id, payload: { headers: [{ name: 'Subject', value: subject }, { name: 'From', value: from }, { name: 'Date', value: date }] } })
const M = '/gmail/v1/users/me/messages/'

test('gmail_modify archive lists each message', async () => {
  routes[M + 'a'] = msg('a', 'Lunch?', 'Bob <bob@x.com>', 'Tue, 20 Oct 2026 10:00:00 -0400')
  routes[M + 'b'] = msg('b', 'Invoice', 'Acme <a@acme.com>', 'Tue, 20 Oct 2026 11:00:00 -0400')
  const p = await present('gmail_modify', { ids: ['a', 'b'], archive: true })
  assert.equal(p.title, 'Archive 2 emails?')
  assert.deepEqual(p.items!.map((i) => [i.primary, i.secondary]), [['Lunch?', 'Bob <bob@x.com>'], ['Invoice', 'Acme <a@acme.com>']])
  assert.match(p.items![0]!.meta!, /Oct 20/)
})

test('gmail_modify add label uses the label name', async () => {
  routes[M + 'a'] = msg('a', 'S', 'f', 'Tue, 20 Oct 2026 10:00:00 -0400')
  routes[M + 'b'] = msg('b', 'S', 'f', 'Tue, 20 Oct 2026 10:00:00 -0400')
  routes['/gmail/v1/users/me/labels'] = { labels: [{ id: 'Label_7', name: 'Receipts' }] }
  assert.equal((await present('gmail_modify', { ids: ['a', 'b'], add: ['Label_7'] })).title, 'Add label Receipts to 2 emails?')
  assert.equal((await present('gmail_modify', { ids: ['a'], markRead: true })).title, 'Mark 1 email as read?')
  assert.equal((await present('gmail_modify', { ids: ['a'], archive: true, markRead: true })).title, 'Change 1 email?')
})

test('gmail_modify lookup failure falls back with the id under Details', async () => {
  const p = await present('gmail_modify', { ids: ['zz'], archive: true })
  assert.equal(p.title, "Details unavailable for 1 email?")
  assert.deepEqual(p.fields, [{ label: 'Details', value: 'zz' }])
})

test('gmail_modify: one unresolved id is still shown next to the resolved ones', async () => {
  routes[M + 'a'] = msg('a', 'Lunch?', 'bob', 'Tue, 20 Oct 2026 10:00:00 -0400')
  const p = await present('gmail_modify', { ids: ['a', 'ghost'], archive: true })
  assert.equal(p.items!.length, 1)
  assert.match(p.fields!.find((f) => f.label === 'Details')!.value, /ghost/)
})

test('gmail_modify: a message that does not match the requested id is shown as a mismatch', async () => {
  routes[M + 'a'] = msg('other', 'Lunch?', 'bob', 'Tue, 20 Oct 2026 10:00:00 -0400')
  const p = await present('gmail_modify', { ids: ['a'], archive: true })
  assert.equal(p.title, "Details unavailable for 1 email?")
  assert.match(p.fields![0]!.value, /a/)
  assert.ok(!JSON.stringify(p).includes('Lunch?'))
})

test('lookup timeout falls back', async () => {
  lookup.ms = 20
  routes[M + 'a'] = () => new Promise<Response>(() => {})
  const p = await present('gmail_modify', { ids: ['a'], archive: true })
  assert.equal(p.title, "Details unavailable for 1 email?")
})

test('gmail_send shows To, Subject and the first body lines', async () => {
  const p = await present('gmail_send', { to: 'a@x.com, b@x.com', subject: 'Hi', body: '\nFirst line\n\nsecond' })
  assert.equal(p.title, 'Send email to a@x.com, b@x.com?')
  assert.deepEqual(p.fields, [{ label: 'To', value: 'a@x.com, b@x.com' }, { label: 'Subject', value: 'Hi' }, { label: 'Body', value: 'First line\nsecond' }])
  assert.match((await present('gmail_draft', { to: 'a@x.com', subject: 'Hi', body: 'x' })).title, /^Save draft/)
})

const EV = '/calendar/v3/calendars/primary/events/'
const ev = { id: 'e1', summary: 'Standup', start: { dateTime: '2026-10-21T14:00:00-04:00' }, end: { dateTime: '2026-10-21T14:30:00-04:00' }, attendees: [{ email: 'bob@x.com' }] }

test('calendar_create from input', async () => {
  const p = await present('calendar_create', { title: 'Lunch', start: '2026-10-21T12:00', end: '2026-10-21T13:00', attendees: ['bob@x.com'] })
  assert.equal(p.items![0]!.primary, 'Lunch')
  assert.match(p.items![0]!.secondary!, /^Wed Oct 21 · 12–1 PM$/)
  assert.deepEqual(p.fields!.find((f) => f.label === 'Attendees'), { label: 'Attendees', value: 'bob@x.com' })
})

test('calendar_update and delete look up the event', async () => {
  routes[EV + 'e1'] = ev
  const u = await present('calendar_update', { id: 'e1', title: 'Standup 2', start: '2026-10-21T15:00', end: '2026-10-21T15:30' })
  assert.equal(u.items![0]!.primary, 'Standup')
  assert.equal(u.fields!.find((f) => f.label === 'New title')!.value, 'Standup 2')
  assert.match(u.fields!.find((f) => f.label === 'New time')!.value, /^Wed Oct 21 · 3–3:30 PM$/)
  const d = await present('calendar_delete', { id: 'e1' })
  assert.equal(d.title, 'Delete event?')
  assert.equal(d.items![0]!.primary, 'Standup')
  assert.match(d.fields!.find((f) => f.label === 'Attendees')!.value, /bob@x.com/)
})

test('calendar failure and mismatch show the id', async () => {
  const f = await present('calendar_delete', { id: 'nope' })
  assert.equal(f.title, "Details unavailable for 1 event?")
  assert.deepEqual(f.fields, [{ label: 'Details', value: 'nope' }])
  routes[EV + 'e2'] = ev
  const m = await present('calendar_update', { id: 'e2', title: 'x' })
  assert.equal(m.title, "Details unavailable for 1 event?")
  assert.match(m.fields![0]!.value, /e2/)
})

test('tasks: create from input, update/complete by id, failure', async () => {
  routes['/tasks/v1/lists/%40default/tasks/t1'] = { id: 't1', title: 'Buy milk', due: '2026-10-22T00:00:00.000Z' }
  assert.equal((await present('tasks_create', { title: 'Call mom', due: '2026-10-22' })).items![0]!.primary, 'Call mom')
  const c = await present('tasks_complete', { id: 't1' })
  assert.equal(c.title, 'Mark task done?')
  assert.equal(c.items![0]!.primary, 'Buy milk')
  assert.equal((await present('tasks_update', { id: 't1', title: 'Buy oat milk' })).fields!.find((f) => f.label === 'New title')!.value, 'Buy oat milk')
  const f = await present('tasks_complete', { id: 'zz' })
  assert.equal(f.title, "Details unavailable for 1 task?")
  assert.equal(f.fields![0]!.value, 'zz')
})

test('docs and sheets: look up the file name by id', async () => {
  routes['/drive/v3/files/d1'] = { id: 'd1', name: 'Plan' }
  const a = await present('docs_append', { id: 'd1', text: 'one\ntwo' })
  assert.equal(a.items![0]!.primary, 'Plan')
  assert.equal(a.fields![0]!.value, 'one\ntwo')
  const s = await present('sheets_write', { id: 'd1', range: 'A1:B2', values: [['a', 'b'], [1, 2]] })
  assert.equal(s.items![0]!.primary, 'Plan')
  assert.equal(s.fields!.find((f) => f.label === 'Range')!.value, 'A1:B2')
  assert.equal((await present('docs_create', { title: 'New', text: 'hello' })).items![0]!.primary, 'New')
  const bad = await present('docs_append', { id: 'gone', text: 'x' })
  assert.equal(bad.title, "Details unavailable for 1 file?")
  assert.equal(bad.fields![0]!.value, 'gone')
})
