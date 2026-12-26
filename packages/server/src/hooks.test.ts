import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { recover } from './ctx.js'
import { createApp } from './http.js'
import { Coll } from './db.js'
import { mem, OWNER } from './plugins/optmem/optmem.js'
import memory from './plugins/memory/index.js'
import optmem from './plugins/optmem/index.js'
import type { PluginManifest } from './plugins/types.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

const fake = (o: Partial<PluginManifest> = {}): PluginManifest => ({
  id: 'fake', name: 'Fake', icon: 'x', version: '1.0.0', description: 'fake', hot: [], outbound: [], defaultEnabled: false,
  tools: [{ name: 'fake_tool', description: 'd', properties: {}, required: [], summary: () => 's', run: async () => 'ok' }],
  ...o,
})
const NOON = Date.UTC(1970, 0, 1, 12)
const memAppend = (ctx: ReturnType<typeof mk>['ctx'], a: string) => mem(ctx).append(a, 'Owner is a vegetarian', undefined, NOON) // dates are the owner's day now (audit M5): noon UTC is 1970-01-01 in every zone within 11 h
const mk = (...plugins: PluginManifest[]) => makeCtx(new FakeClaude([]), undefined, plugins)
const system = async (ctx: ReturnType<typeof mk>['ctx'], plugins: string[]) => {
  const a = ctx.agents.update(ctx.agents.ensureMain().id, { plugins })
  return (await buildSystem(ctx, a, buildSnapshot(ctx, a))).filter((b) => !/^(Not connected|Enabled but not connected|You are running on |Files of this Bot|Web: |You are the owner's personal assistant, and this chat is a text thread)/.test(b.text)) // the connection list, the serving-model line (providers, ambient) and the Web note (the Claude plan has no built-in search, so Web adds its own) are their own blocks, tested in v3.test.ts and providers/context.test.ts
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
  const { ctx, cleanup } = mk(fake({ routes: (app) => void app.get('/fake-outside', (c) => c.text('x')) }))
  const app = createApp(ctx, 'tok')
  assert.equal((await app.request('/fake-outside')).status, 401)
  assert.equal((await app.request('/fake-outside', { headers: { authorization: 'Bearer tok' } })).status, 200)
  cleanup()
})

test('duplicate route across plugins throws naming both', () => {
  const r = (app: import('hono').Hono) => void app.get('/api/dup', (c) => c.text('x'))
  const { ctx, cleanup } = mk(fake({ routes: r }), fake({ id: 'other', routes: r, tools: [] }))
  assert.throws(() => createApp(ctx, 'tok'), /GET \/api\/dup.*fake.*other/)
  cleanup()
})

test('guide only when the turn has a plugin tool; context is its own block after the persona', async () => {
  const { ctx, cleanup } = mk(fake({ guide: 'FAKE-GUIDE', context: (_c, a, has) => (has('fake_tool') ? `CTX ${a.name}` : undefined) }))
  const on = (await system(ctx, ['core', 'fake'])).filter((b) => !/^Your memory is empty/.test(b.text)) // memory is part of Core, so its wake block is always there
  assert.match(on[1]!.text, /FAKE-GUIDE/)
  assert.equal(on.length, 3)
  assert.match(on[2]!.text, /^CTX /)
  const off = await system(ctx, ['core'])
  assert.doesNotMatch(off.map((b) => b.text).join(''), /FAKE-GUIDE|CTX/)
  cleanup()
})

test('context of a plugin the Bot has not enabled is not included', async () => {
  const { ctx, cleanup } = mk(fake({ context: () => 'ALWAYS-CTX' }))
  assert.doesNotMatch((await system(ctx, ['core'])).map((b) => b.text).join(''), /ALWAYS-CTX/)
  assert.match((await system(ctx, ['core', 'fake'])).map((b) => b.text).join(''), /ALWAYS-CTX/)
  cleanup()
})

test('a throwing context is logged and skipped', async () => {
  const { ctx, cleanup } = mk(fake({ context: () => { throw new Error('boom') } }), fake({ id: 'next', tools: [{ name: 'next_tool', description: 'd', properties: {}, required: [], summary: () => 's', run: async () => 'ok' }], context: () => 'NEXT-CTX' }))
  const orig = console.error
  const logged: string[] = []
  console.error = (...a: unknown[]) => void logged.push(a.join(' '))
  let text = ''
  try { text = (await system(ctx, ['core', 'fake', 'next'])).map((b) => b.text).join('') } finally { console.error = orig }
  assert.match(text, /NEXT-CTX/)
  assert.ok(logged.some((l) => l.includes('[plugin fake] context failed: boom')))
  cleanup()
})

test('async migrate completes before recover resolves, sequentially', async () => {
  const ran: string[] = []
  const slow = async () => { await new Promise((r) => setTimeout(r, 20)); ran.push('slow') }
  const { ctx, cleanup } = mk(fake({ migrate: slow }), fake({ id: 'next', tools: [], migrate: () => void ran.push('next') }))
  await recover(ctx)
  assert.deepEqual(ran, ['slow', 'next'])
  cleanup()
})

test('a disabled plugin keeps its route', async () => {
  const { ctx, cleanup } = mk(fake({ guide: 'FAKE-GUIDE', routes: (app) => void app.get('/api/fake', (c) => c.text('up')) }))
  assert.doesNotMatch((await system(ctx, ['core'])).map((b) => b.text).join(''), /FAKE-GUIDE/)
  const r = await createApp(ctx, 'tok').request('/api/fake', { headers: { authorization: 'Bearer tok' } })
  assert.equal(await r.text(), 'up')
  cleanup()
})

test('a throwing migrate does not stop boot or later migrates', async () => {
  const ran: string[] = []
  const { ctx, cleanup } = mk(fake({ migrate: () => { throw new Error('boom') } }), fake({ id: 'next', tools: [], migrate: () => void ran.push('next') }))
  const orig = console.error
  const logged: string[] = []
  console.error = (...a: unknown[]) => void logged.push(a.join(' '))
  try { await recover(ctx) } finally { console.error = orig }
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
  assert.deepEqual(r.plugins, { memory: 0, optmem: 0, retrieval: 0, docs: 0, canvas: 0, genui: 0, files: 0, fake: 3 })
  cleanup()
})

test('duplicate collection/table across plugins throws naming both', () => {
  assert.throws(() => mk(fake({ collections: ['t'] }), fake({ id: 'other', collections: ['t'], tools: [] })), /t.*fake.*other/)
  assert.throws(() => mk(fake({ schema: ['CREATE TABLE IF NOT EXISTS t(a)'] }), fake({ id: 'other', schema: ['create table if not exists "t"(b)'], tools: [] })), /t.*fake.*other/)
})

test('a plugin table colliding with a core table throws naming the plugin', () => {
  assert.throws(() => mk(fake({ collections: ['tasks'] })), /tasks.*core.*fake/)
  assert.throws(() => mk(fake({ schema: ['CREATE TABLE IF NOT EXISTS entries(a)'] })), /entries.*core.*fake/)
  assert.throws(() => mk(fake({ collections: ['audit'] })), /audit.*core.*fake/)
  assert.throws(() => mk(fake({ schema: ['CREATE TABLE IF NOT EXISTS usage(a)'] })), /usage.*core.*fake/)
})

test('a throwing purgeSource / onAgentDelete is logged and does not stop the others', async () => {
  const boom = () => { throw new Error('boom') }
  const { ctx, cleanup } = mk(fake({ purge: boom, purgeSource: boom, onAgentDelete: boom }), fake({ id: 'next', tools: [], purgeSource: () => 2 }))
  const orig = console.error
  const logged: string[] = []
  console.error = (...a: unknown[]) => void logged.push(a.join(' '))
  try {
    const r = await ctx.plugins.purgeSource('web')
    assert.equal(r.plugins.next, 2)
    assert.ok(!('fake' in r.plugins))
    const audit = ctx.db.prepare("SELECT data FROM audit WHERE kind='plugin_purged'").all().map((x) => JSON.parse((x as { data: string }).data))
    assert.deepEqual(audit[0].errors, ['fake'])
    await ctx.plugins.purgeSource('fake') // its own purge throws too: still audited, not rejected
    const id = ctx.agents.create({ name: 'B' }).id
    assert.equal((await createApp(ctx, 'tok').request(`/api/agents/${id}`, { method: 'DELETE', headers: { authorization: 'Bearer tok' } })).status, 200)
  } finally { console.error = orig }
  assert.ok(logged.some((l) => l.includes('[plugin fake] purgeSource failed: boom')))
  assert.ok(logged.some((l) => l.includes('[plugin fake] purge failed: boom')))
  assert.ok(logged.some((l) => l.includes('[plugin fake] onAgentDelete failed: boom')))
  cleanup()
})

test('core files carry no canvas, memory or document references', () => {
  for (const f of ['http', 'db', 'prompt', 'snapshot', 'ctx', 'plugins/registry', 'slots']) {
    const src = fs.readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /canvas|Canvas|CANVAS/, f)
    assert.doesNotMatch(f === 'slots' ? src.replace('wake(agentId', '') : src, /mem_|OptMem|wake|ctx\.mem|documents|ctx\.docs|migrateMemory/, f) // the memory interface's own `wake` member is the one allowed word
  }
})

