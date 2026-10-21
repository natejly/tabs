import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from './http.js'
import { mem, OWNER } from './plugins/memory/optmem.js'
import { FakeClaude, makeCtx } from './testutil.js'

const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const h = { authorization: 'Bearer tok' }
  const get = async () => (await app.request('/api/onboarding', { headers: h })).json() as Promise<{ show: boolean; done: boolean }>
  const complete = async () => (await app.request('/api/onboarding/complete', { method: 'POST', headers: h })).json() as Promise<{ done: boolean; at: number }>
  return { ...m, get, complete }
}

test('Transcript.count is per agent', () => {
  const { ctx, cleanup } = mk()
  assert.equal(ctx.tx.count('a'), 0)
  ctx.tx.add('a', 's', { kind: 'notice', text: 'x' })
  ctx.tx.add('a', 's', { kind: 'notice', text: 'y' })
  ctx.tx.add('b', 's', { kind: 'notice', text: 'z' })
  assert.deepEqual([ctx.tx.count('a'), ctx.tx.count('b'), ctx.tx.count('c')], [2, 1, 0])
  cleanup()
})

test('a fresh install shows onboarding and the main Bot has no seeded entry', async () => {
  const { ctx, get, cleanup } = mk()
  assert.equal(ctx.tx.count(ctx.agents.ensureMain().id), 0)
  assert.deepEqual(await get(), { show: true, done: false })
  cleanup()
})

test('each condition alone hides it; a room does not count as a Bot', async () => {
  const a = mk()
  mem(a.ctx).append(OWNER, 'Name: Ada', 'owner', 0, 'x')
  assert.equal((await a.get()).show, false)
  a.cleanup()
  const b = mk()
  b.ctx.agents.create({ name: 'Second' })
  assert.equal((await b.get()).show, false)
  b.cleanup()
  const c = mk()
  c.ctx.tx.add(c.ctx.agents.ensureMain().id, 's', { kind: 'notice', text: 'hi' })
  assert.equal((await c.get()).show, false)
  c.cleanup()
  const d = mk()
  d.ctx.agents.create({ name: 'Room', kind: 'room', memberAgentIds: [d.ctx.agents.ensureMain().id] })
  assert.equal((await d.get()).show, true)
  d.cleanup()
  const e = mk()
  await e.complete()
  assert.deepEqual(await e.get(), { show: false, done: true })
  e.cleanup()
})

test('complete is idempotent and keeps the first timestamp', async () => {
  const { complete, cleanup } = mk()
  const first = await complete()
  assert.equal(first.done, true)
  await new Promise((r) => setTimeout(r, 5))
  assert.equal((await complete()).at, first.at)
  cleanup()
})

test('requires auth', async () => {
  const { ctx, cleanup } = mk()
  assert.equal((await createApp(ctx, 'tok').request('/api/onboarding')).status, 401)
  cleanup()
})
