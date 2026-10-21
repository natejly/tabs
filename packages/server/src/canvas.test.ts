import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyOps, CANVAS_GUIDE, MAX_HTML, restoreVersion } from './canvas.js'
import { recover, type Ctx } from './ctx.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

function withCtx(fn: (x: { ctx: Ctx; a: string }) => Promise<void> | void): Promise<void> | void {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const done = () => (ctx.scheduler.stop(), cleanup())
  const r = fn({ ctx, a: ctx.agents.ensureMain().id })
  return r instanceof Promise ? r.finally(done) : done()
}
const call = (ctx: Ctx, a: string, name: string, input: Record<string, unknown>, turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }) =>
  ctx.plugins.get('canvas')!.tools.find((t) => t.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn } as never)
const mk = async (ctx: Ctx, a: string, html = '<p>a</p><p>b</p>') => {
  const r = await call(ctx, a, 'canvas_create', { title: 'T', html })
  return /canvas (\S+) /.exec(r)![1]!
}

test('create, read, edit, versions', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  assert.equal(await call(ctx, a, 'canvas_read', { id }), 'version 1\n<p>a</p><p>b</p>')
  await call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: '<p>a</p>', new: '<p>z</p>' }, { op: 'set_title', title: 'U' }] })
  assert.equal(await call(ctx, a, 'canvas_read', { id }), 'version 2\n<p>z</p><p>b</p>')
  assert.equal(ctx.canvasVersions.list(id).length, 2)
  assert.equal(ctx.canvases.get(id)!.title, 'U')
  assert.match(await call(ctx, a, 'canvas_list', {}), new RegExp(`^${id} · U · v2 · \\d{4}-`))
}))

test('create adds an artifact entry', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  const e = JSON.stringify(ctx.db.prepare("SELECT data FROM entries WHERE kind='artifact'").all())
  assert.ok(e.includes(id))
}))

test('str_replace with 0 or 2 matches throws and leaves the canvas unchanged', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a, '<i>x</i><i>x</i>')
  const bad = (old: string) => call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'set_title', title: 'N' }, { op: 'str_replace', old, new: 'y' }] })
  await assert.rejects(bad('nope'), /not found/)
  await assert.rejects(bad('x'), /2 times/)
  assert.equal(ctx.canvases.get(id)!.version, 1)
  assert.equal(ctx.canvases.get(id)!.title, 'T')
}))

test('stale baseVersion: unique str_replace rebases, replace_all rejects with the current version', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a)
  await call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: '<p>a</p>', new: '<p>z</p>' }] })
  await call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: '<p>b</p>', new: '<p>y</p>' }] })
  assert.equal(ctx.canvases.get(id)!.html, '<p>z</p><p>y</p>')
  await assert.rejects(call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops: [{ op: 'replace_all', html: 'x' }] }), /version 3/)
}))

test('caps and unknown id', () => withCtx(async ({ ctx, a }) => {
  await assert.rejects(call(ctx, a, 'canvas_create', { title: 'T', html: 'x'.repeat(MAX_HTML + 1) }), /too large/)
  const id = await mk(ctx, a)
  const ops = Array.from({ length: 51 }, () => ({ op: 'set_title', title: 'q' }))
  await assert.rejects(call(ctx, a, 'canvas_edit', { id, baseVersion: 1, ops }), /50/)
  await assert.rejects(call(ctx, a, 'canvas_read', { id: 'nope' }), /No such canvas/)
  assert.throws(() => applyOps('a', 't', [{ op: 'replace_all', html: 'x'.repeat(MAX_HTML + 1) }]), /too large/)
}))

test('history keeps 50 versions; restore makes a new version', () => withCtx(async ({ ctx, a }) => {
  const id = await mk(ctx, a, 'v1')
  for (let v = 1; v < 55; v++) await call(ctx, a, 'canvas_edit', { id, baseVersion: v, ops: [{ op: 'replace_all', html: `v${v + 1}` }] })
  const vs = ctx.canvasVersions.list(id)
  assert.equal(vs.length, 50)
  assert.equal(vs[0]!.version, 6)
  const r = restoreVersion(ctx, id, 10)
  assert.equal(r.version, 56)
  assert.equal(r.html, 'v10')
  assert.throws(() => restoreVersion(ctx, id, 1), /No such version/)
}))

test('taint: reading a canvas with a source taints the turn', () => withCtx(async ({ ctx, a }) => {
  const clean = await mk(ctx, a)
  const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
  const t1 = turn()
  await call(ctx, a, 'canvas_read', { id: clean }, t1)
  assert.equal(t1.tainted, false)
  const dirty = turn()
  dirty.sources.add('web')
  const id = (await call(ctx, a, 'canvas_create', { title: 'W', html: 'w' }, dirty), ctx.canvases.list(a).find((c) => c.title === 'W')!.id)
  assert.equal(ctx.canvases.get(id)!.source, 'web')
  const t2 = turn()
  await call(ctx, a, 'canvas_read', { id }, t2)
  assert.equal(t2.tainted, true)
  assert.ok(t2.sources.has('web'))
}))

test('purgeSource deletes tagged canvases and their versions', () => withCtx(async ({ ctx, a }) => {
  const keep = await mk(ctx, a)
  const turn = { quiet: false, tainted: false, sources: new Set(['web']), source: 'user' as const }
  await call(ctx, a, 'canvas_create', { title: 'W', html: 'w' }, turn)
  const r = await ctx.plugins.purgeSource('web')
  assert.equal(r.canvases, 1)
  assert.deepEqual(ctx.canvases.list().map((c) => c.id), [keep])
  assert.equal(ctx.canvasVersions.list().length, 1)
}))

test('prompt carries the guide only with the canvas plugin', () => withCtx(({ ctx, a }) => {
  const text = (agent = ctx.agents.get(a)!) => buildSystem(ctx, agent, buildSnapshot(ctx, agent)).map((b) => b.text).join('\n')
  assert.ok(text().includes(CANVAS_GUIDE))
  ctx.agents.update(a, { plugins: ['core'] })
  assert.ok(!text().includes(CANVAS_GUIDE))
}))

test('migration adds canvas to Bots with docs once', () => withCtx(({ ctx, a }) => {
  ctx.agents.update(a, { plugins: ['core', 'docs'] })
  recover(ctx)
  assert.deepEqual(ctx.agents.get(a)!.plugins, ['core', 'docs', 'memory', 'canvas'])
  ctx.agents.update(a, { plugins: ['core', 'docs'] })
  recover(ctx)
  assert.deepEqual(ctx.agents.get(a)!.plugins, ['core', 'docs']) // flag set: not re-added
}))
