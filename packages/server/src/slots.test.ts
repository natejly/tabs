import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SLOT_IDS } from '@boathouse/protocol'
import type { CapabilitySlot } from '@boathouse/protocol'
import { createApp } from './http.js'
import type { PluginManifest, PluginStatus } from './plugins/types.js'
import { SlotError, type Provision } from './slots.js'
import { buildSnapshot } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { SlotId } from '@boathouse/protocol'

const tool = (name: string) => ({ name, description: 'd', properties: {}, required: [], summary: () => 's', run: async () => 'ok' })
const plug = (id: string, o: Partial<PluginManifest> = {}): PluginManifest => ({ id, name: id, icon: 'x', version: '1', description: id, hot: [], outbound: [], defaultEnabled: false, tools: [tool(`${id}_tool`)], ...o })
const prov = (slot: SlotId, id: string, o: Partial<Provision> = {}): Provision => ({ slot, id, label: `L-${id}`, impl: {} as never, ...o })
const notReady = (hint: string): (() => PluginStatus) => () => ({ state: 'needs_connection', hint })
const mk = (plugins: PluginManifest[], defaults?: Partial<Record<SlotId, string>>) => makeCtx(new FakeClaude([]), undefined, plugins, defaults)
const ids = (ctx: ReturnType<typeof mk>['ctx'], enabled: string[]) => ctx.plugins.activeFor(ctx.agents.update(ctx.agents.ensureMain().id, { plugins: ['core', ...enabled] })).map((m) => m.id).filter((i) => i === 'core' || !ctx.plugins.get(i)?.alwaysOn /* every always-on plugin (bookmarks, workflows, ...) is in the baseline of any Bot: not listed here, so the next one does not break these tests */).filter((i) => !ctx.plugins.get(i)?.partOfCore &&i !== 'optmem' /* memory is always on, so its slot provider is too */ && i !== 'ctxtree' && i !== 'ambition' && i !== 'recovery' && i !== 'handoff' /* #658: alwaysOn */ && i !== 'insight' && i !== 'crew' && i !== 'botthreads' && i !== 'chatprefs' && i !== 'missions' && i !== 'steerplan' && i !== 'proactive')

test('a duplicate (slot, id) across plugins throws naming both; a server slot with platforms throws', () => {
  assert.throws(() => mk([plug('p1', { provides: [prov('search', 'x')] }), plug('p2', { provides: [prov('search', 'x')] })]), /search.*"x".*p1.*p2/)
  assert.throws(() => mk([plug('p1', { provides: [prov('search', 'x', { platforms: ['darwin'] })] })]), /server slot/)
})

test('chosen: Bot override, then Settings, then the slot default', () => {
  const { ctx, cleanup } = mk([], { search: 'dflt' })
  const a = ctx.agents.ensureMain()
  assert.equal(ctx.slots.chosen('search', a), 'dflt')
  ctx.settings.put({ capabilities: { search: 'glob' } }, 'owner')
  assert.equal(ctx.slots.chosen('search', a), 'glob')
  assert.equal(ctx.slots.chosen('search', ctx.agents.update(a.id, { capabilities: { search: 'mine' } })), 'mine')
  assert.equal(ctx.slots.chosen('memory'), 'optmem')
  cleanup()
})

test('status: an unknown id is "not installed"; get throws SlotError and never returns another provider', () => {
  const { ctx, cleanup } = mk([plug('pa', { provides: [prov('search', 'a', { status: notReady('no key') })] }), plug('pb', { provides: [prov('search', 'b', { impl: { search: async () => 'B' } as never })] })], { search: 'a' })
  assert.deepEqual(ctx.slots.status('search'), { state: 'needs_connection', hint: 'no key', provider: 'a' })
  assert.throws(() => ctx.slots.get('search'), (e: unknown) => e instanceof SlotError && /Web search provider "a" is not available: no key\. Choose another in Settings > Engines & plugins \(Dev mode\)\./.test(e.message))
  ctx.settings.put({ capabilities: { search: 'nope' } }, 'owner')
  assert.deepEqual(ctx.slots.status('search'), { state: 'error', error: 'not installed', provider: 'nope' })
  assert.throws(() => ctx.slots.get('search'), /"nope" is not available: not installed/)
  ctx.settings.put({ capabilities: { search: 'b' } }, 'owner')
  assert.ok(ctx.slots.get('search').search)
  cleanup()
})

