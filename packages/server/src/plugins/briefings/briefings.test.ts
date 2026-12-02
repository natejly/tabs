import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import { DEFAULTS, getConfig, slotRetriever, setConfig, sources, tick, type Config, type Ev, type State } from './briefings.js'

const THU = (() => { const d = new Date(Date.now() + 7 * 864e5); d.setUTCHours(7, 40, 0, 0); d.setUTCDate(d.getUTCDate() + ((4 - d.getUTCDay() + 7) % 7)); return d.getTime() })() // first Thursday 7+ days out
const MIN = 60_000
const ev = (id: string, o: Partial<Ev> = {}): Ev => ({ id, title: id, start: THU + 5 * MIN, allDay: false, declined: false, attendees: [], ...o })
const run = async (fn: (c: { ctx: Ctx; posts: () => { text: string; why: string; plain?: boolean }[]; st: State }) => Promise<void>, patch: (c: Config) => void = () => {}) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), new FakeBox())
  ctx.settings.put({ timezone: 'UTC' }, 'owner')
  const real = { ...sources }
  sources.events = async () => []
  sources.mail = async () => undefined
  const cfg = structuredClone(DEFAULTS)
  patch(cfg)
  setConfig(ctx, cfg)
  const main = ctx.agents.ensureMain()
  ctx.slots.get('retrieval').upsert({ id: 'file:d1', owner: main.id, kind: 'file', ref: 'd1', title: 'Quarterly budget review', text: 'The budget for Q4 needs sign-off from finance before the board meeting.', updatedAt: 1 })
  await ctx.slots.get('retrieval').idle()
  const posts = () =>
    ctx.tx.page(main.id).flatMap((e) => (e.body.kind === 'assistant_text' && e.body.proactive ? [{ text: e.body.text, why: e.body.proactive.why, plain: e.body.plain }] : []))
  try {
    await fn({ ctx, posts, st: { fetchedAt: 0, events: [] } })
  } finally {
    Object.assign(sources, real)
    cleanup()
  }
}
const meet = (c: Config) => { c.meetings.enabled = true }

test('meeting card: once, inside the lead window, with attendees and related items', async () => {
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => [ev('Budget sync', { start: THU + 8 * MIN, location: 'HQ', link: 'https://meet.google.com/abc', attendees: ['Ann', 'bob@x.com'] })]
    await tick(ctx, THU - 5 * MIN, st) // 13 min out: too early
    assert.equal(posts().length, 0)
    await tick(ctx, THU, { fetchedAt: 0, events: st.events })
    await tick(ctx, THU + MIN, st)
    const all = posts()
    assert.equal(all.length, 1)
    assert.equal(all[0]!.why, 'Before Budget sync')
    for (const s of ['07:48  Budget sync', 'Where: HQ', 'meet.google.com/abc', 'With: Ann, bob@x.com', 'Related', 'Quarterly budget review']) assert.ok(all[0]!.text.includes(s), s)
      }, meet)
})

test('meeting card skips all-day, declined and already started events', async () => {
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => [ev('A', { allDay: true }), ev('B', { declined: true }), ev('C', { start: THU - MIN }), ev('D', { start: THU + 60 * MIN })]
    await tick(ctx, THU, st)
    assert.equal(posts().length, 0)
  }, meet)
})

test('events are cached for 10 minutes', async () => {
  await run(async ({ ctx, st }) => {
    let n = 0
    sources.events = async () => (n++, [])
    await tick(ctx, THU, st)
    await tick(ctx, THU + 5 * MIN, st)
    assert.equal(n, 1)
    await tick(ctx, THU + 11 * MIN, st)
    assert.equal(n, 2)
  }, meet)
})

test('slot retriever maps retrieval hits, includes owner-scoped memory', async () => {
  await run(async ({ ctx }) => {
    const main = ctx.agents.ensureMain()
    const rag = ctx.slots.get('retrieval')
    rag.upsert({ id: 'memory:m1', owner: 'owner', kind: 'memory', ref: 'm1', title: 'memory', text: 'Quarterly budget needs finance sign-off.', updatedAt: 1 })
    rag.upsert({ id: 'memory:m2', owner: 'someone-else', kind: 'memory', ref: 'm2', title: 'memory', text: 'Budget gossip from another bot.', updatedAt: 1 })
    await rag.idle()
    const hits = await slotRetriever(ctx).search('budget finance', { owners: [main.id], k: 3 })
    assert.deepEqual(hits.map((h) => h.ref).sort(), ['d1', 'm1'])
    assert.deepEqual(await slotRetriever(ctx).search('zzz', { owners: [main.id] }), [])
  })
})

test('config: meeting cards off by default, validated on PUT, stored; an old morning key is inert', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), new FakeBox())
  try {
    const app = createApp(ctx, 'tok')
    const call = (method: string, body?: unknown) => app.request('/api/briefings/config', { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    assert.deepEqual(await (await call('GET')).json(), DEFAULTS)
    const good = { ...DEFAULTS, meetings: { ...DEFAULTS.meetings, leadMinutes: 15 } }
    assert.equal((await call('PUT', good)).status, 200)
    assert.deepEqual(getConfig(ctx), good)
    for (const bad of [{ ...good, meetings: { ...good.meetings, leadMinutes: 7 } }, { ...good, agentId: 'nope' }, { agentId: null }]) {
      assert.ok((await call('PUT', bad)).status >= 400)
    }
    assert.deepEqual(getConfig(ctx), good)
    const p = await app.request('/api/briefings/preview', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: '{}' })
    assert.equal(p.status, 200)
    ctx.store('briefings_config').put({ id: 'main', agentId: null, morning: { enabled: true, time: '07:00' }, meetings: { ...DEFAULTS.meetings, enabled: true } })
    assert.deepEqual(getConfig(ctx), { agentId: null, meetings: { ...DEFAULTS.meetings, enabled: true } })
  } finally {
    cleanup()
  }
})

test('an aborted tick (Stop all mid-build) does not post; halt hooks return numbers', async () => {
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => [ev('Standup', { start: THU + 8 * MIN })]
    await tick(ctx, THU, st, undefined, AbortSignal.abort())
    assert.equal(posts().length, 0)
  }, meet)
  const [{ default: briefings }, { default: backup }] = await Promise.all([import('./index.js'), import('../backup/index.js')])
  assert.equal(briefings.halt!({} as Ctx), 0)
  assert.equal(typeof backup.halt!({} as Ctx), 'number')
})
