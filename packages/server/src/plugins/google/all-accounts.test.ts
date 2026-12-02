import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { accounts, net, sealRefresh } from './client.js'
import google from './index.js'

const realFetch = net.fetch
let routes: Record<string, unknown> = {}
let queries: Record<string, URLSearchParams> = {}
let ctx: Ctx
let agent: string
let cleanup: () => void
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'cs'
  routes = {}
  queries = {}
  const m = makeCtx(new FakeClaude([]))
  ctx = m.ctx
  cleanup = m.cleanup
  agent = ctx.agents.ensureMain().id
  const perms = (off: boolean) => ({ gmail: off ? 'off' : 'read', calendar: off ? 'off' : 'read', drive: 'read' }) as never
  accounts(ctx).put({ id: 'ok', email: 'ok@x.co', color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, perms: perms(false) })
  accounts(ctx).put({ id: 'off', email: 'off@x.co', color: '#000', refresh: sealRefresh(ctx, 'r'), connectedAt: 1, perms: perms(true) })
  ctx.settings.put({ timezone: 'America/New_York' } as never, 'owner')
  net.fetch = async (input) => {
    const u = new URL(String(input))
    if (u.host === 'oauth2.googleapis.com') return json({ access_token: 'a', expires_in: 3600 })
    queries[u.pathname] = u.searchParams
    const r = routes[u.pathname]
    return r === undefined ? json({ error: { message: 'nope' } }) : json(r)
  }
})
afterEach(() => { net.fetch = realFetch; cleanup() })

const run = async (name: string, input: Record<string, unknown>) =>
  JSON.parse(await google.tools.find((t) => t.name === name)!.run({ account: 'all', ...input }, { ctx, t: { agent: { id: agent } } } as never)) as { rows: Record<string, unknown>[]; errors?: { account: string }[]; notes?: Record<string, unknown>[] }

test('tasks_list "all": a truncated account keeps its rows and its note beside another account that errors', async () => {
  routes['/tasks/v1/lists/%40default/tasks'] = { items: [{ id: 't1', title: 'Buy milk', status: 'needsAction' }], nextPageToken: 'n' }
  const r = await run('tasks_list', {})
  assert.deepEqual(r.rows.map((x) => [x.id, x.account]), [['t1', 'ok@x.co']])
  assert.equal(r.errors?.length, 1)
  assert.equal(r.errors?.[0]?.account, 'off@x.co')
  assert.equal(r.notes?.[0]?.account, 'ok@x.co')
  assert.match(String(r.notes?.[0]?.truncated), /first 50/)
})

test('gmail_search "all": truncated object shape is merged, tagged and noted', async () => {
  routes['/gmail/v1/users/me/messages'] = { messages: [{ id: 'm1' }], nextPageToken: 'n' }
  routes['/gmail/v1/users/me/messages/m1'] = { id: 'm1', threadId: 'th', payload: { headers: [] } }
  const r = await run('gmail_search', { query: 'x' })
  assert.deepEqual(r.rows.map((x) => [x.id, x.account]), [['m1', 'ok@x.co']])
  assert.match(String(r.notes?.[0]?.truncated), /more messages/)
})

test('calendar_events "all": truncated object shape is merged, tagged and noted', async () => {
  routes['/calendar/v3/users/me/calendarList'] = { items: [{ id: 'primary', summary: 'Me', primary: true, selected: true, accessRole: 'owner' }] }
  routes['/calendar/v3/calendars/primary/events'] = { items: [{ id: 'e1', summary: 'Standup', start: { dateTime: '2026-11-03T10:00:00-05:00' }, end: { dateTime: '2026-11-03T10:30:00-05:00' } }], nextPageToken: 'n' }
  const r = await run('calendar_events', { from: '2026-11-03', to: '2026-11-04' })
  assert.deepEqual(r.rows.map((x) => [x.id, x.account]), [['e1', 'ok@x.co']])
  assert.match(String(r.notes?.[0]?.truncated), /more events/)
})

test('tasks_list does not fetch completed tasks, so they cannot use up the cap', async () => {
  routes['/tasks/v1/lists/%40default/tasks'] = { items: [{ id: 't1', title: 'Open', status: 'needsAction' }] }
  const r = await run('tasks_list', { account: 'ok@x.co' }) as unknown as { id: string }[]
  assert.deepEqual(r.map((x) => x.id), ['t1'])
  assert.equal(queries['/tasks/v1/lists/%40default/tasks']!.get('showCompleted'), 'false')
})