test('status: a provider on a plugin the owner turned off says so, not "not installed"', () => {
  const { ctx, cleanup } = mk([plug('pa', { provides: [prov('search', 'a', { impl: { search: async () => 'A' } as never })] }), plug('pb', { provides: [prov('search', 'b', { impl: { search: async () => 'B' } as never })] })], { search: 'a' })
  ctx.settings.put({ disabledPlugins: ['pa'] }, 'owner')
  const st = ctx.slots.status('search')
  assert.equal(st.state, 'error')
  assert.match(st.state === 'error' ? st.error : '', /turned off/)
  assert.doesNotMatch(st.state === 'error' ? st.error : '', /not installed/)
  assert.throws(() => ctx.slots.get('search'), /"a" is not available: its plugin .* is turned off in Settings/)
  ctx.settings.put({ capabilities: { search: 'nope' } }, 'owner')
  assert.deepEqual(ctx.slots.status('search'), { state: 'error', error: 'not installed', provider: 'nope' }) // a truly unknown id still reads so
  cleanup()
})

test('a consumer with a not-ready default provider is needs_connection with the slot hint and offers no tools', () => {
  const { ctx, cleanup } = mk([plug('cons', { consumes: ['search'] }), plug('pa', { provides: [prov('search', 'a', { status: notReady('no key') })] })], { search: 'a' })
  assert.deepEqual(ctx.plugins.status(ctx.plugins.get('cons')!), { state: 'needs_connection', hint: 'Web search (L-a) is not ready: no key. Choose or fix a provider in Settings > Engines & plugins (Dev mode).' })
  const main = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: ['core', 'cons'] })
  assert.ok(!buildSnapshot(ctx, main).defs.some((d) => d.name === 'cons_tool'))
  cleanup()
})

// a slot no Core plugin consumes: web (part of Core) consumes `search`, so its providers always join
test('a provider plugin joins only while a consumer of its slot is enabled, and leaves when the slot is switched', () => {
  const extra = plug('pa', { provides: [prov('transcriber', 'a')] })
  const other = plug('pb', { provides: [prov('transcriber', 'b')] })
  const { ctx, cleanup } = mk([plug('cons', { consumes: ['transcriber'] }), extra, other], { transcriber: 'a' })
  assert.deepEqual(ids(ctx, []), ['core']) // always-on plugins (bookmarks, workflows) are filtered out by ids()
  assert.deepEqual(ids(ctx, ['cons']), ['core', 'cons', 'pa'])
  ctx.settings.put({ capabilities: { transcriber: 'b' } }, 'owner')
  assert.deepEqual(ids(ctx, ['cons']), ['core', 'cons', 'pb'])
  cleanup()
})

test('two consumers of one slot bring the provider in once', () => {
  const { ctx, cleanup } = mk([plug('c1', { consumes: ['transcriber'] }), plug('c2', { consumes: ['transcriber'] }), plug('pa', { provides: [prov('transcriber', 'a')] })], { transcriber: 'a' })
  assert.deepEqual(ids(ctx, ['c1', 'c2']), ['core', 'c1', 'c2', 'pa'])
  cleanup()
})

