import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppRow, Entry } from '@boathouse/protocol'
import type { Block } from './claude.js'
import { recover } from './ctx.js'
import { createApp } from './http.js'
import type { PluginManifest } from './plugins/types.js'
import { buildSnapshot } from './snapshot.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

const tool = (name: string, ran: string[], extra: object = {}) =>
  ({ name, description: `does ${name}`, properties: {}, required: [], summary: () => name, run: async () => (ran.push(name), 'ok'), ...extra }) as PluginManifest['tools'][number]
const acct = (ran: string[] = [], o: Partial<PluginManifest> = {}): PluginManifest => ({
  id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: [], outbound: ['acme_send'], defaultEnabled: false, connection: { provider: 'google' },
  tools: [tool('acme_read', ran), tool('acme_send', ran), tool('acme_edit', ran, { write: true })], ...o,
})
const H = { authorization: 'Bearer tok' }
const call = (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...H, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
const mk = (script: Array<Block[]> = [], ...plugins: PluginManifest[]) => {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude, undefined, plugins)
  return { ...m, claude, app: createApp(m.ctx, 'tok'), main: m.ctx.agents.ensureMain() }
}

test('GET /api/apps: one row per plugin with kind, usedBy, tools and default policy', async () => {
  const { ctx, app, main, cleanup } = mk([], acct())
  const rows = (await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]
  const by = (id: string) => rows.find((r) => r.id === id)!
  assert.equal(by('core').kind, 'builtin')
  assert.equal(by('core').alwaysOn, true)
  assert.deepEqual(by('core').usedBy, [main.id])
  assert.equal(by('acme').kind, 'account')
  assert.equal(by('acme').state, 'ready')
  assert.deepEqual(by('acme').usedBy, [main.id]) // installed apps default on (PR #141)
  const t = (n: string) => by('acme').tools.find((x) => x.name === n)!
  assert.deepEqual([t('acme_read').policy, t('acme_send').policy, t('acme_send').outbound], ['allow', 'ask', true])
  assert.equal(by('web').tools.find((x) => x.name === 'web_search')!.policy, 'allow')
  assert.ok(!rows.some((r) => r.id === 'mcp')) // not an app card
  void ctx
  cleanup()
})

test('a built-in plugin that is off by default stays listed and can be turned on (no Dev mode needed)', async () => {
  const { ctx, app, cleanup } = mk([], acct([], { id: 'cm', name: 'Cm', connection: undefined }))
  try {
    const by = async () => ((await (await call(app, 'GET', '/api/plugins/manage')).json()) as AppRow[]).find((r) => r.id === 'cm')
    assert.equal((await by())?.enabledGlobally, true)
    assert.equal((await call(app, 'PUT', '/api/plugins/cm/enabled', { enabled: false })).status, 200)
    assert.equal((await by())?.enabledGlobally, false) // still listed
    assert.equal((await call(app, 'PUT', '/api/plugins/cm/enabled', { enabled: true })).status, 200)
    assert.equal((await by())?.enabledGlobally, true)
  } finally { cleanup() }
})

test('state, error and account come from the manifest hooks', async () => {
  const { app, cleanup } = mk([], acct([], { status: () => ({ state: 'needs_review' }), account: () => ({ label: 'me@x.com' }) }))
  const r = ((await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]).find((x) => x.id === 'acme')!
  assert.equal(r.state, 'needs_review')
  assert.deepEqual(r.account, { label: 'me@x.com' })
  cleanup()
})

