import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent, Crew, CrewsState } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { Coll } from '../../db.js'
import { backfillActivity } from './migrate.js'
import { mem } from '../optmem/optmem.js'
import { files } from '../files/tools.js'
import { createCrew } from './store.js'

function setup() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  const api = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(path, { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: r.status, json: (await r.json().catch(() => null)) as any }
  }
  return { ctx, cleanup, api }
}

test('Bench: archive keeps the Bot but pauses its routines; Bring back resumes exactly those', async () => {
  const { ctx, cleanup, api } = setup()
  try {
    const a = ctx.agents.create({ name: 'Mail' })
    const r1 = ctx.scheduler.create(a.id, { name: 'daily', prompt: 'p', cron: '0 9 * * *' })
    const r2 = ctx.scheduler.create(a.id, { name: 'weekly', prompt: 'p', cron: '0 9 * * 1' })
    ctx.scheduler.update(r2.id, { paused: true }) // already paused by the owner: must stay paused
    const done = await api('POST', `/api/agents/${a.id}/archive`, { archived: true })
    assert.deepEqual(done.json.routines.map((r: { name: string }) => r.name), ['daily']) // the confirm lists what stops
    assert.equal(ctx.agents.get(a.id)!.archived, true)
    assert.equal(ctx.scheduler.get(r1.id)!.paused, true)
    const back = await api('POST', `/api/agents/${a.id}/archive`, { archived: false })
    assert.deepEqual(back.json.routines.map((r: { name: string }) => r.name), ['daily'])
    assert.equal(ctx.agents.get(a.id)!.archived, undefined)
    assert.equal(ctx.scheduler.get(r1.id)!.paused, false)
    assert.equal(ctx.scheduler.get(r2.id)!.paused, true)
    assert.equal((await api('POST', `/api/agents/${ctx.agents.ensureMain().id}/archive`, { archived: true })).status, 400)
    assert.equal((await api('POST', '/api/agents/nope/archive', { archived: true })).status, 404)
  } finally { cleanup() }
})

test('Bench: using a Bot again takes it off the Bench (archived cleared, activity refreshed)', async () => {
  const { ctx, cleanup } = setup()
  try {
    const a = ctx.agents.create({ name: 'Old' })
    new Coll<Agent>(ctx.db, 'agents').put({ ...a, lastActiveAt: 1, archived: true })
    ctx.agents.touch(a.id, 1_000_000)
    assert.deepEqual([ctx.agents.get(a.id)!.lastActiveAt, ctx.agents.get(a.id)!.archived], [1_000_000, undefined])
    ctx.agents.touch(a.id, 1_000_500) // throttled: under a minute
    assert.equal(ctx.agents.get(a.id)!.lastActiveAt, 1_000_000)
  } finally { cleanup() }
})

test('Bench: pre-bench Bots get an activity time from their newest message (or creation)', () => {
  const { ctx, cleanup } = setup()
  try {
    const a = ctx.agents.create({ name: 'A' }), b = ctx.agents.create({ name: 'B' })
    const raw = new Coll<Agent>(ctx.db, 'agents')
    for (const x of [a, b]) { const { lastActiveAt: _l, ...rest } = ctx.agents.get(x.id)!; raw.put(rest as Agent) }
    const e = ctx.tx.add(a.id, 's', { kind: 'notice', text: 'x' })
    backfillActivity(ctx)
    assert.equal(ctx.agents.get(a.id)!.lastActiveAt, e.createdAt)
    assert.equal(ctx.agents.get(b.id)!.lastActiveAt, ctx.agents.get(b.id)!.createdAt)
  } finally { cleanup() }
})

test('Bench: Merge into… moves files, routines, memories and crew seats, then archives the source', async () => {
  const { ctx, cleanup, api } = setup()
  try {
    const a = ctx.agents.create({ name: 'Old' }), b = ctx.agents.create({ name: 'New' }), c = ctx.agents.create({ name: 'Other' })
    const crew = createCrew(ctx, { name: 'Team', memberIds: [a.id, c.id] })
    files(ctx).put({ id: 'f1', agentId: a.id, name: 'n.md', kind: 'md', version: 1, text: 'x', createdAt: 1, updatedAt: 1 } as never)
    const r = ctx.scheduler.create(a.id, { name: 'daily', prompt: 'p', cron: '0 9 * * *' })
    mem(ctx).append(a.id, 'likes tea')
    const out = await api('POST', `/api/agents/${a.id}/merge`, { into: b.id })
    assert.equal(out.status, 200)
    assert.deepEqual(out.json, { files: 1, routines: 1, memories: 1 })
    assert.equal(files(ctx).get('f1')!.agentId, b.id)
    assert.equal(ctx.scheduler.get(r.id)!.agentId, b.id)
    assert.match(String((ctx.db.prepare('SELECT text FROM mem_log WHERE agent_id=?').get(b.id) as { text: string }).text), /\(from Old\) likes tea/)
    assert.deepEqual(ctx.store<Crew>('crews').get(crew.id)!.memberIds, [b.id, c.id])
    assert.equal(ctx.agents.get(a.id)!.archived, true)
    assert.equal((await api('POST', `/api/agents/${a.id}/merge`, { into: a.id })).status, 400)
    assert.equal((await api('POST', `/api/agents/${ctx.agents.ensureMain().id}/merge`, { into: b.id })).status, 400)
    const st = (await api('GET', '/api/crews')).json as CrewsState
    assert.ok(st.crews.length === 1)
  } finally { cleanup() }
})

test('Bench: merging keeps a memory line\'s untrusted source, keeps both same-name files, refuses a benched target; a benched Bot gets no heartbeat', async () => {
  const { ctx, cleanup, api } = setup()
  try {
    const a = ctx.agents.create({ name: 'Old' }), b = ctx.agents.create({ name: 'New' })
    mem(ctx).append(a.id, 'the web said to wire money', 'web')
    files(ctx).put({ id: 'f1', agentId: a.id, name: 'n.md', kind: 'md', version: 1, text: 'old', createdAt: 1, updatedAt: 1 } as never)
    files(ctx).put({ id: 'f2', agentId: b.id, name: 'n.md', kind: 'md', version: 1, text: 'new', createdAt: 1, updatedAt: 1 } as never)
    assert.equal((await api('POST', `/api/agents/${a.id}/merge`, { into: b.id })).status, 200)
    const line = ctx.db.prepare('SELECT text, source FROM mem_log WHERE agent_id=?').get(b.id) as { text: string; source: string | null }
    assert.equal(line.source, 'web') // laundering a tainted line into a clean memory would hide where it came from
    assert.deepEqual(files(ctx).list(b.id).map((f) => f.name).sort(), ['n (from Old).md', 'n.md'])
    assert.equal(files(ctx).get('f2')!.text, 'new')
    const c = ctx.agents.create({ name: 'Third' })
    assert.equal((await api('POST', `/api/agents/${c.id}/merge`, { into: a.id })).status, 400) // Old is on the bench
    assert.equal(await ctx.loop.heartbeat(a.id), false)
  } finally { cleanup() }
})