test('async context, purgeSource and onAgentDelete are awaited in order; a rejection is logged and skipped', async () => {
  const order: string[] = []
  const slow = (id: string, ms: number, fail = false) => plug(id, {
    context: async () => { await new Promise((r) => setTimeout(r, ms)); order.push(`ctx ${id}`); if (fail) throw new Error('boom'); return `CTX-${id}` },
    purgeSource: async () => { await new Promise((r) => setTimeout(r, ms)); order.push(`purge ${id}`); return 1 },
    onAgentDelete: async () => { await new Promise((r) => setTimeout(r, ms)); order.push(`del ${id}`) },
  })
  const { ctx, cleanup } = mk([slow('s1', 20), slow('s2', 1, true), slow('s3', 1)])
  const orig = console.error
  const logged: string[] = []
  console.error = (...a: unknown[]) => void logged.push(a.join(' '))
  try {
    const main = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: ['core', 's1', 's2', 's3'] })
    const { buildSystem } = await import('./snapshot.js')
    const text = (await buildSystem(ctx, main, buildSnapshot(ctx, main))).map((b) => b.text).join('\n')
    assert.match(text, /CTX-s1/); assert.match(text, /CTX-s3/); assert.doesNotMatch(text, /CTX-s2/)
    assert.deepEqual(order, ['ctx s1', 'ctx s2', 'ctx s3'])
    assert.ok(logged.some((l) => l.includes('[plugin s2] context failed: boom')))
    order.length = 0
    const r = await ctx.plugins.purgeSource('web')
    assert.deepEqual([r.plugins.s1, r.plugins.s2, r.plugins.s3], [1, 1, 1])
    const bot = ctx.agents.create({ name: 'B', plugins: ['core'] })
    await createApp(ctx, 'tok').request(`/api/agents/${bot.id}`, { method: 'DELETE', headers: { authorization: 'Bearer tok' } })
    assert.deepEqual(order, ['purge s1', 'purge s2', 'purge s3', 'del s1', 'del s2', 'del s3'])
  } finally { console.error = orig; cleanup() }
})

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const routes = (plugins: PluginManifest[] = [], defaults?: Partial<Record<SlotId, string>>) => {
  const m = mk(plugins, defaults)
  const app = createApp(m.ctx, 'tok')
  const put = (slot: string, body: unknown) => app.request(`/api/capabilities/${slot}`, { method: 'PUT', headers: H, body: JSON.stringify(body) })
  return { ...m, app, put }
}
const searchPlugins = () => [plug('pa', { provides: [prov('search', 'a')] }), plug('pb', { provides: [prov('search', 'b', { status: notReady('Brave needs BRAVE_API_KEY') })] })]

test('GET /api/capabilities lists every slot, including ones with no provider', async () => {
  const { app, cleanup } = routes(searchPlugins(), { search: 'a' })
  const rows = (await (await app.request('/api/capabilities', { headers: H })).json()) as CapabilitySlot[]
  assert.deepEqual(rows.map((r) => r.id), [...SLOT_IDS])
  const s = rows.find((r) => r.id === 'search')!
  assert.deepEqual({ side: s.side, default: s.default, global: s.global, resolved: s.resolved, overrides: s.overrides }, { side: 'server', default: 'a', global: 'a', resolved: 'a', overrides: {} })
  assert.deepEqual(s.providers.filter((p) => p.pluginId !== 'web').map((p) => [p.id, p.state, p.available, p.hint]), [['a', 'enabled', true, undefined], ['b', 'needs_connection', true, 'Brave needs BRAVE_API_KEY']])
  assert.deepEqual(rows.find((r) => r.id === 'sandbox')!.providers.map((p) => p.id), ['docker', 'apple-container', 'fake']) // computer's Docker and Apple container, plus the test harness's hidden fake
  cleanup()
})

test('PUT with an unknown or not-ready provider is 400 with the hint; global and per-Bot writes land; null clears; audited', async () => {
  const { ctx, put, cleanup } = routes(searchPlugins(), { search: 'a' })
  const bad = await put('search', { provider: 'zzz' })
  assert.equal(bad.status, 400)
  const nr = await put('search', { provider: 'b' })
  assert.equal(nr.status, 400)
  assert.match(((await nr.json()) as { error: string }).error, /Brave needs BRAVE_API_KEY/)
  assert.equal((await put('nope', { provider: 'a' })).status, 404)
  assert.equal((await put('search', { provider: 'a' })).status, 200)
  assert.deepEqual(ctx.settings.get().capabilities, { search: 'a' })
  const main = ctx.agents.ensureMain().id
  const row = (await (await put('search', { provider: 'a', agentId: main })).json()) as CapabilitySlot
  assert.deepEqual(ctx.agents.get(main)!.capabilities, { search: 'a' })
  assert.deepEqual(row.overrides, { [main]: 'a' })
  await put('search', { provider: null, agentId: main })
  assert.deepEqual(ctx.agents.get(main)!.capabilities, {})
  await put('search', { provider: null })
  assert.deepEqual(ctx.settings.get().capabilities, {})
  assert.ok(ctx.audit.list().some((e) => e.kind === 'capability_set' && e.data.slot === 'search' && e.data.provider === 'a'))
  cleanup()
})

test('both capability routes are 401 without the owner token', async () => {
  const { app, cleanup } = routes()
  assert.equal((await app.request('/api/capabilities')).status, 401)
  assert.equal((await app.request('/api/capabilities/search', { method: 'PUT', body: '{}' })).status, 401)
  cleanup()
})

