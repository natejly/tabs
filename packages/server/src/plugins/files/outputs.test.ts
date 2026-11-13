import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { outputRoutes, threadOutputs } from './outputs.js'
import { markReviewed } from './reviewmark.js'
import { createFile, files, writeFile, versions } from './tools.js'
import type { Ctx } from '../../ctx.js'

const card = (ctx: Ctx, agentId: string, sid: string, f: { id: string; name: string; version: number }) => ctx.tx.add(agentId, sid, { kind: 'artifact', type: 'file', id: f.id, title: f.name, version: f.version } as never)

test('outputs: a thread lists the files its Bot wrote, with New / Reviewed / Reverted, and nothing from other threads', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const agent = ctx.agents.ensureMain()
    const a = createFile(ctx, agent.id, 'notes/a.md', 'one\n', 'owner') // v1 by the owner
    const b = createFile(ctx, agent.id, 'b.md', 'bee\n', 'agent', undefined) // made by the Bot in T1
    card(ctx, agent.id, 'T1', b)
    const a2 = writeFile(ctx, { ...files(ctx).get(a.id)!, text: 'two\n' }, 'agent') // Bot edits a in T1: v2
    card(ctx, agent.id, 'T1', a2)
    const c = createFile(ctx, agent.id, 'c.md', 'see\n', 'agent')
    card(ctx, agent.id, 'T2', c) // another thread's
    card(ctx, agent.id, 'T1', { id: 'gone', name: 'gone.md', version: 1 }) // deleted since

    const out = () => threadOutputs(ctx, agent.id, 'T1')
    let o = out()
    assert.deepEqual(o.map((x) => x.path).sort(), ['b.md', 'notes/a.md'])
    const oa = o.find((x) => x.id === a.id)!
    assert.deepEqual([oa.state, oa.created, oa.firstVersion, oa.botVersion, oa.baseVersion], ['new', false, 2, 2, 1])
    const ob = o.find((x) => x.id === b.id)!
    assert.deepEqual([ob.created, ob.baseVersion], [true, undefined])

    markReviewed(ctx, a.id, 2)
    assert.equal(out().find((x) => x.id === a.id)!.state, 'reviewed')
    // Bot edits again after review: new again
    const a3 = writeFile(ctx, { ...files(ctx).get(a.id)!, text: 'three\n' }, 'agent')
    card(ctx, agent.id, 'T1', a3)
    assert.equal(out().find((x) => x.id === a.id)!.state, 'new')

    // Revert through the existing restore route: back to the text from before the Bot touched it
    const { fileRoutes } = await import('./tools.js')
    const app = new Hono()
    app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400))
    fileRoutes(app, ctx, '/api/files')
    outputRoutes(app, ctx)
    const r = await app.request(`/api/files/${a.id}/restore`, { method: 'POST', body: JSON.stringify({ version: 1 }), headers: { 'content-type': 'application/json' } })
    assert.equal(r.status, 200)
    assert.equal(files(ctx).get(a.id)!.text, 'one\n')
    o = out()
    assert.equal(o.find((x) => x.id === a.id)!.state, 'reverted')
    assert.equal(versions(ctx).get(`${a.id}:${files(ctx).get(a.id)!.version}`)?.label, 'restore')
    // Undo the revert (restore the Bot's last version): not reverted any more
    await app.request(`/api/files/${a.id}/restore`, { method: 'POST', body: JSON.stringify({ version: 3 }), headers: { 'content-type': 'application/json' } })
    assert.notEqual(out().find((x) => x.id === a.id)!.state, 'reverted')

    // HTTP shape
    const res = await app.request(`/api/files/outputs?agentId=${agent.id}&sessionId=T1`)
    assert.equal(res.status, 200)
    assert.equal(((await res.json()) as unknown[]).length, 2)
    assert.equal((await app.request('/api/files/outputs?agentId=nobody&sessionId=T1')).status, 404)
  } finally { m.cleanup() }
})

test('reviewed marker: per file, default 0, never moves back, bounded by the file version', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const agent = ctx.agents.ensureMain()
    const f = createFile(ctx, agent.id, 'a.md', 'x\n', 'agent')
    const app = new Hono()
    app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400))
    outputRoutes(app, ctx)
    const get = async () => ((await (await app.request(`/api/files/${f.id}/reviewed`)).json()) as { version: number }).version
    const post = (version: number) => app.request(`/api/files/${f.id}/reviewed`, { method: 'POST', body: JSON.stringify({ version }), headers: { 'content-type': 'application/json' } })
    assert.equal(await get(), 0)
    assert.equal((await post(5)).status, 400)
    assert.equal((await post(1)).status, 200)
    writeFile(ctx, { ...files(ctx).get(f.id)!, text: 'y\n' }, 'agent')
    await post(2); await post(1)
    assert.equal(await get(), 2)
    assert.equal((await app.request('/api/files/nope/reviewed')).status, 404)
  } finally { m.cleanup() }
})
