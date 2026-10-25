import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Canvas, LibraryDocument, SearchHit } from '@boathouse/protocol'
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

    const of = (q: string, kind: SearchHit['kind']) => searchAll(ctx, q).filter((h) => h.kind === kind)
    assert.deepEqual(of('research', 'chat').map((h) => h.title), ['Research Bot'])
    assert.equal(of('research', 'chat')[0]!.entryId, undefined)
    const berlinChats = of('berlin', 'chat')
    assert.equal(berlinChats.length, 1)
    assert.equal(berlinChats[0]!.title, 'Research Bot')
    assert.ok(berlinChats[0]!.entryId)
    assert.match(berlinChats[0]!.detail ?? '', /Berlin/)
    assert.deepEqual(of('berlin', 'file').map((h) => h.title), ['Packing list'])
    assert.equal(of('berlin', 'file')[0]!.fileType, 'doc')
    assert.deepEqual(of('map', 'file').map((h) => ({ title: h.title, fileType: h.fileType, version: h.version })), [{ title: 'Trip map', fileType: 'canvas', version: 3 }])
    assert.deepEqual(of('book', 'task').map((h) => h.title), ['Book flights'])
    assert.deepEqual(of('digest', 'routine').map((h) => h.title), ['Morning digest'])
    const viaPrompt = of('berlin', 'routine')
    assert.equal(viaPrompt.length, 1)
    assert.match(viaPrompt[0]!.detail ?? '', /berlin/)
    assert.equal(searchAll(ctx, 'zephyrstream').length, 0)
    assert.equal(searchAll(ctx, 'berlin zephyr').length, 0)
    assert.equal(searchAll(ctx, '  ').length, 0)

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
