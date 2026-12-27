// BOATHOUSE_HOLD_FILE inside one process: the data is brought up to date and nothing else happens until the file is gone. startstop.test.ts does it with real servers.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { BootState, onHold } from './bootstate.js'
import { HaltedError } from './claude.js'
import { loadConfig } from './config.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { Coll, kvGet, kvSet } from './db.js'
import { meetings } from './plugins/meetings/store.js'
import { sessions } from './plugins/claude-code/store.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const made: string[] = []
process.on('exit', () => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }) }) // not after(): a plugin may still write its status file into a closed one
const folder = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-hold-')); made.push(d); return d }
const close = (c: Ctx) => { c.tasks.stop(); void c.plugins.stop(); c.scheduler.stop(); c.db.close() }

test('the hold file: there, gone, and one nobody may look at', () => {
  const d = folder(), f = path.join(d, 'hold')
  assert.equal(onHold({}), false)
  assert.equal(onHold({ holdFile: f }), false)
  assert.equal(onHold({ holdFile: path.join(d, 'no', 'such', 'folder') }), false)
  fs.writeFileSync(f, '')
  assert.equal(onHold({ holdFile: f }), true)
  assert.equal(onHold({ holdFile: path.join(f, 'under-a-file') }), false)
  assert.equal(onHold({ holdFile: path.join(d, 'x'.repeat(300)) }), true, 'not known to be gone: wait')
})

test('afterHold: runs at once unless on hold; then in order when it ends, and one that fails or hangs stops nobody', async () => {
  const b = new BootState(), ran: number[] = []
  assert.equal(b.afterHold(() => 7), 7)
  assert.throws(() => b.afterHold(() => { throw new Error('as before') }), /as before/)
  b.quiet = true
  const slow = process.env.BOATHOUSE_MIGRATE_TIMEOUT_MS
  process.env.BOATHOUSE_MIGRATE_TIMEOUT_MS = '60'
  try {
    assert.equal(b.afterHold(async () => { await sleep(20); ran.push(1) }), undefined)
    b.afterHold(() => { ran.push(2); throw new Error('boom') })
    b.afterHold(() => new Promise(() => {}))
    b.afterHold(() => { ran.push(3) })
    await sleep(40)
    assert.deepEqual(ran, [])
    await b.open()
    assert.deepEqual(ran, [1, 2, 3])
    assert.equal(b.quiet, false)
  } finally { if (slow === undefined) delete process.env.BOATHOUSE_MIGRATE_TIMEOUT_MS; else process.env.BOATHOUSE_MIGRATE_TIMEOUT_MS = slow }
})

/** A folder with work waiting: a routine that is due, a message that was queued, and a background job the last server left. */
function waitingWork(claude: FakeClaude, plugins: PluginManifest[]) {
  const root = folder(), holdFile = path.join(folder(), 'hold')
  const mk = () => createCtx({ claude, cfg: { ...loadConfig({}, root), holdFile }, plugins, slotDefaults: { retrieval: 'keyword' } as never })
  const first = mk()
  const main = first.agents.ensureMain().id
  first.agents.update(main, { autoMode: false })
  const id = first.scheduler.create(main, { name: 'Nightly', prompt: 'do nightly', cron: '0 3 * * *' }).id
  new Coll<never>(first.db, 'routines').put({ ...first.scheduler.get(id), nextRunAt: Date.now() - 3600_000 } as never)
  first.tx.add(main, first.agents.get(main)!.currentSessionId, { kind: 'user_message', text: 'OWNER WAITS', initiator: 'user' } as never, undefined, 'q1')
  kvSet(first.db, `queue:${main}`, JSON.stringify([{ messageId: 'q1', text: 'OWNER WAITS', initiator: 'user', at: Date.now() }]))
  first.tasks.start(main, 'subagent', 'long worker', undefined, { sessionId: 's' })
  close(first)
  return { mk, main, id, holdFile }
}