test('PUT /api/apps/:id/agents/:agentId edits agent.plugins; core cannot be disabled', async () => {
  const { ctx, app, main, cleanup } = mk([], acct())
  assert.equal((await call(app, 'PUT', `/api/apps/acme/agents/${main.id}`, { enabled: true })).status, 200)
  assert.ok(ctx.agents.get(main.id)!.plugins!.includes('acme'))
  await call(app, 'PUT', `/api/apps/acme/agents/${main.id}`, { enabled: false })
  assert.ok(!ctx.agents.get(main.id)!.plugins!.includes('acme'))
  assert.equal((await call(app, 'PUT', `/api/apps/core/agents/${main.id}`, { enabled: false })).status, 400)
  assert.equal((await call(app, 'PUT', `/api/apps/nope/agents/${main.id}`, { enabled: true })).status, 404)
  assert.equal((await call(app, 'PUT', `/api/apps/acme/agents/zzz`, { enabled: true })).status, 404)
  cleanup()
})

test('PUT /api/apps/:id/tools/:tool stores a global policy; unknown tool 404; default clears the key', async () => {
  const { ctx, app, cleanup } = mk([], acct())
  assert.equal((await call(app, 'PUT', '/api/apps/acme/tools/acme_read', { policy: 'block' })).status, 200)
  assert.equal(ctx.settings.get().toolPolicy.acme_read, 'block')
  assert.equal((await call(app, 'PUT', '/api/apps/acme/tools/nope', { policy: 'block' })).status, 404)
  assert.equal((await call(app, 'PUT', '/api/apps/acme/tools/acme_read', { policy: 'bad' })).status, 400)
  await call(app, 'PUT', '/api/apps/acme/tools/acme_read', { policy: 'allow' }) // the default again
  assert.ok(!('acme_read' in ctx.settings.get().toolPolicy))
  cleanup()
})

test('Ask is refused for Anthropic server tools (they never pass the gate); Block still works', async () => {
  const { app, cleanup } = mk([], acct())
  assert.equal((await call(app, 'PUT', '/api/apps/web/tools/web_fetch', { policy: 'ask' })).status, 400)
  assert.equal((await call(app, 'PUT', '/api/apps/web/tools/web_fetch', { policy: 'block' })).status, 200)
  cleanup()
})

test('block filters the tool out of the snapshot', () => {
  const { ctx, main, cleanup } = mk([], acct())
  const a = ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
  assert.ok(buildSnapshot(ctx, a).defs.some((d) => d.name === 'acme_read'))
  ctx.settings.put({ toolPolicy: { acme_read: 'block' } }, 'owner')
  assert.ok(!buildSnapshot(ctx, a).defs.some((d) => d.name === 'acme_read'))
  cleanup()
})

const gated = async (policy: 'allow' | 'ask', name: string, modes: Record<string, string>) => {
  const ran: string[] = []
  const { ctx, main, claude, cleanup } = mk([[toolUse('t1', name, {})], [text('done')]], acct(ran))
  ctx.agents.update(main.id, { plugins: ['core', 'acme'], approvalModes: modes as never })
  ctx.settings.put({ toolPolicy: { [name]: policy } }, 'owner')
  await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  return { ctx, main, claude, ran, cleanup }
}
const approvals = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string) => ctx.tx.page(id, undefined, 100).filter((e): e is Entry => e.body.kind === 'approval')

test('ask overrides always-allow and auto-review; allow defers to the surface mode', async () => {
  const a = await gated('ask', 'acme_edit', { writes: 'always-allow' })
  await waitFor(() => approvals(a.ctx, a.main.id).length === 1)
  const b = approvals(a.ctx, a.main.id)[0]!.body
  assert.ok(b.kind === 'approval' && b.status === 'pending' && b.surface === 'writes')
  assert.deepEqual(a.ran, [])
  a.ctx.approvals.resolve((b as { approvalId: string }).approvalId, 'allow-once')
  await a.ctx.loop.idle(a.main.id)
  assert.deepEqual(a.ran, ['acme_edit'])
  a.cleanup()

  const r = await gated('ask', 'acme_read', { writes: 'auto-review' }) // a read tool set to Ask still asks
  await waitFor(() => approvals(r.ctx, r.main.id).length === 1)
  assert.equal(r.claude.reviews.length, 0) // the reviewer is never consulted
  r.ctx.approvals.denyAll('x')
  await r.ctx.loop.idle(r.main.id)
  r.cleanup()

  const w = await gated('allow', 'acme_edit', { writes: 'always-allow' })
  await w.ctx.loop.idle(w.main.id)
  assert.deepEqual(w.ran, ['acme_edit'])
  assert.equal(approvals(w.ctx, w.main.id).length, 0)
  w.cleanup()

  const rd = await gated('allow', 'acme_read', {}) // reads are ungated
  await rd.ctx.loop.idle(rd.main.id)
  assert.deepEqual(rd.ran, ['acme_read'])
  rd.cleanup()
})

