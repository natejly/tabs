import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Canvas } from '@boathouse/protocol'
import { DEFAULT_SETTINGS } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { createApp } from './http.js'
import { writeVersion } from './plugins/canvas/tools.js'
import { diffHunks, KEEP_VERSIONS, revertChange } from './plugins/versioned.js'
import { FakeClaude, makeCtx } from './testutil.js'

function withCtx(fn: (x: { ctx: Ctx; a: string }) => Promise<void> | void): Promise<void> | void {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const done = () => (ctx.scheduler.stop(), cleanup())
  const r = fn({ ctx, a: ctx.agents.ensureMain().id })
  return r instanceof Promise ? r.finally(done) : done()
}
const TOK = 'tok'.repeat(20)
const api = (ctx: Ctx) => {
  const app = createApp(ctx, TOK)
  return (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { Authorization: `Bearer ${TOK}`, 'Content-Type': 'application/json' } })
}
const lines = (...n: string[]) => n.join('\n')
/** A canvas at version 1 (agent), then each body as a further write by `author`. */
const mk = (ctx: Ctx, a: string, bodies: string[], author: 'agent' | 'owner' = 'agent') => {
  const now = Date.now()
  let c = writeVersion(ctx, { id: `c${now}${Math.random().toString(36).slice(2, 8)}`, agentId: a, title: 'T', version: 0, html: bodies[0]!, createdAt: now, updatedAt: now } as Canvas, 'agent')
  for (const b of bodies.slice(1)) c = writeVersion(ctx, { ...c, html: b }, author)
  return c
}
const cur = (ctx: Ctx, id: string) => ctx.store<Canvas>('canvases').get(id)!
const post = (call: ReturnType<typeof api>, id: string, version: number) => call(`/api/canvases/${id}/revert`, { method: 'POST', body: JSON.stringify({ version }) })

test('setting: defaults on, schema accepts false', async () => {
  assert.equal(DEFAULT_SETTINGS.docDiffs, true)
  await withCtx(async ({ ctx }) => {
    assert.equal(ctx.settings.get().docDiffs, true)
    ctx.settings.put({ docDiffs: false }, 'owner')
    assert.equal(ctx.settings.get().docDiffs, false)
    ctx.settings.put({ docDiffs: true }, 'owner')
    assert.equal(ctx.settings.get().docDiffs, true)
  })
})

test('two agent writes are two versions, each with author agent and the agent name', () => withCtx(async ({ ctx, a }) => {
  const c = mk(ctx, a, ['x', 'x\ny', 'x\ny\nz'])
  const vs = await (await api(ctx)(`/api/canvases/${c.id}/versions`)).json() as { version: number; author: string; by?: string }[]
  assert.deepEqual(vs.map((v) => v.version), [3, 2, 1])
  assert.ok(vs.every((v) => v.author === 'agent' && v.by === ctx.agents.get(a)!.name))
}))

test('diff hunks: add, remove, change', () => {
  assert.deepEqual(diffHunks('a\nb', 'a\nb\nc').hunks, [{ t: ' ', text: 'a' }, { t: ' ', text: 'b' }, { t: '+', text: 'c' }])
  assert.deepEqual(diffHunks('a\nb\nc', 'a\nc').hunks.filter((h) => h.t !== ' '), [{ t: '-', text: 'b' }])
  assert.deepEqual(diffHunks('a\nb\nc', 'a\nB\nc').hunks.filter((h) => h.t !== ' '), [{ t: '-', text: 'b' }, { t: '+', text: 'B' }])
  const big = diffHunks('', Array.from({ length: 900 }, (_, i) => `l${i}`).join('\n'))
  assert.equal(big.hunks.length, 400)
  assert.equal(big.truncated, true)
})

test('diff route: version 1 vs empty, later vs previous, 404', () => withCtx(async ({ ctx, a }) => {
  const c = mk(ctx, a, ['one', 'one\ntwo'])
  const call = api(ctx)
  const d1 = await (await call(`/api/canvases/${c.id}/versions/1/diff`)).json() as { hunks: { t: string; text: string }[]; prevMissing?: boolean; by?: string }
  assert.equal(d1.prevMissing, undefined)
  assert.ok(d1.hunks.some((h) => h.t === '+' && h.text === 'one'))
  assert.equal(d1.by, ctx.agents.get(a)!.name)
  const d2 = await (await call(`/api/canvases/${c.id}/versions/2/diff`)).json() as { hunks: { t: string; text: string }[]; prev: number }
  assert.equal(d2.prev, 1)
  assert.deepEqual(d2.hunks.filter((h) => h.t === '+'), [{ t: '+', text: 'two' }])
  assert.equal((await call(`/api/canvases/${c.id}/versions/9/diff`)).status, 404)
}))

test('revert one change keeps later edits', () => withCtx(async ({ ctx, a }) => {
  const c = mk(ctx, a, [lines('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'), lines('a', 'B', 'c', 'd', 'e', 'f', 'g', 'h'), lines('a', 'B', 'c', 'd', 'e', 'f', 'G', 'h')])
  const call = api(ctx)
  const r = await post(call, c.id, 2)
  assert.equal(r.status, 200)
  assert.equal(cur(ctx, c.id).html, lines('a', 'b', 'c', 'd', 'e', 'f', 'G', 'h'))
  const vs = await (await call(`/api/canvases/${c.id}/versions`)).json() as { version: number; label?: string; author: string }[]
  assert.deepEqual([vs[0]!.version, vs[0]!.author, vs[0]!.label], [4, 'owner', 'revert v2'])
  // reverting the current version equals restoring the one before it
  const c2 = mk(ctx, a, ['p\nq', 'p\nq\nr'])
  await post(call, c2.id, 2)
  assert.equal(cur(ctx, c2.id).html, 'p\nq')
}))

