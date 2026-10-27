import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Canvas, LibraryDocument, SearchHit } from '@boathouse/protocol'
import type { PluginManifest } from './plugins/types.js'
import { createApp } from './http.js'
import { rrf, searchAll } from './search.js'
import { createFile } from './plugins/files/tools.js'
import { fakeRetrieval } from './plugins/retrieval/fake.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('search finds chat titles, messages, files, tasks and routines', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.list().find((a) => a.isMain)!
    ctx.agents.update(main.id, { name: 'Research Bot' })
    ctx.tx.add(main.id, 's', { kind: 'user_message', text: 'we planned the Berlin trip', initiator: 'user' })
    ctx.tx.add(main.id, 's', { kind: 'assistant_text', text: 'zephyrstream secret', streaming: true })
    ctx.store<LibraryDocument>('documents').put({
      id: 'd1', title: 'Packing list', format: 'markdown', content: 'bring a berlin guidebook', createdAt: 1, updatedAt: 1,
    })
    ctx.store<Canvas>('canvases').put({
      id: 'c1', agentId: main.id, title: 'Trip map', version: 3, html: '<p>ignore</p>', createdAt: 1, updatedAt: 1,
    })
    ctx.tasks.start(main.id, 'subagent', 'Book flights')
    ctx.tasks.cancel(ctx.tasks.start(main.id, 'subagent', 'Book hotels').task.id)
    ctx.scheduler.create(main.id, { name: 'Morning digest', prompt: 'summarize berlin news', cron: '0 9 * * *' })

    const of = async (q: string, kind: SearchHit['kind']) => (await searchAll(ctx, q)).filter((h) => h.kind === kind)
    assert.deepEqual((await of('research', 'chat')).map((h) => h.title), ['Research Bot'])
    assert.equal((await of('research', 'chat'))[0]!.entryId, undefined)
    const berlinChats = (await of('berlin', 'chat'))
    assert.equal(berlinChats.length, 1)
    assert.equal(berlinChats[0]!.title, 'Research Bot')
    assert.ok(berlinChats[0]!.entryId)
    assert.match(berlinChats[0]!.detail ?? '', /Berlin/)
    assert.deepEqual((await of('berlin', 'file')).map((h) => h.title), ['Packing list'])
    assert.equal((await of('berlin', 'file'))[0]!.fileType, 'doc')
    assert.deepEqual((await of('map', 'file')).map((h) => ({ title: h.title, fileType: h.fileType, version: h.version })), [{ title: 'Trip map', fileType: 'canvas', version: 3 }])
    assert.deepEqual((await of('book', 'task')).map((h) => h.title), ['Book flights'])
    assert.deepEqual((await of('digest', 'routine')).map((h) => h.title), ['Morning digest'])
    const viaPrompt = (await of('berlin', 'routine'))
    assert.equal(viaPrompt.length, 1)
    assert.match(viaPrompt[0]!.detail ?? '', /berlin/)
    assert.equal((await searchAll(ctx, 'zephyrstream')).length, 0)
    assert.equal((await searchAll(ctx, 'berlin zephyr')).some((h) => h.detail?.includes('zephyr')), false) // streaming text never surfaces
    assert.equal((await searchAll(ctx, '  ')).length, 0)

    const token = 'tok'
    const res = await createApp(ctx, token).request(`/api/search?q=${encodeURIComponent('berlin')}`, { headers: { authorization: `Bearer ${token}` } })
    assert.equal(res.status, 200)
    const body = (await res.json()) as { hits: SearchHit[] }
    assert.ok(body.hits.some((h) => h.kind === 'file' && h.id === 'd1'))
    assert.equal((await createApp(ctx, token).request('/api/search?q=berlin')).status, 401)
  } finally {
    cleanup()
  }
})