test('core files carry no box or Docker references', () => {
  for (const f of ['ctx', 'http', 'snapshot', 'plugins/registry'])
    assert.doesNotMatch(fs.readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8'), /(?<![a-z])box|Docker|docker/, f) // 'inbox' is not a box reference
})

test('core files other than the loop seam carry no vault references', () => {
  for (const f of ['http', 'db', 'prompt', 'snapshot', 'plugins/registry', 'approvals']) assert.doesNotMatch(fs.readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8'), /vault|Vault/, f)
})

const MEM_LINES = [memory.guide!, optmem.guide!]
import docsPlugin from './plugins/docs/index.js'
const DOC_LINE = docsPlugin.guide!
const count = (hay: string, needle: string) => hay.split(needle).length - 1

test('buildSystem: block count, order and text are stable with memory, canvas and docs', async () => {
  const { ctx, cleanup } = mk()
  const main = ctx.agents.ensureMain().id
  memAppend(ctx, main)
  const all = await system(ctx, ['core', 'memory', 'docs', 'canvas'])
  assert.equal(all.length, 3)
  assert.ok(!(all[0] as { cache_control?: unknown }).cache_control)
  assert.ok((all[1] as { cache_control?: unknown }).cache_control)
  assert.equal(all[2]!.text, 'Your memory, oldest first (1 memories). "#a-b" lines are summaries of that range.\n#0 1970-01-01 Owner is a vegetarian')
  assert.match(all[1]!.text, /^Your name is /)
  assert.match(all[1]!.text, /Canvases: live React pages/)
  const head = all[0]!.text + all[1]!.text
  for (const l of MEM_LINES) assert.equal(count(head, l), 1)
  assert.equal(count(head, DOC_LINE), 1)
  // shared owner memory: its own block BEFORE the Bot's block, persona (cached block) untouched
  const persona = all[1]!.text
  mem(ctx).append(OWNER, 'Name: Ada', 'owner', NOON, main)
  const withShared = await system(ctx, ['core', 'memory', 'docs', 'canvas'])
  assert.equal(withShared.length, 4)
  assert.equal(withShared[1]!.text, persona)
  assert.equal(withShared[2]!.text, 'What you know about the owner, shared by all Bots, oldest first (1 notes; summaries need memory_zoom {scope: "owner"}). "#a-b" lines are summaries of that range.\n#0 1970-01-01 Name: Ada')
  assert.equal(withShared[3]!.text, all[2]!.text)
  assert.doesNotMatch(persona, /About the owner/)
  // memory, docs and canvas are part of Core: a narrow stored list gets the identical prompt
  const none = await system(ctx, ['core'])
  assert.deepEqual(none.map((b) => b.text), withShared.map((b) => b.text))
  cleanup()
})

test('retired profile plugin id is stripped from Bots once; rooms untouched', async () => {
  const { ctx, cleanup } = mk()
  const a = ctx.agents.ensureMain().id
  new Coll<import('@boathouse/protocol').Agent>(ctx.db, 'agents').put({ ...ctx.agents.get(a)!, plugins: ['core', 'memory', 'profile'] })
  await recover(ctx)
  // 'code' is Core since cce1fd928 (read-time union), so stored lists no longer carry it
  assert.deepEqual(ctx.agents.get(a)!.plugins!.filter((p) => !ctx.plugins.everyBotIds().includes(p)), ['core', 'memory', 'files', 'ownerprofile', 'selfimprove', 'python', 'botcomputer']) // connections are added besides
  await recover(ctx)
  assert.deepEqual(ctx.agents.get(a)!.plugins!.filter((p) => !ctx.plugins.everyBotIds().includes(p)), ['core', 'memory', 'files', 'ownerprofile', 'selfimprove', 'python', 'botcomputer']) // connections are added besides
  cleanup()
})

// A test that fails before its cleanup() (or an app that skips shutdown) must not keep the process alive: cron jobs are unref'd like the tick.
test('a booted ctx holds no ref\'d timer, so the process can exit without cleanup()', async () => {
  const { ctx, cleanup } = mk()
  try {
    ctx.agents.ensureMain()
    ctx.scheduler.create(ctx.agents.ensureMain().id, { name: 'cron', prompt: 'x', cron: '0 9 * * *' })
    await recover(ctx)
    assert.ok(ctx.scheduler.list().some((r) => r.trigger.kind === 'cron' && r.nextRunAt), 'a cron routine is armed')
    // recover() starts short-lived probes that end by themselves; a cron job's 30 s timer would not.
    const live = () => process.getActiveResourcesInfo().filter((x) => x === 'Timeout')
    for (let i = 0; i < 100 && live().length; i++) await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual(live(), [])
  } finally { cleanup() }
})
