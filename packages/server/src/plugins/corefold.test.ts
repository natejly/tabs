import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { createApp } from '../http.js'
import { kvSet } from '../db.js'
import type { Ctx } from '../ctx.js'
import { buildSnapshot } from '../snapshot.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { defaultOn } from './registry.js'
import { migrateFold } from './core/fold.js'

const FOLDED = ['memory', 'web', 'routines', 'agents', 'docs', 'canvas', 'files']
const H = { authorization: 'Bearer tok' }
const call = (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...H, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  return { ...m, app: createApp(m.ctx, 'tok'), main: m.ctx.agents.ensureMain() }
}
const toolsOf = (ctx: Ctx, id: string) => ctx.plugins.get(id)!.tools.map((t) => t.name)
/** Seed a stale disabledPlugins entry the way an older build left it (put() now strips locked ids). */
const seedDisabled = (ctx: Ctx, ids: string[]) => kvSet(ctx.db, 'settings', JSON.stringify({ ...ctx.settings.get(), disabledPlugins: ids }))
const fold = (ctx: Ctx) => ctx.audit.list({ kinds: ['core_fold'] })

test('a narrow stored list still gets every folded plugin and its tools; boot and migrate leave the list alone', async () => {
  const { ctx, cleanup } = mk()
  try {
    const a = ctx.agents.create({ name: 'N', instructions: 'x', plugins: ['core'] })
    migrateFold(ctx)
    ctx.plugins.syncInstalled()
    const stored = ctx.agents.get(a.id)!
    const theirs = ctx.plugins.everyBotIds()
    assert.deepEqual(stored.plugins!.filter((i) => !theirs.includes(i)), ['core']) // connections are added; Core's union is not written
    for (const id of FOLDED) assert.ok(ctx.plugins.idsFor(stored).includes(id), id)
    const names = buildSnapshot(ctx, stored, { all: true }).defs.map((d) => d.name)
    for (const id of FOLDED) for (const t of ctx.plugins.get(id)!.tools.filter((d) => !d.when)) assert.ok(names.includes(t.name), `${id}:${t.name}`) // `when` hides a tool until the owner opts in
  } finally { cleanup() }
})

test('a stale disabledPlugins entry for a folded id: on, ready, scrubbed, audited exactly once', async () => {
  const { ctx, cleanup } = mk()
  try {
    ctx.agents.create({ name: 'N', instructions: 'x', plugins: ['core'] })
    seedDisabled(ctx, ['web', 'mac', 'crew'])
    assert.equal(ctx.plugins.isOff('web'), false)
    assert.equal(ctx.plugins.status(ctx.plugins.get('web')!).state, 'ready')
    migrateFold(ctx)
    migrateFold(ctx)
    assert.deepEqual(ctx.settings.get().disabledPlugins, ['mac']) // mac stays off; crew is alwaysOn, so its stale entry is dropped like a folded one (alwaysOn plugins cannot be off)
    assert.equal(ctx.plugins.isOff('mac'), true)
    assert.equal(ctx.plugins.isOff('crew'), false)
    const ev = fold(ctx)
    assert.equal(ev.length, 1)
    assert.deepEqual(ev[0]!.data.undisabled, ['web'])
    const newly = ev[0]!.data.newlyOn as Record<string, string[]>
    assert.ok(Object.values(newly).some((l) => l.includes('files')))
  } finally { cleanup() }
})

test('settings.put strips folded ids from disabledPlugins and keeps the rest', () => {
  const { ctx, cleanup } = mk()
  try {
    ctx.settings.put({ disabledPlugins: ['web', 'mac', 'files'] }, 'owner')
    assert.deepEqual(ctx.settings.get().disabledPlugins, ['mac'])
  } finally { cleanup() }
})