test('a SlotError from a route is 503 provider_unavailable', async () => {
  const p = plug('cons', { consumes: ['search'], routes: (app, ctx) => void app.get('/api/cons', (c) => (ctx.slots.get('search'), c.text('ok'))) })
  const { app, cleanup } = routes([p, plug('pa', { provides: [prov('search', 'a', { status: notReady('no key') })] })], { search: 'a' })
  const r = await app.request('/api/cons', { headers: H })
  assert.equal(r.status, 503)
  const b = (await r.json()) as { error: string; message: string }
  assert.equal(b.error, 'provider_unavailable')
  assert.match(b.message, /Settings > Engines & plugins/)
  cleanup()
})

// ---- platforms ----
const hello = (ctx: ReturnType<typeof mk>['ctx'], id: string, platform?: 'darwin' | 'win32' | 'linux') =>
  ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, ...(platform ? { platform } : {}) })
const approvalPlugins = () => [plug('touch', { provides: [prov('secure-approval', 'touchid', { platforms: ['darwin'] })] }), plug('pw', { provides: [prov('secure-approval', 'password')] })]
const client = (c?: string) => ({ ...H, ...(c ? { 'x-boathouse-client': c } : {}) })
const slotRow = async (app: ReturnType<typeof createApp>, slot: SlotId, c?: string) =>
  ((await (await app.request('/api/capabilities', { headers: client(c) })).json()) as CapabilitySlot[]).find((r) => r.id === slot)!

test('no computer paired: the consumer hint has no provider advice and no platform wording; a broken chosen provider keeps it', () => {
  const { ctx, cleanup } = mk([])
  const h = (ctx.plugins.status(ctx.plugins.get('mac')!) as { hint: string }).hint
  assert.doesNotMatch(h, /Choose or fix a provider|Not available on this platform/)
  cleanup()
  const b = mk([plug('pa', { provides: [prov('search', 'a', { status: notReady('no key') })] }), plug('cons', { consumes: ['search'] })], { search: 'a' })
  assert.match((b.ctx.plugins.status(b.ctx.plugins.get('cons')!) as { hint: string }).hint, /Choose or fix a provider in Settings > Engines & plugins \(Dev mode\)\./)
  b.cleanup()
})

test('an agent-slot provider is available while a daemon of its platform is paired (online or not); its consumer goes needs_connection, never throws', () => {
  const { ctx, cleanup } = mk([]) // the real `mac` plugin consumes local-exec and provides zsh (darwin)
  const cons = ctx.plugins.get('mac')!
  assert.deepEqual(ctx.plugins.status(cons), { state: 'needs_connection', hint: "no computer of that kind is paired. Open the Tabs desktop app on it" })
  assert.deepEqual(ids(ctx, ['mac']), ['core'])
  hello(ctx, 'm1', 'linux') // the sh provision runs on Linux
  assert.equal(ctx.plugins.status(cons).state, 'ready')
  hello(ctx, 'm2', 'darwin')
  assert.equal(ctx.plugins.status(cons).state, 'ready')
  assert.deepEqual(ids(ctx, ['mac']), ['core', 'mac'])
  ctx.bridge.machines.put({ ...ctx.bridge.machines.get('m2')!, lastSeen: 0 }) // offline: still paired, so the Bot's tools (and its cached prefix) do not flap
  assert.equal(ctx.plugins.status(cons).state, 'ready')
  assert.deepEqual(ids(ctx, ['mac']), ['core', 'mac'])
  cleanup()
})

test('local-exec resolves by the machine the Bot runs on: Linux only is sh; Mac and Linux follow the Bot\'s box', () => {
  const { ctx, cleanup } = mk([])
  const agent = ctx.agents.ensureMain()
  const shell = (a = ctx.agents.get(agent.id)!) => ctx.slots.get('local-exec', { agent: a }).shell.id
  hello(ctx, 'srv', 'linux')
  ctx.bridge.machines.put({ ...ctx.bridge.machines.get('srv')!, home: true })
  assert.equal(shell(), 'sh') // only a Linux machine is paired
  hello(ctx, 'mac', 'darwin')
  ctx.bridge.machines.put({ ...ctx.bridge.machines.get('srv')!, home: true }) // hello() above keeps srv as stored
  assert.equal(shell(), 'sh') // home (Linux) is the default box
  ctx.settings.put({ agentBox: 'mac' }, 'owner')
  assert.equal(shell(), 'zsh')
  ctx.settings.put({ agentBox: 'srv' }, 'owner')
  assert.equal(shell(), 'sh')
  assert.equal(shell({ ...ctx.agents.get(agent.id)!, agentBox: 'mac' }), 'zsh') // per-Bot beats global
  cleanup()
})

