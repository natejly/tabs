// The New tab's cached engine list: served at once, refreshed in the background, invalidated by what changes the answer, never waits on a slow probe once cached.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { engineChanged } from './clistate.js'
import { registerEngine, type EngineStatus } from './engines.js'
import { FakeQuery, Gate, init } from './fakesdk.js'
import { ownerEnv, probeLimit, setClaudeCliState } from './ownerstart.js'
import { modelsOf } from './caps.js'
import { defaultModel, withDefault } from './defaultmodel.js'
import { writeLaunch } from './enginelaunch.js'
import { createProfile, profileDir } from './profiles.js'
import { config, saveConfig } from './store.js'
import { checkStartEngines, startEngines, startEnginesRoutes, watchStartEngines } from './startengines.js'

type Cx = ReturnType<typeof makeCtx>['ctx']
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
const gate = <T>() => { let ok!: (v: T) => void; const p = new Promise<T>((a) => { ok = a }); return { p, ok } }
const S = { calls: 0, status: async (): Promise<EngineStatus> => ({ ready: true, models: [{ id: 'm1', label: 'M1' }] }), fp: 'v1' }
registerEngine({ id: 'codex', enforcesAsk: true, hint: 'h', admit: () => {}, isProcess: () => false, fingerprint: () => S.fp, status: () => { S.calls++; return S.status() }, query: (_c, _r, o) => new FakeQuery(o.prompt, o.options, [init('x'), { wait: new Gate().promise }]).asQuery() as never })

async function world(fn: (ctx: Cx) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  setClaudeCliState(async () => true)
  Object.assign(S, { calls: 0, fp: 'v1', status: async (): Promise<EngineStatus> => ({ ready: true, models: [{ id: 'm1', label: 'M1' }] }) })
  const stop = watchStartEngines(ctx)
  try { await fn(ctx) } finally { stop(); cleanup() }
}
const codex = async (ctx: Cx) => (await startEngines(ctx)).engines.find((e) => e.id === 'codex')!

test('the first ask loads; every later ask is served from memory without probing again', () => world(async (ctx) => {
  assert.equal((await codex(ctx)).ready, true)
  const n = S.calls
  for (let i = 0; i < 5; i++) await codex(ctx)
  assert.equal(S.calls, n)
}))

test('a slow probe never blocks once a value is cached: the old list comes back at once, the new one lands later', () => world(async (ctx) => {
  await codex(ctx)
  const g = gate<EngineStatus>()
  S.status = () => g.p
  engineChanged() // a login ended: refresh now
  const t0 = Date.now()
  const r = await startEngines(ctx)
  assert.ok(Date.now() - t0 < 100, 'answered from the cache')
  assert.equal(r.stale, true)
  assert.equal(r.engines.find((e) => e.id === 'codex')!.ready, true)
  g.ok({ ready: false, hint: 'signed out', models: [] })
  await tick(20)
  const c = await codex(ctx)
  assert.deepEqual([c.ready, c.hint], [false, 'signed out'])
}))

test('an engine binary change (path or mtime) refreshes the list', () => world(async (ctx) => {
  await codex(ctx)
  S.status = async () => ({ ready: true, models: [{ id: 'm2', label: 'M2' }] })
  S.fp = 'v2'
  checkStartEngines(ctx, true)
  await tick(20)
  assert.deepEqual((await codex(ctx)).models.map((m) => m.id), ['m2'])
}))

test('a settings event re-checks the fingerprint, and an unrelated one probes nothing', () => world(async (ctx) => {
  await codex(ctx)
  const n = S.calls
  ctx.hub.publish('settings', {} as never)
  await tick(20)
  assert.equal(S.calls, n, 'nothing the list depends on changed')
  S.status = async () => ({ ready: false, hint: 'off', models: [] })
  S.fp = 'v3' // stands for a plugin switch or the CLI path setting
  ctx.hub.publish('settings', {} as never)
  await tick(20)
  assert.equal((await codex(ctx)).ready, false)
}))

test('a computer going online or offline refreshes the list; its first sighting does not', () => world(async (ctx) => {
  await codex(ctx)
  const n = S.calls
  ctx.hub.publish('machine', { machineId: 'm', online: true } as never)
  await tick(20)
  assert.equal(S.calls, n)
  ctx.hub.publish('machine', { machineId: 'm', online: true } as never)
  await tick(20)
  assert.equal(S.calls, n, 'same state again: nothing changed')
  ctx.hub.publish('machine', { machineId: 'm', online: false } as never)
  await tick(20)
  assert.equal(S.calls, n + 1)
}))