test('on hold: migrations run and no turn, routine, plugin start or model call does; all of it does when the file goes', async () => {
  const seen: string[] = []
  const probe = { id: 'probe', name: 'P', icon: 'x', version: '1.0.0', description: 'p', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, halt: () => 0, collections: ['probe_rows'],
    migrate: (ctx: Ctx) => {
      seen.push('migrate')
      ctx.store<{ id: string }>('probe_rows').put({ id: 'new-shape' })
      ctx.boot.afterHold(() => { seen.push('late part') })
      void ctx.claude.review({ model: 'm', system: 's', user: 'u', schema: {}, agentId: 'x', source: 'probe' }).catch((e) => seen.push(e instanceof HaltedError ? 'model refused' : `? ${e}`))
    },
    start: () => { seen.push('start') }, booted: () => { seen.push('booted') } } as unknown as PluginManifest
  const claude = new FakeClaude(Array.from({ length: 6 }, (_, i) => [text(`reply ${i}`)]))
  const w = waitingWork(claude, [probe])
  fs.writeFileSync(w.holdFile, '')
  const ctx = w.mk()
  try {
    let waits = 0
    const done = recover(ctx, () => { waits++; seen.push(`waits in ${ctx.boot.phase}`) })
    await waitFor(() => ctx.boot.phase === 'hold')
    ctx.scheduler.tick(); await ctx.tasks.tick() // clocks that were set before the hold may still fire
    await sleep(1300)
    assert.deepEqual(seen.filter((s) => s !== 'model refused'), ['migrate', 'waits in migrating'])
    assert.ok(seen.includes('model refused'))
    assert.ok(ctx.store<{ id: string }>('probe_rows').get('new-shape'))
    assert.equal(claude.calls.length + claude.reviews.length, 0)
    assert.equal(ctx.scheduler.get(w.id)!.lastRunAt, null)
    assert.match(kvGet(ctx.db, `queue:${w.main}`)!, /OWNER WAITS/, 'and still on disk')
    assert.equal(ctx.agents.get(w.main)!.status, 'idle')

    fs.rmSync(w.holdFile)
    await done
    assert.equal(ctx.boot.phase, 'running')
    assert.equal(ctx.boot.quiet, false)
    assert.equal(waits, 1)
    assert.deepEqual(seen.filter((s) => s !== 'model refused'), ['migrate', 'waits in migrating', 'late part', 'start', 'booted'])
    const told = () => JSON.stringify(claude.calls.map((c) => c.messages))
    await waitFor(() => /OWNER WAITS/.test(told()) && /do nightly/.test(told()) && /server restarted/.test(told()))
    await ctx.loop.idle(w.main)
    assert.equal(ctx.tx.page(w.main).filter((e) => e.body.kind === 'user_message' && e.body.text === 'OWNER WAITS').length, 1)
  } finally { close(ctx) }
})

test('the regular look at background jobs rests on hold and goes on when it ends', async () => {
  const holdFile = path.join(folder(), 'hold')
  fs.writeFileSync(holdFile, '')
  const ctx = createCtx({ claude: new FakeClaude([]), cfg: { ...loadConfig({}, folder()), holdFile }, plugins: [], slotDefaults: { retrieval: 'keyword' } as never })
  try {
    let looks = 0
    ctx.tasks.tick = async () => { looks++ }
    ctx.tasks.sweepMs = 20
    ctx.tasks.startSweep()
    await waitFor(() => looks > 0)
    const done = recover(ctx)
    await waitFor(() => ctx.boot.phase === 'hold')
    looks = 0
    await sleep(150)
    assert.equal(looks, 0)
    fs.rmSync(holdFile)
    await done
    await waitFor(() => looks > 1, 3000)
  } finally { close(ctx) }
})

test('a hold file that appears while the data is brought up to date still counts; a server told to stop on hold never starts', async () => {
  const seen: string[] = []
  const holdFile = path.join(folder(), 'hold')
  const probe = { id: 'probe', name: 'P', icon: 'x', version: '1.0.0', description: 'p', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, halt: () => 0,
    migrate: () => fs.writeFileSync(holdFile, ''), start: () => { seen.push('start') } } as unknown as PluginManifest
  const ctx = createCtx({ claude: new FakeClaude([]), cfg: { ...loadConfig({}, folder()), holdFile }, plugins: [probe], slotDefaults: { retrieval: 'keyword' } as never })
  try {
    void recover(ctx).then(() => seen.push('recovered'))
    await waitFor(() => ctx.boot.phase === 'hold')
    ctx.boot.to('stopping')
    fs.rmSync(holdFile)
    await sleep(800)
    assert.deepEqual(seen, [])
    assert.equal(ctx.boot.phase, 'stopping')
  } finally { close(ctx) }
})