test('a daemon hello without platform reads as darwin', () => {
  const { ctx, cleanup } = mk([])
  assert.equal(hello(ctx, 'old').platform, 'darwin')
  assert.equal(hello(ctx, 'win', 'win32').platform, 'win32')
  assert.deepEqual(ctx.bridge.listMachines().map((m) => m.platform).sort(), ['darwin', 'win32'])
  cleanup()
})

test('a client-slot provider resolves per request: darwin -> touchid, web -> password, no header -> nothing', async () => {
  const { app, cleanup } = routes(approvalPlugins())
  const mac = await slotRow(app, 'secure-approval', 'darwin')
  assert.equal(mac.resolved, 'touchid')
  assert.deepEqual(mac.providers.map((p) => [p.id, p.available]), [['touchid', true], ['password', true]])
  const web = await slotRow(app, 'secure-approval', 'web')
  assert.equal(web.resolved, 'password')
  assert.deepEqual(web.providers.map((p) => [p.id, p.available]), [['touchid', false], ['password', true]])
  const none = await slotRow(app, 'secure-approval')
  assert.equal(none.resolved, undefined)
  assert.equal(none.reason, 'Not available on this platform')
  assert.equal((await slotRow(app, 'secure-approval', 'bogus')).resolved, undefined) // unknown header values are ignored
  cleanup()
})

test('auto reports "Choose one" on a tie between providers naming the same platform', async () => {
  const { app, ctx, cleanup } = routes([plug('t1', { provides: [prov('secure-approval', 'one', { platforms: ['darwin'] })] }), plug('t2', { provides: [prov('secure-approval', 'two', { platforms: ['darwin'] })] })])
  assert.deepEqual(await slotRow(app, 'secure-approval', 'darwin').then((r) => [r.resolved, r.reason]), [undefined, 'Choose one in Settings > Engines & plugins (Dev mode)'])
  assert.deepEqual(ctx.slots.resolve('secure-approval', { client: 'darwin' }), { reason: 'Choose one in Settings > Engines & plugins (Dev mode)' })
  cleanup()
})

test('PUT refuses a provider that is ready but unavailable for the requesting client', async () => {
  const { app, ctx, cleanup } = routes(approvalPlugins())
  const put = (c: string) => app.request('/api/capabilities/secure-approval', { method: 'PUT', headers: client(c), body: JSON.stringify({ provider: 'touchid' }) })
  const web = await put('web')
  assert.equal(web.status, 400)
  assert.match(((await web.json()) as { error: string }).error, /Not available on this platform/)
  assert.equal((await put('darwin')).status, 200)
  assert.equal(ctx.settings.get().capabilities['secure-approval'], 'touchid')
  cleanup()
})

test('engines change only through PUT /api/capabilities: the generic Bot PATCH and Settings PUT drop them; app-wide slots refuse a per-Bot override', async () => {
  const { app, ctx, cleanup } = routes([plug('pa', { provides: [prov('search', 'a')] })])
  const bot = ctx.agents.ensureMain()
  const patch = await app.request(`/api/agents/${bot.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ capabilities: { search: 'nope' } }) })
  assert.equal(patch.status, 200)
  assert.equal(ctx.agents.get(bot.id)!.capabilities, undefined)
  const put = await app.request('/api/settings', { method: 'PUT', headers: H, body: JSON.stringify({ capabilities: { search: 'nope' } }) })
  assert.equal(put.status, 200)
  assert.deepEqual(ctx.settings.get().capabilities, {})
  const cs = await app.request('/api/capabilities/credential-store', { method: 'PUT', headers: H, body: JSON.stringify({ provider: 'file', agentId: bot.id }) })
  assert.equal(cs.status, 400)
  assert.match(((await cs.json()) as { error: string }).error, /whole app/)
  const via = await app.request('/api/capabilities/search', { method: 'PUT', headers: H, body: JSON.stringify({ provider: 'a', agentId: bot.id }) })
  assert.equal(via.status, 200)
  assert.deepEqual(ctx.agents.get(bot.id)!.capabilities, { search: 'a' })
  cleanup()
})