test('search: memory lines match on all words; a throwing plugin search and a non-doc library item', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.list().find((a) => a.isMain)!
    const m = ctx.slots.get('memory')
    await m.note(main.id, 'likes oolong tea in the morning')
    await m.note(main.id, 'owns a red bicycle', { scope: 'owner' })
    const mem = async (q: string) => (await searchAll(ctx, q)).filter((h) => h.kind === 'memory')
    assert.deepEqual((await mem('TEA morning')).map((h) => h.title), ['likes oolong tea in the morning'])
    assert.equal((await mem('tea evening')).length, 0)
    assert.equal((await mem('bicycle'))[0]!.detail, 'Shared memory')

    const base = { id: 'x', name: 'X', icon: 'brain', version: '1', description: '', tools: [], outbound: [] } as never as PluginManifest
    ctx.plugins.register({ ...base, id: 'boom', search: () => { throw new Error('nope') } })
    ctx.plugins.register({
      ...base, id: 'fakelib',
      library: () => [{ id: 'u1', pluginId: 'fakelib', kind: 'upload', title: 'zebra scan', createdAt: 1, updatedAt: 1, author: 'owner', text: 'a zebra' }],
      search: () => [{ kind: 'task', id: 't9', title: 'zebra extra' }],
    })
    const hits = await searchAll(ctx, 'zebra')
    assert.deepEqual(hits.filter((h) => h.kind === 'library').map((h) => h.id), ['u1'])
    assert.ok(hits.some((h) => h.id === 't9'))
  } finally {
    cleanup()
  }
})

test('rrf: sums reciprocal ranks across lists, dedupes by kind:id, ties keep list order', () => {
  const h = (kind: SearchHit['kind'], id: string): SearchHit => ({ kind, id, title: id })
  const out = rrf([[h('file', 'a'), h('file', 'b'), h('task', 'x')], [h('file', 'c'), h('file', 'b')], [h('task', 'x')]])
  assert.deepEqual(out.map((x) => `${x.kind}:${x.id}`), ['task:x', 'file:b', 'file:a', 'file:c']) // x: ranks 2+0 beats b: ranks 1+1; a and c tie at rank 0 -> first seen first
  assert.equal(rrf([[h('file', 'a')], [h('chat', 'a')]]).length, 2) // same id, different kind
  assert.deepEqual(rrf([]), [])
})

test('search: semantic mode adds files and memory found only by meaning; keyword mode and keyword hits are unaffected', async () => {
  const { plugin, r } = fakeRetrieval()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plugin], { retrieval: 'fake' })
  try {
    const main = ctx.agents.list().find((a) => a.isMain)!
    const f = createFile(ctx, main.id, 'notes/cars.md', 'I want to buy a car next spring', 'owner')
    const g = createFile(ctx, main.id, 'notes/lamps.md', 'purchase of cheap lamps', 'owner')
    r.upsert({ id: `file:${f.id}`, owner: main.id, kind: 'file', ref: f.id, title: 'notes/cars.md', text: f.text, updatedAt: 1 })
    r.upsert({ id: `file:${g.id}`, owner: main.id, kind: 'file', ref: g.id, title: 'notes/lamps.md', text: g.text, updatedAt: 1 })
    r.upsert({ id: 'memory:m1', owner: 'owner', kind: 'memory', ref: 'm1', title: 'memory', text: 'prefers a physician near the office', updatedAt: 1 })
    await r.idle()
    const ids = (hs: SearchHit[]) => hs.map((h) => `${h.kind}:${h.id}`)
    assert.ok(!ids(await searchAll(ctx, 'purchase automobile')).includes(`file:${f.id}`))
    const sem = await searchAll(ctx, 'purchase automobile', { semantic: true })
    assert.ok(ids(sem).includes(`file:${f.id}`))
    assert.equal(sem.find((h) => h.id === f.id)!.title, 'notes/cars.md')
    assert.ok(ids(await searchAll(ctx, 'doctor', { semantic: true })).includes('memory:m1'))
    // keyword hit stays and appears once
    const kw = ids(await searchAll(ctx, 'lamps')), both = ids(await searchAll(ctx, 'lamps', { semantic: true }))
    assert.equal(both.filter((x) => x === `file:${g.id}`).length, 1)
    assert.ok(kw.includes(`file:${g.id}`) && both.indexOf(`file:${g.id}`) < 2)
    const token = 'tok'
    const res = await createApp(ctx, token).request('/api/search?q=purchase%20automobile&semantic=1', { headers: { authorization: `Bearer ${token}` } })
    assert.ok(((await res.json()) as { hits: SearchHit[] }).hits.some((h) => h.id === f.id))
  } finally {
    cleanup()
  }
})

test('search: a word only in a file body finds the file', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.list().find((a) => a.isMain)!
    const f = createFile(ctx, main.id, 'notes/tax.md', 'Accountant: Pat, quarterly lasagna', 'owner')
    const hit = (await searchAll(ctx, 'lasagna')).find((h) => h.id === f.id)
    assert.ok(hit)
    assert.match(hit!.detail ?? '', /lasagna/)
  } finally { cleanup() }
})