test('routes: folded plugins cannot be disabled per Bot or globally; mac still toggles; tool policy still works', async () => {
  const { ctx, app, main, cleanup } = mk()
  try {
    for (const id of FOLDED) {
      assert.equal((await call(app, 'PUT', `/api/apps/${id}/agents/${main.id}`, { enabled: false })).status, 400, id)
      assert.equal((await call(app, 'PUT', `/api/plugins/${id}/enabled`, { enabled: false })).status, 400, id)
    }
    assert.ok(ctx.plugins.idsFor(ctx.agents.get(main.id)!).includes('web'))
    const usedBy = async () => ((await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]).find((r) => r.id === 'mac')!.usedBy
    assert.equal((await call(app, 'PUT', `/api/apps/mac/agents/${main.id}`, { enabled: false })).status, 200)
    assert.ok(!(await usedBy()).includes(main.id))
    assert.equal((await call(app, 'PUT', `/api/apps/mac/agents/${main.id}`, { enabled: true })).status, 200)
    assert.ok((await usedBy()).includes(main.id))
    assert.equal((await call(app, 'PUT', '/api/plugins/mac/enabled', { enabled: false })).status, 200)
    assert.equal(ctx.plugins.isOff('mac'), true)
    assert.equal((await call(app, 'PUT', '/api/plugins/mac/enabled', { enabled: true })).status, 200)
    assert.equal(ctx.plugins.isOff('mac'), false)
    assert.equal((await call(app, 'PUT', '/api/apps/web/tools/web_search', { policy: 'block' })).status, 200)
    assert.equal(ctx.plugins.policy('web', 'web_search'), 'block')
  } finally { cleanup() }
})

test('GATES: block removes a folded tool from a narrow Bot; children and allowlists get nothing new; default policies are unchanged', async () => {
  const { ctx, app, cleanup } = mk()
  try {
    const a = ctx.agents.create({ name: 'N', instructions: 'x', plugins: ['core'] })
    const defs = (o = {}) => buildSnapshot(ctx, ctx.agents.get(a.id)!, { all: true, ...o }).defs.map((d) => d.name)
    const T = toolsOf(ctx, 'files').find((n) => ctx.plugins.get('files')!.tools.find((d) => d.name === n)!.when === undefined)! // web_search is a server tool; use a plain one
    assert.ok(defs().includes(T))
    await call(app, 'PUT', `/api/apps/files/tools/${T}`, { policy: 'block' })
    assert.ok(!defs().includes(T))
    await call(app, 'PUT', `/api/apps/files/tools/${T}`, { policy: 'allow' })
    assert.ok(defs().includes(T))
    // workers: agents is never given, childExcluded routines stay out, so folding adds no control tools
    const child = defs({ child: true })
    for (const t of [...toolsOf(ctx, 'agents'), ...toolsOf(ctx, 'routines')]) assert.ok(!child.includes(t), t)
    // allowlists stay exact
    const only = defs({ child: true, only: [T] })
    assert.ok(only.includes(T))
    for (const id of ['memory', 'docs', 'canvas', 'web']) for (const t of toolsOf(ctx, id)) assert.ok(!only.includes(t), `${id}:${t}`)
    for (const id of FOLDED) for (const t of ctx.plugins.get(id)!.tools) assert.equal(ctx.plugins.policy(id, t.name), ctx.plugins.defaultPolicy(id, t.name))
  } finally { cleanup() }
})