test('a policy changed to block mid-session refuses the call', async () => {
  const ran: string[] = []
  const { ctx, main, cleanup } = mk([[toolUse('t1', 'acme_read', {})], [text('done')]], acct(ran))
  ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
  ctx.settings.put({ toolPolicy: { acme_read: 'block' } }, 'owner')
  await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  await ctx.loop.idle(main.id)
  assert.deepEqual(ran, [])
  cleanup()
})

test('connect and disconnect go through the hooks; disconnect then purges the source and audits', async () => {
  const seen: unknown[] = []
  let purged = ''
  const { ctx, app, cleanup } = mk([], acct([], {
    connect: async (_c, input) => (seen.push(input), { step: 'done', url: 'u' }),
    disconnect: async () => void seen.push('disc'),
    purgeSource: (_c, src) => ((purged = src), 0),
  }))
  const r = await (await call(app, 'POST', '/api/apps/acme/connect', { step: 'start', x: 1 })).json()
  assert.deepEqual(r, { step: 'done', url: 'u' })
  assert.deepEqual(seen, [{ step: 'start', x: 1 }])
  assert.equal((await call(app, 'POST', '/api/apps/acme/disconnect')).status, 200)
  assert.deepEqual(seen.slice(1), ['disc'])
  assert.equal(purged, 'acme')
  assert.ok(ctx.db.prepare("SELECT 1 FROM audit WHERE kind='app_disconnected'").get())
  assert.equal((await call(app, 'POST', '/api/apps/core/connect', {})).status, 400) // no connect hook
  cleanup()
})

test('start hooks run after migrate in recover and their stop functions run on shutdown', async () => {
  const log: string[] = []
  const { ctx, cleanup } = mk([], acct([], { migrate: () => void log.push('migrate'), start: () => (log.push('start'), () => void log.push('stop')), halt: () => 0 }))
  await recover(ctx)
  assert.deepEqual(log, ['migrate', 'start'])
  ctx.plugins.stop()
  assert.deepEqual(log, ['migrate', 'start', 'stop'])
  cleanup()
})

test('the outbox entry kind round-trips through the transcript', () => {
  const { ctx, main, cleanup } = mk()
  const e = ctx.tx.add(main.id, main.currentSessionId, { kind: 'outbox', id: 'o1', pluginId: 'acme', summary: 'Email to X', dueAt: 5, status: 'held' })
  ctx.tx.update(e.entryId, { status: 'cancelled' })
  const b = ctx.tx.get(e.entryId)!.body
  assert.ok(b.kind === 'outbox' && b.status === 'cancelled' && b.dueAt === 5)
  cleanup()
})

test('GET /api/skills re-checks pins: an edited skill folder shows as changed', async () => {
  const { ctx, app, root, cleanup } = mk()
  const fs = await import('node:fs'), path = await import('node:path')
  const dir = path.join(root, 'demo')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nbody')
  ctx.skills.installFromPath(dir, 'folder')
  assert.equal(((await (await call(app, 'GET', '/api/skills')).json()) as { status: string }[])[0]!.status, 'ok')
  fs.appendFileSync(path.join(ctx.skills.dir('demo'), 'SKILL.md'), '\nmore')
  assert.equal(((await (await call(app, 'GET', '/api/skills')).json()) as { status: string }[])[0]!.status, 'changed')
  assert.equal(((await (await call(app, 'GET', '/api/skills/demo')).json()) as { status: string }).status, 'changed')
  cleanup()
})