test('a sign-in or account change (engineChanged) refreshes the list', () => world(async (ctx) => {
  await codex(ctx)
  S.status = async () => ({ ready: false, hint: 'signed out', models: [] })
  engineChanged()
  await tick(20)
  assert.equal((await codex(ctx)).ready, false)
}))

test('simultaneous asks and invalidations share one probe', () => world(async (ctx) => {
  const g = gate<EngineStatus>()
  S.status = () => g.p
  const asks = Promise.all([startEngines(ctx), startEngines(ctx), startEngines(ctx)])
  engineChanged(); engineChanged()
  await tick(10)
  assert.equal(S.calls, 1)
  g.ok({ ready: true, models: [] })
  await asks
}))

test('a probe that hangs is cut off: the engine reads as not ready with a short retry, the rest of the list is unaffected', () => world(async (ctx) => {
  const keep = setTimeout(() => {}, 2000)
  const was = probeLimit.ms
  probeLimit.ms = 30
  try {
    S.status = () => new Promise(() => {})
    const t0 = Date.now()
    const r = await startEngines(ctx)
    assert.ok(Date.now() - t0 < 1000)
    assert.equal(r.engines.find((e) => e.id === 'codex')!.ready, false)
    assert.match(r.engines.find((e) => e.id === 'codex')!.hint ?? '', /too long/)
    assert.equal(r.engines.find((e) => e.id === 'claude-code')!.ready, true)
  } finally { probeLimit.ms = was; clearTimeout(keep) }
}))

test('the route is owner only and returns the list with when it was measured', () => world(async (ctx) => {
  const as = (kind: string): Hono => { const a = new Hono(); a.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() }); startEnginesRoutes(a, ctx); return a }
  assert.equal((await as('device').request('/api/claude-code/start-engines')).status, 403)
  const j = (await (await as('owner').request('/api/claude-code/start-engines')).json()) as { engines: unknown[]; at: number; stale: boolean }
  assert.ok(j.engines.length >= 2 && j.at > 0 && typeof j.stale === 'boolean')
}))

test('Default names the model a start on it runs, in the runner\'s order, and a change shows at the next ask', () => world(async (ctx) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-default-')), was = process.env.CLAUDE_CONFIG_DIR, model = process.env.ANTHROPIC_MODEL, fake = ownerEnv.fake, app = path.join(dir, 'app')
  const put = (at: string, j: unknown) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, JSON.stringify(j)) }
  process.env.CLAUDE_CONFIG_DIR = dir; delete process.env.ANTHROPIC_MODEL; ownerEnv.fake = false
  try {
    const claude = async () => (await startEngines(ctx)).engines.find((e) => e.id === 'claude-code')!
    const def = async () => (await claude()).models.find((m) => m.id === 'default')?.resolved
    const own = await def(), n = S.calls
    assert.equal((await claude()).defaultIn, undefined)
    put(path.join(dir, 'settings.json'), { model: 'haiku' }) // the owner's own Claude Code settings: its list still says the built-in default
    assert.equal(await def(), 'haiku')
    saveConfig(ctx, { ...config(ctx), model: 'sonnet', repos: [{ id: 'app', label: 'app', path: app, base: 'main' }, { id: 'far', label: 'far', path: '/far', base: 'main', machineId: 'm2' }] })
    assert.equal(await def(), 'sonnet')
    const host = ctx.agents.ensureMain().id // the Bot that hosts the owner's sessions
    ctx.agents.update(host, { codingModel: 'fable' })
    assert.equal(await def(), 'fable') // a scratch folder: the Bot's before the Coding settings'
    assert.deepEqual((await claude()).defaultIn, { [app]: 'sonnet' }) // a project: all projects' default first
    saveConfig(ctx, { ...config(ctx), repos: config(ctx).repos.map((r) => (r.id === 'app' ? { ...r, defaults: { model: 'claude-opus-5-5' } } : r)) })
    assert.deepEqual((await claude()).defaultIn, { [app]: 'claude-opus-5-5' })
    ctx.agents.update(host, { codingModel: '' })
    saveConfig(ctx, { ...config(ctx), model: undefined, repos: config(ctx).repos.map(({ defaults: _d, ...r }) => r) })
    put(path.join(app, '.claude', 'settings.json'), { model: 'opus' })
    assert.deepEqual([await def(), (await claude()).defaultIn], ['haiku', { [app]: 'opus' }]) // the project's own Claude Code settings
    fs.rmSync(path.join(dir, 'settings.json')); fs.rmSync(app, { recursive: true })
    assert.deepEqual([await def(), (await claude()).defaultIn], [own, undefined])
    assert.equal(S.calls, n, 'nothing was probed again')
  } finally { ownerEnv.fake = fake; if (model !== undefined) process.env.ANTHROPIC_MODEL = model; if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true, force: true }) }
}))