test('owner-removed mac/computer/code stay off after migrations; new Bots have them; rows report defaultOn', async () => {
  const { ctx, app, cleanup } = mk()
  try {
    for (const m of ctx.plugins.list()) await m.migrate?.(ctx) // the first boot sets the one-time flags (code re-adds itself to Bots until then)
    ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
    const a = ctx.agents.create({ name: 'N', instructions: 'x' })
    assert.ok(a.plugins!.includes('mac')); assert.ok(ctx.plugins.idsFor(a).includes('code')); assert.ok(a.plugins!.includes('computer')) // a new Bot gets everything
    ctx.agents.update(a.id, { plugins: a.plugins!.filter((i) => !['mac', 'computer', 'code'].includes(i)) })
    migrateFold(ctx)
    ctx.plugins.syncInstalled()
    for (const m of ctx.plugins.list()) await m.migrate?.(ctx)
    const ids = ctx.plugins.idsFor(ctx.agents.get(a.id)!)
    for (const id of ['mac', 'computer']) assert.ok(!ids.includes(id), id)
    assert.ok(ids.includes('code')) // part of Core: an old stored removal changes nothing
    const rows = (await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]
    assert.equal(rows.find((r) => r.id === 'mac')!.defaultOn, true)
    assert.deepEqual([rows.find((r) => r.id === 'code')!.alwaysOn, rows.find((r) => r.id === 'code')!.defaultOn], [true, undefined])
    assert.equal(rows.find((r) => r.id === 'computer')!.defaultOn, true)
    const core = rows.find((r) => r.id === 'core')!
    assert.deepEqual(core.includes!.map((i) => i.id).sort(), [...FOLDED, 'genui', 'computer', 'mac', 'code', 'python', 'selfimprove'].sort())
    assert.equal(core.defaultOn, undefined)
    for (const id of FOLDED) { const r = rows.find((x) => x.id === id)!; assert.deepEqual([r.alwaysOn, r.partOfCore, r.defaultOn], [true, true, undefined]) }
    ctx.plugins.register({ id: 'pkg:demo', name: 'Demo', icon: 'x', version: '1', description: 'd', tools: [], hot: [], outbound: [], defaultEnabled: false })
    const pk = ((await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]).find((r) => r.id === 'pkg:demo')
    assert.equal(pk?.defaultOn, true) // what defaultIds() does: a package is on for every Bot once its app switch is on
    assert.ok(ctx.agents.create({ name: 'After', instructions: 'x' }).plugins!.includes('pkg:demo'), 'the badge says what a new Bot gets')
  } finally { cleanup() }
})

test('invariant: a row (not always on) is defaultOn exactly when a new Bot has it', () => {
  const { ctx, cleanup } = mk()
  try {
    ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults
    const bot = ctx.agents.create({ name: 'N', instructions: 'x' })
    const mismatch = ctx.plugins.list().filter((m) => !m.alwaysOn && !m.partOfCore && m.id !== 'core' && (m.listed || !(m.hidden || m.suggestable === false || (!!m.provides?.length && !m.tools.length && !m.consumes?.length))))
      .filter((m) => defaultOn(m) !== bot.plugins!.includes(m.id)).map((m) => m.id)
    assert.deepEqual(mismatch, [])
  } finally { cleanup() }
})

const OFF = ['meetings']
test('meetings is on for a new Bot though it still needs connecting; genui (with decks) is part of Core', async () => {
  const { ctx, app, cleanup } = mk()
  try {
    ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
    const bot = ctx.agents.create({ name: 'N', instructions: 'x' })
    for (const id of OFF) assert.ok(bot.plugins!.includes(id) && ctx.plugins.idsFor(bot).includes(id), id)
    assert.ok(ctx.plugins.get('genui')!.partOfCore && ctx.plugins.get('genui')!.coreSection === 'Generative UI' && !ctx.plugins.get('deck'))
    assert.ok(ctx.plugins.idsFor(bot).includes('genui'), 'always on, whatever the stored list says')
    // on is not connected: the catalog still says what it needs, and the row says new Bots get it
    const cat = ctx.plugins.catalog(bot)
    for (const id of OFF) assert.equal(cat.find((p) => p.id === id)?.state, 'needs_connection', id) // meetings needs a transcriber key
    const rows = (await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]
    for (const id of OFF) { const r = rows.find((x) => x.id === id); assert.ok(r, id); assert.equal(r!.defaultOn, true, id) }
  } finally { cleanup() }
})
