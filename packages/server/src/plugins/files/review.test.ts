import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx } from '../../testutil.js'
import plugin from './index.js'
import { linesNote, markReviewed, reviewedVersion, reviewRoutes } from './review.js'
import { createFile, files, saveFile, writeFile } from './tools.js'

test('reviewed marker: per file, defaults to 0, never moves backwards, bounded by the file version', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const agent = ctx.agents.ensureMain()
    const f = createFile(ctx, agent.id, 'notes/a.md', 'one\n', 'agent')
    const app = new Hono()
    app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400))
    reviewRoutes(app, ctx)
    const get = async () => ((await (await app.request(`/api/files/${f.id}/reviewed`)).json()) as { version: number }).version
    const post = (version: number) => app.request(`/api/files/${f.id}/reviewed`, { method: 'POST', body: JSON.stringify({ version }), headers: { 'content-type': 'application/json' } })
    assert.equal(await get(), 0)
    assert.equal((await post(5)).status, 400) // not a version yet
    writeFile(ctx, { ...files(ctx).get(f.id)!, text: 'two\n' }, 'agent')
    assert.equal((await post(2)).status, 200)
    assert.equal((await post(1)).status, 200)
    assert.equal(await get(), 2)
    assert.equal(reviewedVersion(ctx, 'other'), 0)
    markReviewed(ctx, 'other', 3)
    assert.equal(reviewedVersion(ctx, 'other'), 3)
    assert.equal((await app.request('/api/files/nope/reviewed')).status, 404)
  } finally { m.cleanup() }
})

test('optimistic save: a stale baseVersion is refused (the route turns it into 409), a current one makes an owner version', () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const agent = ctx.agents.ensureMain()
    const f = createFile(ctx, agent.id, 'a.txt', 'x', 'agent')
    writeFile(ctx, { ...files(ctx).get(f.id)!, text: 'bot edit' }, 'agent') // v2 while the owner still holds v1
    assert.equal(saveFile(ctx, files(ctx).get(f.id)!, 1, 'mine'), undefined)
    assert.equal(files(ctx).get(f.id)!.text, 'bot edit')
    const ok = saveFile(ctx, files(ctx).get(f.id)!, 2, 'mine')
    assert.equal(ok?.version, 3)
    assert.equal(ok?.text, 'mine')
  } finally { m.cleanup() }
})

test('viewing: selected lines reach the owning Bot (numbers only), flag a stale version, and are validated', () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const agent = ctx.agents.ensureMain()
    const f = createFile(ctx, agent.id, 'src/a.ts', 'a\nb\nc\n', 'agent')
    assert.equal(linesNote(undefined, 1, 1), '')
    const note = plugin.viewing!(ctx, agent, { kind: 'file', id: f.id, version: 1, lines: { from: 2, to: 3 } })!
    assert.match(note, /owner is viewing file "a.ts"/)
    assert.match(note, /selected lines 2-3/)
    assert.doesNotMatch(note, /re-read it first/)
    writeFile(ctx, { ...files(ctx).get(f.id)!, text: 'a\nB\nc\n' }, 'agent')
    assert.match(plugin.viewing!(ctx, agent, { kind: 'file', id: f.id, version: 1, lines: { from: 2, to: 3 } })!, /saw v1; the file is now v2/)
    assert.equal(plugin.viewing!(ctx, agent, { kind: 'file', id: f.id })!.includes('selected lines'), false)
    assert.deepEqual(plugin.parseViewing!({ lines: { from: 2, to: 3 }, junk: 1 }), { lines: { from: 2, to: 3 } })
    assert.equal(plugin.parseViewing!({}), undefined)
    assert.throws(() => plugin.parseViewing!({ lines: { from: 3, to: 2 } }), /viewing\.lines/)
    assert.throws(() => plugin.parseViewing!({ lines: { from: 0, to: 2 } }), /viewing\.lines/)
    assert.throws(() => plugin.parseViewing!({ lines: 'x' }), /viewing\.lines/)
  } finally { m.cleanup() }
})
