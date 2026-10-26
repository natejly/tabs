import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Canvas, LibraryDocument, SearchHit } from '@boathouse/protocol'
import type { PluginManifest } from './plugins/types.js'
import { createApp } from './http.js'
import { searchAll } from './search.js'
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
    assert.equal((await searchAll(ctx, 'berlin zephyr')).length, 0)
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
