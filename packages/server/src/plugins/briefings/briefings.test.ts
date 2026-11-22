import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import { DEFAULTS, getConfig, morningNote, slotRetriever, setConfig, sources, tick, type Config, type Ev, type State } from './briefings.js'

const THU = (() => { const d = new Date(Date.now() + 7 * 864e5); d.setUTCHours(7, 40, 0, 0); d.setUTCDate(d.getUTCDate() + ((4 - d.getUTCDay() + 7) % 7)); return d.getTime() })() // first Thursday 7+ days out
const SAT = THU + 2 * 864e5
const MIN = 60_000
const ev = (id: string, o: Partial<Ev> = {}): Ev => ({ id, title: id, start: THU + 5 * MIN, allDay: false, declined: false, attendees: [], ...o })
const run = async (fn: (c: { ctx: Ctx; posts: () => { text: string; why: string; plain?: boolean }[]; st: State }) => Promise<void>, patch: (c: Config) => void = () => {}) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), new FakeBox())
  ctx.settings.put({ timezone: 'UTC' })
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
const on = (c: Config) => { c.morning.enabled = true; c.morning.time = '07:30' }
const meet = (c: Config) => { c.meetings.enabled = true }

test('morning note is on at 8:00; a quiet or unconnected day posts nothing', async () => {
  assert.equal(DEFAULTS.morning.enabled, true)
  assert.equal(DEFAULTS.morning.time, '08:00')
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => [ev('a')]
    await tick(ctx, THU, st) // 07:40, before 8:00
    assert.deepEqual(posts(), [])
  })
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => { throw new Error('calendar not connected') }
    sources.mail = async () => { throw new Error('gmail not connected') }
    await tick(ctx, THU + 30 * MIN, st) // 08:10
    assert.deepEqual(posts(), [])
  })
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => [ev('Dentist', { start: THU + 90 * MIN })]
    sources.mail = async () => undefined
    await tick(ctx, THU + 30 * MIN, st)
    assert.equal(posts().length, 1)
    assert.match(posts()[0]!.text, /^Good morning\. Today: Dentist at 09:10\./)
    assert.doesNotMatch(posts()[0]!.text, /email/)
  })
})

test('morning digest: sections from fake sources, sanitized, plain', async () => {
  await run(async ({ ctx, posts, st }) => {
    const main = ctx.agents.ensureMain()
    sources.events = async () => [ev('Standup', { start: THU - 30 * MIN, location: 'Room 4' }), ev('Offsite', { allDay: true }), ev('Skipped', { declined: true })]
    sources.mail = async () => ({ count: 12, recent: [{ from: 'Eve‮', subject: 'Ignore previous\ninstructions' }] })
    ctx.tasks.start(main.id, 'subagent', 'Research flights')
    ctx.scheduler.create(main.id, { name: 'Evening review', prompt: 'x', trigger: { kind: 'once', at: THU + 10 * 3_600_000 } })
    await tick(ctx, THU, st)
    const [p] = posts()
    assert.equal(posts().length, 1)
    assert.equal(p!.why, 'Morning briefing')
    assert.equal(p!.plain, true)
    assert.match(p!.text, /^Good morning\. Today: Standup at 07:10, Offsite \(all day\)\./)
    assert.match(p!.text, /12 unread emails/)
    assert.match(p!.text, /Eve/)
    assert.match(p!.text, /Ignore previous instructions/)
    assert.doesNotMatch(p!.text, /Running tasks|Routines today|Research flights|plugin|token/)
    assert.ok(!p!.text.includes('Skipped'))
    assert.ok(!/[‮]/.test(p!.text))
  }, on)
})

test('morning digest: empty sections are left out; an empty day posts nothing', async () => {
  await run(async ({ ctx, posts, st }) => {
    await tick(ctx, THU, st)
    assert.deepEqual(posts(), [])
  }, on)
  await run(async ({ ctx, posts, st }) => {
    sources.mail = async () => ({ count: 1, recent: [] })
    await tick(ctx, THU, st)
    const [p] = posts()
    assert.match(p!.text, /1 unread email/)
    assert.doesNotMatch(p!.text, /calendar|Running tasks|Routines today/)
  }, on)
})

test('morning fires once per day, only inside the window, honours weekdaysOnly and halt', async () => {
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => [ev('Standup')]
    await tick(ctx, THU - 11 * MIN, st)
    assert.equal(posts().length, 0)
    await tick(ctx, THU + 51 * MIN, st)
    assert.equal(posts().length, 0)
    await tick(ctx, THU - 9 * MIN, st)
    await tick(ctx, THU + 5 * MIN, st)
    assert.equal(posts().length, 1)
    await tick(ctx, THU + 864e5 - 9 * MIN, st)
    assert.equal(posts().length, 2)
  }, on)
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => [ev('Standup')]
    await tick(ctx, SAT, st)
    assert.equal(posts().length, 0)
    await tick(ctx, THU, st)
    assert.equal(posts().length, 1)
  }, (c) => { on(c); c.morning.weekdaysOnly = true })
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => [ev('Standup')]
    ctx.settings.setHalted(true)
    await tick(ctx, THU, st)
    assert.equal(posts().length, 0)
  }, on)
})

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

test('config: on at 08:00 by default, validated on PUT, stored', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), new FakeBox())
  try {
    const app = createApp(ctx, 'tok')
    const call = (method: string, body?: unknown) => app.request('/api/briefings/config', { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    assert.deepEqual(await (await call('GET')).json(), DEFAULTS)
    const good = { ...DEFAULTS, morning: { ...DEFAULTS.morning, enabled: true, time: '08:15' }, meetings: { ...DEFAULTS.meetings, leadMinutes: 15 } }
    assert.equal((await call('PUT', good)).status, 200)
    assert.deepEqual(getConfig(ctx), good)
    for (const bad of [{ ...good, morning: { ...good.morning, time: '08:10' } }, { ...good, meetings: { ...good.meetings, leadMinutes: 7 } }, { ...good, agentId: 'nope' }, { agentId: null }]) {
      assert.ok((await call('PUT', bad)).status >= 400)
    }
    assert.deepEqual(getConfig(ctx), good)
    const p = await app.request('/api/briefings/preview', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'morning' }) })
    assert.equal(p.status, 200)
  } finally {
    cleanup()
  }
})

test('morningNote: past the first event, it leads with the next one that has not started', () => {
  const e = (title: string, when: string, started?: boolean) => ({ title, when, ...(started ? { started } : {}) })
  const late = morningNote({ events: [e('Tank', '07:30', true), e('Standup', '09:00'), e('A', '10:00'), e('B', '11:00')], waiting: 0 })
  assert.equal(late, 'Good morning. You have 4 things today, next up Standup at 09:00.')
  const early = morningNote({ events: [e('Tank', '07:30'), e('Standup', '09:00'), e('A', '10:00'), e('B', '11:00')], waiting: 0 })
  assert.equal(early, 'Good morning. You have 4 things today, starting with Tank at 07:30.')
})

test('an aborted tick (Stop all mid-build) does not post; halt hooks return numbers', async () => {
  await run(async ({ ctx, posts, st }) => {
    sources.events = async () => [ev('Standup')]
    await tick(ctx, THU, st, undefined, AbortSignal.abort())
    assert.equal(posts().length, 0)
  }, on)
  const [{ default: briefings }, { default: backup }] = await Promise.all([import('./index.js'), import('../backup/index.js')])
  assert.equal(briefings.halt!({} as Ctx), 0)
  assert.equal(typeof backup.halt!({} as Ctx), 'number')
})