test('Default follows Claude Code\'s own settings the way the CLI reads them: ANTHROPIC_MODEL before a model, the main checkout for a worktree, the session\'s account', () => world(async (ctx) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-setup-')), was = process.env.CLAUDE_CONFIG_DIR, model = process.env.ANTHROPIC_MODEL, fake = ownerEnv.fake
  const main = path.join(dir, 'app'), wt = path.join(dir, 'wt'), user = path.join(dir, 'user', 'settings.json')
  const put = (at: string, j: unknown) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof j === 'string' ? j : JSON.stringify(j)) }
  process.env.CLAUDE_CONFIG_DIR = path.dirname(user); delete process.env.ANTHROPIC_MODEL; ownerEnv.fake = false
  try {
    fs.mkdirSync(path.join(main, '.git', 'worktrees', 'wt'), { recursive: true })
    put(path.join(wt, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'wt')}\n`)
    const at = (cwd: string, o: object = {}) => defaultModel(ctx, { cwd, ...o })
    assert.equal(at(wt), undefined)
    put(user, { model: 'opus' }); assert.equal(at(wt), 'opus')
    assert.equal(at(wt, { sources: ['project', 'local'] }), undefined)
    assert.equal(at(wt, { away: {} }), undefined)
    put(path.join(main, '.claude', 'settings.json'), { model: 'haiku' }); assert.equal(at(wt), 'opus') // the main checkout's project settings are not the worktree's
    put(path.join(wt, '.claude', 'settings.local.json'), { model: 'sonnet' }); assert.equal(at(wt), 'sonnet')
    put(path.join(main, '.claude', 'settings.local.json'), { model: 'fable' }); assert.equal(at(wt), 'fable')
    assert.equal(at(path.join(main, 'sub')), 'fable')
    process.env.ANTHROPIC_MODEL = 'claude-opus-5-5'; assert.equal(at(wt), 'claude-opus-5-5')
    writeLaunch(ctx, 'claude-code', 'default', { env: [{ key: 'ANTHROPIC_MODEL', value: 'claude-opus-4-8' }] }); assert.equal(at(wt), 'claude-opus-4-8')
    writeLaunch(ctx, 'claude-code', 'default', { env: [{ key: 'ANTHROPIC_MODEL', value: '' }] }); assert.equal(at(wt), 'fable') // blank: the environment's is hidden, a settings file's model counts
    writeLaunch(ctx, 'claude-code', 'default', { env: [{ key: 'ANTHROPIC_MODEL', value: 'sonnet', sensitive: true }] }); assert.equal(at(wt), null)
    writeLaunch(ctx, 'claude-code', 'default', { env: [{ key: 'ANTHROPIC_MODEL', value: 'claude-opus-4-8' }] })
    put(user, { model: 'opus', env: { ANTHROPIC_MODEL: 'haiku' } }); assert.equal(at(wt), 'haiku')
    fs.writeFileSync(user, '{ not json'); assert.equal(at(wt), 'claude-opus-4-8')
    const p = createProfile(ctx, 'claude-code', 'Work') // another account has its own settings
    put(path.join(profileDir(ctx, { id: p.id, engine: 'claude-code' }), 'settings.json'), { env: { ANTHROPIC_MODEL: 'sonnet' } })
    assert.equal(at(wt, { profile: { id: p.id, name: 'Work' } }), 'sonnet')
  } finally { ownerEnv.fake = fake; if (model !== undefined) process.env.ANTHROPIC_MODEL = model; else delete process.env.ANTHROPIC_MODEL; if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; fs.rmSync(dir, { recursive: true, force: true }) }
}))

test('Default names the exact model behind a short name, the 1M one too', () => {
  const l = [{ id: 'default', resolved: 'claude-opus-5-6' }, { id: 'sonnet', resolved: 'claude-sonnet-5-6' }]
  assert.deepEqual(['sonnet', 'sonnet[1m]', 'claude-haiku-5-5', undefined, null].map((r) => withDefault(l, r)[0]!.resolved), ['claude-sonnet-5-6', 'claude-sonnet-5-6[1m]', 'claude-haiku-5-5', 'claude-opus-5-6', undefined])
})

test('a row keeps the exact model its short name stands for', () => {
  const m = modelsOf([{ value: 'default', displayName: 'Default (recommended)', resolvedModel: 'claude-opus-5-6' }, { value: 'claude-opus-5-5', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5-5' }] as never)
  assert.deepEqual(m?.map((x) => x.resolved), ['claude-opus-5-6', undefined])
})