test('conflicting revert is 409 and writes nothing', () => withCtx(async ({ ctx, a }) => {
  const c = mk(ctx, a, [lines('a', 'b', 'c', 'd'), lines('a', 'B', 'c', 'd'), lines('a', 'BB', 'c', 'd')])
  const r = await post(api(ctx), c.id, 2)
  assert.equal(r.status, 409)
  assert.match(((await r.json()) as { error: string }).error, /Later edits changed the same lines/)
  assert.equal(cur(ctx, c.id).version, 3)
  assert.equal(cur(ctx, c.id).html, lines('a', 'BB', 'c', 'd'))
}))

test('owner-authored version cannot be reverted', () => withCtx(async ({ ctx, a }) => {
  const c = mk(ctx, a, ['a', 'a\nb'], 'owner')
  assert.equal((await post(api(ctx), c.id, 2)).status, 400)
  assert.equal((await api(ctx)(`/api/canvases/${c.id}/revert`, { method: 'POST', body: '{}' })).status >= 400, true)
  assert.equal(cur(ctx, c.id).version, 2)
}))

test('revert needs auth', () => withCtx(async ({ ctx, a }) => {
  const c = mk(ctx, a, ['a', 'a\nb'])
  const r = await createApp(ctx, TOK).request(`/api/canvases/${c.id}/revert`, { method: 'POST', body: JSON.stringify({ version: 2 }), headers: { 'Content-Type': 'application/json' } })
  assert.equal(r.status, 401)
}))

test('history is bounded and the oldest kept diff marks prevMissing', () => withCtx(async ({ ctx, a }) => {
  const bodies = Array.from({ length: KEEP_VERSIONS + 5 }, (_, i) => `line ${i}`)
  const c = mk(ctx, a, bodies)
  const call = api(ctx)
  const vs = await (await call(`/api/canvases/${c.id}/versions`)).json() as { version: number }[]
  assert.equal(vs.length, KEEP_VERSIONS)
  const oldest = vs.at(-1)!.version
  assert.equal(oldest, 6)
  const d = await (await call(`/api/canvases/${c.id}/versions/${oldest}/diff`)).json() as { prevMissing?: boolean }
  assert.equal(d.prevMissing, true)
  assert.equal((await post(call, c.id, oldest)).status, 409) // the version before it is gone
}))

test('diff responses hide secrets; revert works on the raw text', () => withCtx(async ({ ctx, a }) => {
  const key = 'sk-ant-api03-' + 'A1b2C3d4'.repeat(6)
  const c = mk(ctx, a, ['top\nbottom', `top\nkey = ${key}\nbottom`])
  const call = api(ctx)
  const body = await (await call(`/api/canvases/${c.id}/versions/2/diff`)).text()
  assert.ok(!body.includes(key) && !body.includes('A1b2C3d4'))
  assert.equal((await post(call, c.id, 2)).status, 200)
  assert.equal(cur(ctx, c.id).html, 'top\nbottom')
}))

test('revertChange: pure cases', () => {
  assert.equal(revertChange('a\nb', 'a\nB', 'a\nB'), 'a\nb')
  assert.equal(revertChange('a\nb\nc', 'a\nb\nc\nd', 'x\na\nb\nc\nd'), 'x\na\nb\nc')
  assert.equal(revertChange('a\nb', 'a\nB', 'a\nZ'), null)
})

test('files: two agent edits are two agent versions with a diff and a revert', () => withCtx(async ({ ctx, a }) => {
  const run = (name: string, input: Record<string, unknown>) => ctx.plugins.get('files')!.tools.find((x) => x.name === name)!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const } } as never)
  const id = /file (\S+) /.exec(await run('file_create', { name: 'n.md', text: lines('a', 'b', 'c', 'd', 'e', 'f', 'g') }))![1]!
  await run('file_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: 'b', new: 'B' }] })
  await run('file_edit', { id, baseVersion: 2, ops: [{ op: 'str_replace', old: 'g', new: 'G' }] })
  const call = api(ctx)
  const vs = await (await call(`/api/files/${id}/versions`)).json() as { version: number; author: string; by?: string }[]
  assert.deepEqual(vs.map((v) => [v.version, v.author, v.by]), [3, 2, 1].map((n) => [n, 'agent', ctx.agents.get(a)!.name]))
  const d = await (await call(`/api/files/${id}/versions/2/diff`)).json() as { hunks: { t: string; text: string }[] }
  assert.deepEqual(d.hunks.filter((h) => h.t === '-' || h.t === '+'), [{ t: '-', text: 'b' }, { t: '+', text: 'B' }])
  assert.equal((await call(`/api/files/${id}/revert`, { method: 'POST', body: JSON.stringify({ version: 2 }) })).status, 200)
  assert.equal(((await (await call(`/api/files/${id}`)).json()) as { text: string }).text, lines('a', 'b', 'c', 'd', 'e', 'f', 'G'))
}))