test('migrations that settle work leave it alone on hold: a cut-off coding session, a recording that ended with the server, the recovery journal', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain().id
    sessions(ctx).put({ id: 's1', agentId: main, title: 'T', prompt: 'do it', repoId: 'r', state: 'queued', createdAt: 1, updatedAt: 1, events: 0 } as never)
    meetings(ctx).put({ id: 'm1', agentId: main, title: 'Standup', state: 'recording', startedAt: 1, lastChunkAt: 1, notes: '', tracks: { me: true, them: 'none' } } as never)
    const journal = path.join(ctx.cfg.dataRoot, 'recovery', 'journal.json')
    fs.mkdirSync(path.dirname(journal))
    fs.writeFileSync(journal, JSON.stringify([{ id: 'e1', kind: 'turn', status: 'running', title: 'T', agentId: main, startedAt: 1, updatedAt: 1, data: {} }]))
    const was = fs.readFileSync(journal, 'utf8')
    const migrate = async () => { for (const id of ['claude-code', 'meetings', 'recovery']) await ctx.plugins.get(id)!.migrate!(ctx) }
    ctx.boot.quiet = true
    await migrate()
    await sleep(50)
    assert.equal(sessions(ctx).get('s1')!.state, 'queued')
    assert.equal(meetings(ctx).get('m1')!.state, 'recording')
    assert.equal(fs.readFileSync(journal, 'utf8'), was)
    await ctx.boot.open()
    assert.equal(sessions(ctx).get('s1')!.state, 'idle')
    assert.notEqual(meetings(ctx).get('m1')!.state, 'recording')
    assert.doesNotMatch(fs.readFileSync(journal, 'utf8'), /"running"/)
  } finally { cleanup() }
})

test('a migration that fails is remembered with its reason; with BOATHOUSE_DB_CORRUPT=stop one that finds damage ends the start', async () => {
  const broken = (e: Error) => ({ id: 'probe', name: 'P', icon: 'x', version: '1.0.0', description: 'p', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, migrate: () => { throw e } }) as unknown as PluginManifest
  const damaged = Object.assign(new Error('database disk image is malformed'), { code: 'SQLITE_CORRUPT' })
  const run = async (e: Error, more: object) => {
    const ctx = createCtx({ claude: new FakeClaude([]), cfg: { ...loadConfig({}, folder()), ...more }, plugins: [broken(e)], slotDefaults: { retrieval: 'keyword' } as never })
    try { await recover(ctx); return ctx.boot.failedMigrations } finally { close(ctx) }
  }
  assert.deepEqual(await run(new Error('no such column'), {}), [{ plugin: 'probe', error: 'no such column' }])
  assert.deepEqual(await run(new Error('no such column'), { dbCorrupt: 'stop' }), [{ plugin: 'probe', error: 'no such column' }])
  assert.deepEqual(await run(damaged, {}), [{ plugin: 'probe', error: 'database disk image is malformed' }], 'without the setting it starts, as before')
  await assert.rejects(run(damaged, { dbCorrupt: 'stop' }), /^Error: Tabs did not start: its database is damaged \(database disk image is malformed\)/)
})

test('the scheduler remembers when its clock last ran, also while Stop all is on', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.equal(ctx.scheduler.lastTickAt, 0)
    const from = Date.now()
    ctx.scheduler.start()
    assert.ok(ctx.scheduler.lastTickAt >= from)
    ctx.scheduler.lastTickAt = 1
    ctx.settings.setHalted(true)
    ctx.scheduler.tick()
    assert.ok(ctx.scheduler.lastTickAt >= from)
  } finally { cleanup() }
})