test('engines: provider-only plugins stay hidden; consumers show engines and the active provider tools', async () => {
  const { ctx, app, cleanup } = mk()
  const ids = async (p: string) => ((await (await call(app, 'GET', p)).json()) as AppRow[]).map((r) => r.id)
  for (const p of ['/api/apps', '/api/plugins/manage']) {
    const got = await ids(p)
    assert.ok(!got.includes('optmem') && !got.includes('secrets'), p)
  }
  const rows = (await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]
  const mem = rows.find((r) => r.id === 'memory')!
  assert.deepEqual(mem.engines, [{ slot: 'memory', provider: 'optmem', label: 'OptMem (local)' }])
  for (const n of ['memory_nap', 'memory_zoom', 'memory_forget']) assert.equal(mem.tools.find((t) => t.name === n)?.engine, 'OptMem (local)')
  assert.equal(mem.tools.find((t) => t.name === 'memory_note')?.engine, undefined)
  assert.equal(rows.find((r) => r.id === 'computer')!.engines![0]!.slot, 'sandbox') // the harness swaps docker for a fake

  assert.equal((await call(app, 'PUT', '/api/apps/memory/tools/memory_nap', { policy: 'block' })).status, 200)
  assert.equal(ctx.settings.get().toolPolicy.memory_nap, 'block')
  assert.ok(ctx.audit.list().some((e) => e.kind === 'tool_policy' && (e.data as { pluginId?: string }).pluginId === 'optmem'))
  assert.equal((await call(app, 'PUT', '/api/apps/web/tools/memory_nap', { policy: 'block' })).status, 404) // web does not consume memory

  const main = ctx.agents.ensureMain()
  assert.ok(!ctx.plugins.notEnabled(main).some((n) => n.includes('(optmem)') || n.includes('(secrets)')))

  ctx.settings.put({ capabilities: { memory: 'nope' } }, 'owner')
  const bad = ((await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]).find((r) => r.id === 'memory')!
  assert.deepEqual(bad.engines, [{ slot: 'memory', provider: 'nope', label: 'Not available' }])
  assert.equal(bad.state, 'needs_connection')
  assert.equal((await call(app, 'PUT', '/api/apps/memory/tools/memory_zoom', { policy: 'block' })).status, 404) // no active provider
  cleanup()
})

test('rows carry `app` and a `connect` descriptor only while needs_connection and on', async () => {
  const nc = { status: () => ({ state: 'needs_connection', hint: 'Do it.' }) } as Partial<PluginManifest>
  const mkc = (id: string, o: Partial<PluginManifest>) => acct([], { id, name: id, ...o })
  const { ctx, app, cleanup } = mk([], mkc('a1', nc), mkc('a2', { ...nc, connection: { provider: 'mcp' } }), mkc('a3', { ...nc, connection: undefined, app: true }),
    mkc('a4', { ...nc }), mkc('a5', {}), mkc('a6', { ...nc, connection: undefined, consumes: ['search'] }))
  const rows = async () => (await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]
  const by = async (id: string) => (await rows()).find((r) => r.id === id)!
  assert.deepEqual((await by('a1')).connect, { kind: 'oauth' })
  assert.deepEqual((await by('a2')).connect, { kind: 'mcp' })
  assert.deepEqual((await by('a3')).connect, { kind: 'open', target: 'app' })
  assert.equal((await by('a3')).app, true)
  assert.equal((await by('a1')).app, undefined)
  assert.equal((await by('a5')).connect, undefined)
  ctx.settings.put({ disabledPlugins: ['a1'] }, 'owner')
  assert.equal((await by('a1')).connect, undefined)
  assert.match(ctx.plugins.connectNote(ctx.plugins.get('a1')!, 'Do it.'), /^a1 needs connecting: Do it\. The owner can connect it here: boathouse:\/\/connect\/a1$/)
  cleanup()
})

