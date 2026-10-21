import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotFile, Crew } from '@grokbot/protocol'
import { Coll, kvGet, kvSet } from './db.js'
import { createApp } from './http.js'
import { migrateCrews } from './plugins/crew/migrate.js'
import { FakeClaude, makeCtx } from './testutil.js'

/** A pre-crew database: two sections (one with files), a group chat with a transcript, and a Bot filed in a section. */
function seed() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.create({ name: 'A' }), b = ctx.agents.create({ name: 'B' }), c = ctx.agents.create({ name: 'C' })
  const raw = new Coll<Record<string, unknown>>(ctx.db, 'agents')
  const legacy = ctx.store<Record<string, unknown>>('sections')
  legacy.put({ id: 'sec1', name: 'Trip', color: 'green', collapsed: true, instructions: 'Lisbon', createdAt: 5 })
  legacy.put({ id: 'sec2', name: 'Work', color: 'blue', collapsed: false, instructions: '', createdAt: 6 })
  for (const x of [a, b]) raw.put({ ...raw.get(x.id)!, sectionId: 'sec1' })
  ctx.store<BotFile>('files').put({ id: 'f1', agentId: 'sec1', name: 'plan.md', kind: 'md', ownerKind: 'section', version: 1, text: 'P', createdAt: 1, updatedAt: 1 } as BotFile)
  // a pre-crew group chat: an Agent row of kind 'room'
  const room = { ...ctx.agents.create({ name: 'Standup' }), kind: 'room', memberAgentIds: [a.id, c.id] }
  raw.put(room as never)
  ctx.tx.add(room.id, room.currentSessionId, { kind: 'user_message', text: 'hello team', initiator: 'user' })
  ctx.tx.add(room.id, room.currentSessionId, { kind: 'assistant_text', text: 'hi', streaming: false }, a.id)
  kvSet(ctx.db, `room-cursor:${room.currentSessionId}:${a.id}`, '2')
  return { ctx, cleanup, a, b, c, room }
}

test('migration: sections become crews with the same id, members, instructions and files', () => {
  const { ctx, cleanup, a, b } = seed()
  try {
    migrateCrews(ctx)
    const t = ctx.store<Crew>('crews').get('sec1')!
    assert.deepEqual([t.name, t.color, t.collapsed, t.instructions, t.memberIds], ['Trip', 'green', true, 'Lisbon', [a.id, b.id]])
    assert.ok(t.threadSessionId)
    assert.deepEqual(ctx.store<Crew>('crews').get('sec2')!.memberIds, [])
    assert.equal(ctx.store('sections').list().length, 0) // legacy rows consumed
    assert.equal(ctx.agents.get(a.id)!.homeCrewId, 'sec1')
    assert.equal((ctx.agents.get(a.id) as unknown as Record<string, unknown>).sectionId, undefined)
    assert.equal(ctx.store<BotFile>('files').get('f1')!.agentId, 'sec1') // crew files keep working (compat read of 'section')
  } finally { cleanup() }
})

test('migration: a room becomes a crew whose thread is the room transcript; the agent row is retired', () => {
  const { ctx, cleanup, a, c, room } = seed()
  try {
    const sid = room.currentSessionId
    migrateCrews(ctx)
    const crew = ctx.store<Crew>('crews').get(room.id)!
    assert.deepEqual([crew.name, crew.memberIds, crew.threadSessionId], ['Standup', [a.id, c.id], sid])
    assert.equal(ctx.agents.get(room.id), undefined) // the old id now names the crew, so old links resolve
    const page = ctx.tx.page(room.id)
    assert.deepEqual(page.map((e) => e.body.kind), ['user_message', 'assistant_text'])
    assert.equal(page[1]!.authorAgentId, a.id)
    assert.equal(kvGet(ctx.db, `crew-cursor:${sid}:${a.id}`), '2')
    assert.equal(ctx.agents.list().filter((x) => (x.kind as string) === 'room').length, 0)
  } finally { cleanup() }
})

test('migration is idempotent, and a run that died half-way is finished by the next one', () => {
  const { ctx, cleanup, room } = seed()
  try {
    migrateCrews(ctx)
    const once = JSON.stringify([ctx.store('crews').list(), ctx.agents.list()])
    migrateCrews(ctx)
    migrateCrews(ctx)
    assert.equal(JSON.stringify([ctx.store('crews').list(), ctx.agents.list()]), once)
    // crash between "crew written" and "old row removed"
    const s = seed()
    try {
      s.ctx.store<Crew>('crews').put({ id: s.room.id, name: 'Standup', color: 'blue', collapsed: false, memberIds: [], instructions: '', threadSessionId: s.room.currentSessionId, createdAt: 1 })
      migrateCrews(s.ctx)
      assert.equal(s.ctx.agents.get(s.room.id), undefined)
      assert.deepEqual(s.ctx.store<Crew>('crews').get(s.room.id)!.memberIds, []) // the crew written before the crash is kept as is
      assert.equal(kvGet(s.ctx.db, `crew-cursor:${s.room.currentSessionId}:${s.a.id}`), '2') // the read cursor is copied on every run, so a crash cannot lose it
    } finally { s.cleanup() }
    void room
  } finally { cleanup() }
})

test('after migration the crew API lists them and the old room id opens the thread', async () => {
  const { ctx, cleanup, room } = seed()
  try {
    migrateCrews(ctx)
    const app = createApp(ctx, 'tok')
    const r = await app.request('/api/crews', { headers: { authorization: 'Bearer tok' } })
    const st = (await r.json()) as { crews: Crew[]; layout: { order: string[] } }
    assert.deepEqual(st.crews.map((c) => c.id).sort(), ['sec1', 'sec2', room.id].sort())
    assert.ok(st.layout.order.includes(room.id))
  } finally { cleanup() }
})

test('migration: section files become crew files (same id, same owner) and stay reachable by members', () => {
  const { ctx, cleanup, a } = seed()
  try {
    migrateCrews(ctx)
    const f = ctx.store<BotFile>('files').get('f1')!
    assert.deepEqual([f.agentId, f.ownerKind], ['sec1', 'crew'])
    assert.ok(ctx.store<Crew>('crews').get('sec1')!.memberIds.includes(a.id))
    migrateCrews(ctx) // again: nothing moves
    assert.equal(ctx.store<BotFile>('files').get('f1')!.ownerKind, 'crew')
  } finally { cleanup() }
})
