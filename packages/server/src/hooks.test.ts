import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { recover } from './ctx.js'
import { createApp } from './http.js'
import type { PluginManifest } from './plugins/types.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

const fake = (o: Partial<PluginManifest> = {}): PluginManifest => ({
  id: 'fake', name: 'Fake', icon: 'x', version: '1.0.0', description: 'fake', hot: [], outbound: [], defaultEnabled: false,
  tools: [{ name: 'fake_tool', description: 'd', properties: {}, required: [], summary: () => 's', run: async () => 'ok' }],
  ...o,
})
const mk = (...plugins: PluginManifest[]) => makeCtx(new FakeClaude([]), undefined, plugins)
const system = (ctx: ReturnType<typeof mk>['ctx'], plugins: string[]) => {
  const a = ctx.agents.update(ctx.agents.ensureMain().id, { plugins })
  return buildSystem(ctx, a, buildSnapshot(ctx, a))
}

test('collections create a usable store; undeclared throws', () => {
  const { ctx, cleanup } = mk(fake({ collections: ['fakes'] }))
  const s = ctx.store<{ id: string }>('fakes')
  s.put({ id: 'a' })
  assert.deepEqual(s.list(), [{ id: 'a' }])
  assert.throws(() => ctx.store('undeclared'), /undeclared/)
  cleanup()
})

test('schema DDL runs', () => {
  const { ctx, cleanup } = mk(fake({ schema: ['CREATE TABLE IF NOT EXISTS fake_raw(k TEXT)'] }))
  ctx.db.prepare('INSERT INTO fake_raw(k) VALUES(?)').run('v')
  cleanup()
})

test('routes answer behind auth', async () => {
  const { ctx, cleanup } = mk(fake({ routes: (app) => void app.get('/api/fake', (c) => c.json({ hi: 1 })) }))
  const app = createApp(ctx, 'tok')
  assert.equal((await app.request('/api/fake')).status, 401)
  const r = await app.request('/api/fake', { headers: { authorization: 'Bearer tok' } })
  assert.deepEqual(await r.json(), { hi: 1 })
  cleanup()
})

test('a route outside /api is still behind auth', async () => {
  const { ctx, cleanup } = mk(fake({ routes: (app) => void app.get('/open', (c) => c.text('x')) }))
  const app = createApp(ctx, 'tok')
  assert.equal((await app.request('/open')).status, 401)
  assert.equal((await app.request('/open', { headers: { authorization: 'Bearer tok' } })).status, 200)
  cleanup()
})

test('duplicate route across plugins throws naming both', () => {
  const r = (app: import('hono').Hono) => void app.get('/api/dup', (c) => c.text('x'))
  const { ctx, cleanup } = mk(fake({ routes: r }), fake({ id: 'other', routes: r, tools: [] }))
  assert.throws(() => createApp(ctx, 'tok'), /GET \/api\/dup.*fake.*other/)
  cleanup()
})

test('guide only when the turn has a plugin tool; context is its own block after the persona', () => {
  const { ctx, cleanup } = mk(fake({ guide: 'FAKE-GUIDE', context: (_c, a, has) => (has('fake_tool') ? `CTX ${a.name}` : undefined) }))
  const on = system(ctx, ['core', 'fake'])
  assert.match(on[1]!.text, /FAKE-GUIDE/)
  assert.equal(on.length, 3)
  assert.match(on[2]!.text, /^CTX /)
  const off = system(ctx, ['core'])
  assert.doesNotMatch(off.map((b) => b.text).join(''), /FAKE-GUIDE|CTX/)
  cleanup()
})

test('a disabled plugin keeps its route', async () => {
  const { ctx, cleanup } = mk(fake({ guide: 'FAKE-GUIDE', routes: (app) => void app.get('/api/fake', (c) => c.text('up')) }))
  assert.doesNotMatch(system(ctx, ['core']).map((b) => b.text).join(''), /FAKE-GUIDE/)
  const r = await createApp(ctx, 'tok').request('/api/fake', { headers: { authorization: 'Bearer tok' } })
  assert.equal(await r.text(), 'up')
  cleanup()
})

test('a throwing migrate does not stop boot or later migrates', () => {
  const ran: string[] = []
  const { ctx, cleanup } = mk(fake({ migrate: () => { throw new Error('boom') } }), fake({ id: 'next', tools: [], migrate: () => void ran.push('next') }))
  const orig = console.error
  const logged: string[] = []
  console.error = (...a: unknown[]) => void logged.push(a.join(' '))
  try { recover(ctx) } finally { console.error = orig }
  assert.deepEqual(ran, ['next'])
  assert.ok(logged.some((l) => l.includes('fake') && l.includes('boom')))
  cleanup()
})

test('bot delete calls onAgentDelete', async () => {
  const seen: string[] = []
  const { ctx, cleanup } = mk(fake({ onAgentDelete: (_c, id) => void seen.push(id) }))
  const id = ctx.agents.create({ name: 'B' }).id
  const r = await createApp(ctx, 'tok').request(`/api/agents/${id}`, { method: 'DELETE', headers: { authorization: 'Bearer tok' } })
  assert.equal(r.status, 200)
  assert.deepEqual(seen, [id])
  cleanup()
})

test('purgeSource calls each plugin purgeSource', async () => {
  const { ctx, cleanup } = mk(fake({ purgeSource: (_c, src) => (src === 'web' ? 3 : 0) }))
  const r = await ctx.plugins.purgeSource('web')
  assert.deepEqual(r.plugins, { canvas: 0, fake: 3 })
  cleanup()
})

test('duplicate collection/table across plugins throws naming both', () => {
  assert.throws(() => mk(fake({ collections: ['t'] }), fake({ id: 'other', collections: ['t'], tools: [] })), /t.*fake.*other/)
  assert.throws(() => mk(fake({ schema: ['CREATE TABLE IF NOT EXISTS t(a)'] }), fake({ id: 'other', schema: ['create table if not exists "t"(b)'], tools: [] })), /t.*fake.*other/)
})

test('a plugin table colliding with a core table throws naming the plugin', () => {
  assert.throws(() => mk(fake({ collections: ['tasks'] })), /tasks.*core.*fake/)
  assert.throws(() => mk(fake({ schema: ['CREATE TABLE IF NOT EXISTS entries(a)'] })), /entries.*core.*fake/)
})

test('a throwing purgeSource / onAgentDelete is logged and does not stop the others', async () => {
  const boom = () => { throw new Error('boom') }
  const { ctx, cleanup } = mk(fake({ purgeSource: boom, onAgentDelete: boom }), fake({ id: 'next', tools: [], purgeSource: () => 2 }))
  const orig = console.error
  const logged: string[] = []
  console.error = (...a: unknown[]) => void logged.push(a.join(' '))
  try {
    const r = await ctx.plugins.purgeSource('web')
    assert.equal(r.plugins.next, 2)
    assert.ok(!('fake' in r.plugins))
    const id = ctx.agents.create({ name: 'B' }).id
    assert.equal((await createApp(ctx, 'tok').request(`/api/agents/${id}`, { method: 'DELETE', headers: { authorization: 'Bearer tok' } })).status, 200)
  } finally { console.error = orig }
  assert.ok(logged.some((l) => l.includes('[plugin fake] purgeSource failed: boom')))
  assert.ok(logged.some((l) => l.includes('[plugin fake] onAgentDelete failed: boom')))
  cleanup()
})

test('core files carry no canvas references', () => {
  for (const f of ['http', 'db', 'prompt', 'snapshot', 'ctx', 'plugins/registry']) {
    const src = fs.readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /canvas|Canvas|CANVAS/, f)
  }
})