test('needsConnect: enabled needs_connection plugins get a connect note; ready and off ones do not', () => {
  const nc = { status: () => ({ state: 'needs_connection', hint: 'Do it.' }) } as Partial<PluginManifest>
  const { ctx, cleanup } = mk([], acct([], { id: 'n1', name: 'n1', ...nc }), acct([], { id: 'n2', name: 'n2', ...nc }), acct([], { id: 'r1', name: 'r1' }))
  const bot = { ...ctx.agents.ensureMain(), plugins: ['n1', 'n2', 'r1'] }
  ctx.settings.put({ disabledPlugins: ['n2'] }, 'owner')
  const notes = ctx.plugins.needsConnect(bot)
  assert.equal(notes.length, 1)
  assert.match(notes[0]!, /^n1 \(n1\): Do it$/)
  cleanup()
})

test('needsConnect: a hidden plugin that has tools (voice) is still named when it needs connecting; a hidden one without tools is not', () => {
  const nc = { hidden: true, status: () => ({ state: 'needs_connection', hint: 'Do it.' }) } as Partial<PluginManifest>
  const tool = { name: 'h_tool', description: 'x', properties: {}, required: [], summary: () => 'x', async run() { return 'ok' } }
  const { ctx, cleanup } = mk([], acct([], { id: 'h1', name: 'h1', ...nc, tools: [tool] }), acct([], { id: 'h2', name: 'h2', ...nc, tools: [] }))
  const notes = ctx.plugins.needsConnect({ ...ctx.agents.ensureMain(), plugins: ['h1', 'h2'] })
  assert.equal(notes.length, 1)
  assert.match(notes[0]!, /h1 \(h1\)/)
  cleanup()
})

test('needsConnect: a feature without tools (backups) is not named as missing them; a connection that has listed none yet is', () => {
  const nc = { tools: [], outbound: [], status: () => ({ state: 'needs_connection', hint: 'Do it.' }) } as Partial<PluginManifest>
  const { ctx, cleanup } = mk([], acct([], { id: 'f1', name: 'f1', ...nc, connection: undefined }), acct([], { id: 'm1', name: 'm1', ...nc }))
  assert.deepEqual(ctx.plugins.needsConnect({ ...ctx.agents.ensureMain(), plugins: ['f1', 'm1'] }), ['m1 (m1): Do it'])
  cleanup()
})

test('needsConnect: a default-on app the owner never connected is available (name index only); once it was ready and lapses, or the owner chose it, it is enabled-not-connected', () => {
  let ready = false
  const flip = { defaultEnabled: true, status: () => (ready ? { state: 'ready' } : { state: 'needs_connection', hint: 'Sign in.' }) } as Partial<PluginManifest>
  const { ctx, cleanup } = mk([], acct([], { id: 'd1', name: 'Dee', ...flip }), acct([], { id: 'c1', name: 'Chosen', status: () => ({ state: 'needs_connection', hint: 'Sign in.' }) }))
  const bot = { ...ctx.agents.ensureMain(), plugins: ['d1', 'c1'] }
  assert.deepEqual(ctx.plugins.needsConnect(bot).map((n) => n.slice(0, 7)), ['Chosen ']) // d1 was never connected: not listed as broken
  assert.ok(ctx.plugins.notEnabled(bot).some((n) => n.startsWith('Dee (d1)'))) // listed in the name index of connectable things
  ready = true
  assert.equal(ctx.plugins.needsConnect(bot).length, 1) // stamps d1 as having been connected
  ready = false
  assert.equal(ctx.plugins.needsConnect(bot).length, 2) // now it lapsed: enabled but not connected
  assert.ok(!ctx.plugins.notEnabled(bot).some((n) => n.startsWith('Dee (d1)')))
  cleanup()
})
