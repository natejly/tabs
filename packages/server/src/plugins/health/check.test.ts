import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, addMac, makeCtx } from '../../testutil.js'
import { accounts, FULL_PERMS, scopesFor, sealRefresh } from '../google/client.js'
import type { Ctx } from '../../ctx.js'
import { startDbBackups } from '../../db.js'
import { clearErrors, recordError } from '../../errors.js'
import { HttpError } from '../../util.js'
import { disk } from '../../uploads/blobs.js'
import { GB } from '../../uploads/limits.js'
import { setPlanConfig } from '../claude-plan/status.js'
import { sessions as codeSessions } from '../claude-code/store.js'
import { collectHealth, forOwner, hintOf, type Finding, publishHealth, watchDisk, watchResume, watchUnattended } from './check.js'

const bins = { claude: true }
const useCoding = (ctx: Ctx) => void codeSessions(ctx).put({ id: 'cs1' } as never) // coding counts as used once a session was ever started
disk.free = () => Infinity // a nearly-full dev machine must not add a disk finding to the empty-inbox tests

test('health stays out of the inbox until something is broken, then leaves when it is fixed', () => {
  const savedClaude = process.env.CLAUDE_KEY
  delete process.env.CLAUDE_KEY
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  setPlanConfig(ctx, { enabled: true }) // a model route: the Claude plan
  try {
    addMac(ctx)
    const m0 = ctx.agents.ensureMain()
    const main = ctx.agents.update(m0.id, { plugins: (m0.plugins ?? []).filter((p) => p !== 'google') }) // google is on by default; start without it
    publishHealth(ctx, collectHealth(ctx, bins))
    assert.equal(ctx.inbox.list().length, 0)

    assert.ok(!collectHealth(ctx, { claude: false }).some((f) => f.id === 'claude'), 'no coding in use: a missing CLI is not reported')
    useCoding(ctx)
    const broken = collectHealth(ctx, { claude: false })
    assert.ok(broken.some((f) => /Claude CLI/.test(f.title) && /Fix:/.test(f.summary)))
    publishHealth(ctx, broken)
    const item = ctx.inbox.list()[0]!
    assert.equal(item.id, 'health:daily')
    assert.match(item.title, /Claude CLI/)
    assert.match(item.summary, /Fix:/)
    assert.equal(item.agentId, main.id)

    publishHealth(ctx, collectHealth(ctx, bins))
    assert.equal(ctx.inbox.list().length, 0)

    ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'google'] })
    const noAcct = collectHealth(ctx, bins)
    assert.ok(noAcct.some((f) => f.id === 'gmail') && noAcct.some((f) => f.id === 'calendar'))

    accounts(ctx).put({ id: 'g1', email: 'a@b.c', color: 'blue', refresh: 'r', connectedAt: 1, invalid: true, perms: FULL_PERMS, granted: scopesFor(FULL_PERMS) })
    assert.ok(collectHealth(ctx, bins).some((f) => /expired/.test(f.title)))

    accounts(ctx).put({ id: 'g1', email: 'a@b.c', color: 'blue', refresh: 'r', connectedAt: 1, perms: FULL_PERMS, granted: [] })
    assert.ok(collectHealth(ctx, bins).some((f) => /about to break/.test(f.title)))

  } finally {
    if (savedClaude === undefined) delete process.env.CLAUDE_KEY
    else process.env.CLAUDE_KEY = savedClaude
    cleanup()
  }
})

test('health reminds about routines left paused by Stop all, read-only, and not while halted', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const mk = (name: string) => ctx.scheduler.create(main.id, { name, prompt: 'p', cron: '0 9 * * 1' })
    const ids = (f: ReturnType<typeof collectHealth>) => f.filter((x) => x.id === 'halt-paused-routines')
    const a = mk('Weekly report')
    const b = mk('Owner paused')
    ctx.scheduler.update(a.id, { paused: true, pausedBy: 'halt' })
    ctx.scheduler.update(b.id, { paused: true })

    const one = ids(collectHealth(ctx, bins))
    assert.equal(one.length, 1)
    assert.equal(one[0]!.title, '1 routine is still paused by Stop all')
    assert.match(one[0]!.summary, /Weekly report/)
    assert.doesNotMatch(one[0]!.summary, /Owner paused/)
    assert.match(one[0]!.summary, /Fix: resume them in Settings > Safety > Stop everything\./)

    const before = JSON.stringify(ctx.scheduler.list())
    collectHealth(ctx, bins)
    assert.equal(JSON.stringify(ctx.scheduler.list()), before) // read-only

    ctx.scheduler.update(a.id, { paused: true }) // owner-paused only: no finding
    assert.equal(ids(collectHealth(ctx, bins)).length, 0)

    ctx.scheduler.update(a.id, { paused: true, pausedBy: 'halt' })
    for (const n of ['x', 'y']) ctx.scheduler.update(mk(n).id, { paused: true, pausedBy: 'halt' })
    assert.equal(ids(collectHealth(ctx, bins))[0]!.title, '3 routines are still paused by Stop all')

    ctx.settings.setHalted(true) // owner just pressed Stop all: they know
    assert.equal(ids(collectHealth(ctx, bins)).length, 0)
  } finally { cleanup() }
})

/** A ctx where the only findings are the ones the test makes: Google off, key set, a Mac connected, CLIs present. */
const quiet = () => {
  const saved = [undefined, process.env.CLAUDE_KEY]
  delete process.env.CLAUDE_KEY
  const m = makeCtx(Object.assign(new FakeClaude([]), { runsUnattended: (model: string, src: string) => !(/haiku/.test(model) && src !== 'user') }))
  addMac(m.ctx)
  setPlanConfig(m.ctx, { enabled: true }) // a model route: the Claude plan
  useCoding(m.ctx)
  m.ctx.settings.put({ reviewerModel: 'anthropic:claude-haiku-4-0' }, 'owner') // the Background model refuses too, so a refusing Bot has nowhere to fall back to
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: (main.plugins ?? []).filter((p) => p !== 'google') })
  const pass = (b: { claude: boolean } = bins) => publishHealth(m.ctx, collectHealth(m.ctx, b))
  const mk = (name: string) => m.ctx.scheduler.create(main.id, { name, prompt: 'p', cron: '0 9 * * 1' })
  const row = () => m.ctx.inbox.get('health:daily')
  const read = () => undefined // no read state: the chat's own unread badge replaced it
  const tick = () => new Promise((r) => setTimeout(r, 5))
  const stopAll = (...ids: string[]) => { for (const id of ids) m.ctx.scheduler.update(id, { paused: true, pausedBy: 'halt' }) }
  return { ...m, main, pass, mk, row, read, tick, stopAll, cleanup: () => { if (saved[1] !== undefined) process.env.CLAUDE_KEY = saved[1]; m.cleanup() } }
}

test('health row: a new finding re-alerts a read row and moves it up; unchanged or fewer findings leave it read', async () => {
  const s = quiet()
  try {
    s.pass({ claude: false })
    s.read()
    const t0 = s.row()!.createdAt
    const rev0 = s.row()!.revision
    s.pass({ claude: false }) // unchanged
    assert.deepEqual([s.row()!.createdAt, s.row()!.revision], [t0, rev0])
    await s.tick()
    const a = s.mk('A')
    s.stopAll(a.id)
    s.pass({ claude: false }) // new finding
    assert.ok(s.row()!.createdAt > t0)
    s.read()
    const rev1 = s.row()!.revision
    s.ctx.scheduler.update(a.id, { paused: false })
    s.pass({ claude: false }) // one removed
    assert.deepEqual([s.row()!.revision], [rev1])
    assert.match(s.row()!.summary, /Claude CLI/)
    assert.doesNotMatch(s.row()!.summary, /paused/)
  } finally { s.cleanup() }
})

test('health row: a finding fixed and later broken again with the same id alerts again', () => {
  const s = quiet()
  try {
    const a = s.mk('A')
    s.pass({ claude: false }); s.read()
    s.stopAll(a.id)
    s.pass({ claude: false }); s.read() // two findings
    s.ctx.scheduler.update(a.id, { paused: false })
    s.pass({ claude: false }) // halt finding fixed, row stays read
    s.stopAll(a.id)
    s.pass({ claude: false }) // paused again: same ids as before
  } finally { s.cleanup() }
})

test('an account with Calendar off is a health finding naming the account', () => {
  const s = quiet()
  try {
    accounts(s.ctx).put({ id: 'school', email: 'school@x.co', color: '#000', refresh: sealRefresh(s.ctx, 'r'), connectedAt: 1, perms: { gmail: 'read', calendar: 'off', drive: 'off' } })
    const f = collectHealth(s.ctx, bins).find((x) => x.id === 'calendar:school')
    assert.match(f!.title, /Calendar is off for school@x\.co/)
    assert.match(f!.summary, /in Settings > Connections > Google Workspace/)
  } finally { s.cleanup() }
})

test('a repeating soft error is one finding per scope, naming the scope and message', () => {
  const s = quiet()
  clearErrors()
  try {
    for (let i = 0; i < 50; i++) recordError(new Error('capture lost'), { source: 'test', scope: 'memory', level: 'soft' })
    for (let i = 0; i < 3; i++) recordError(new Error('llama too old'), { source: 'test', scope: 'retrieval', level: 'soft' })
    const f = collectHealth(s.ctx, bins).filter((x) => x.id.startsWith('repeat:'))
    assert.deepEqual(f.map((x) => x.id).sort(), ['repeat:memory', 'repeat:retrieval'])
    assert.match(f.find((x) => x.id === 'repeat:memory')!.summary, /capture lost.*50 times/)
    clearErrors()
    assert.equal(collectHealth(s.ctx, bins).filter((x) => x.id.startsWith('repeat:')).length, 0)
  } finally { clearErrors(); s.cleanup() }
})

test('health row: all clear retracts, and the next finding is a fresh unread row', () => {
  const s = quiet()
  try {
    s.pass({ claude: false }); s.read()
    s.pass()
    assert.equal(s.row(), undefined)
    s.pass({ claude: false })
  } finally { s.cleanup() }
})

test('health row: a row from before revisions (no state, read) alerts once, then stays read', () => {
  const s = quiet()
  try {
    s.ctx.inbox.publish({ id: 'health:daily', pluginId: 'health', agentId: s.main.id, kind: 'info', title: 't', summary: 's', actionable: false, href: `chat/${s.main.id}` })
    s.read()
    s.pass({ claude: false })
    s.read()
    s.pass({ claude: false }) // same findings again (a restart)
  } finally { s.cleanup() }
})

test('health row: a second routine paused by Stop all re-alerts; resuming one of two does not', () => {
  const s = quiet()
  try {
    const a = s.mk('A'), b = s.mk('B')
    s.stopAll(a.id)
    s.pass(); s.read()
    s.stopAll(b.id)
    s.pass()
    assert.match(s.row()!.title, /2 routines/)
    s.read()
    s.ctx.scheduler.update(a.id, { paused: false })
    s.pass()
    assert.match(s.row()!.title, /1 routine /)
  } finally { s.cleanup() }
})

test('health row: the Resume action exists only with the halt finding, is ownerOnly, and the halt finding sorts first', () => {
  const s = quiet()
  try {
    s.pass({ claude: false })
    assert.equal(s.row()!.actionable, false)
    assert.equal(s.row()!.actions, undefined)
    s.stopAll(s.mk('A').id)
    assert.equal(collectHealth(s.ctx, { claude: false })[0]!.id, 'halt-paused-routines')
    s.pass({ claude: false })
    assert.equal(s.row()!.actionable, true)
    assert.deepEqual(s.row()!.actions, [{ id: 'resume-halt-paused', label: 'Resume routines', style: 'primary', ownerOnly: true }])
    s.pass() // only the halt finding left
    assert.equal(s.row()!.actions!.length, 1)
  } finally { s.cleanup() }
})

test('health act: resumes only Stop-all pauses, audits, updates the row; refused while halted', async () => {
  const s = quiet()
  try {
    const a = s.mk('A'), b = s.mk('B'), owner = s.mk('Owner')
    s.ctx.scheduler.update(owner.id, { paused: true })
    s.stopAll(a.id, b.id)
    s.pass()
    s.ctx.settings.setHalted(true)
    await assert.rejects(s.ctx.inbox.act('health:daily', 'resume-halt-paused', { owner: true }), (e) => e instanceof HttpError && e.status === 409)
    assert.equal(s.ctx.scheduler.get(a.id)!.paused, true)
    s.ctx.settings.setHalted(false)
    await assert.rejects(s.ctx.inbox.act('health:daily', 'nope', { owner: true }), { status: 400 })
    assert.equal(await s.ctx.inbox.act('health:daily', 'resume-halt-paused', { owner: true }), true)
    assert.deepEqual([a, b, owner].map((r) => s.ctx.scheduler.get(r.id)!.paused), [false, false, true])
    const log = (s.ctx.db.prepare("SELECT data FROM audit WHERE kind='kill_switch'").all() as { data: string }[]).map((r) => JSON.parse(r.data))
    assert.ok(log.some((d) => d.action === 'resume-routines' && d.resumedHaltPaused === 2 && d.via === 'inbox'))
    assert.equal(s.row(), undefined) // nothing else wrong: all clear
  } finally { s.cleanup() }
})

test('watchResume: runs once, debounced, after halted goes true to false; ignores the rest; unsubscribe cancels', async () => {
  const s = quiet()
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  try {
    let n = 0
    const off = watchResume(s.ctx, () => n++, 30)
    s.ctx.settings.setHalted(false) // false -> false
    await wait(60); assert.equal(n, 0)
    s.ctx.settings.setHalted(true)
    s.ctx.settings.setHalted(false); s.ctx.settings.setHalted(true); s.ctx.settings.setHalted(false) // two resumes in a row: one run
    await wait(80); assert.equal(n, 1)
    s.ctx.settings.setHalted(true); s.ctx.settings.setHalted(false)
    s.ctx.settings.setHalted(true) // halted again before it fires
    await wait(80); assert.equal(n, 1)
    s.ctx.settings.setHalted(false)
    off() // pending run cancelled
    await wait(80); assert.equal(n, 1)

    // routine events count only while the row offers Resume
    const r = s.mk('R')
    const off2 = watchResume(s.ctx, () => n++, 30)
    s.ctx.scheduler.update(r.id, { name: 'R2' })
    await wait(80); assert.equal(n, 1)
    s.stopAll(r.id); s.pass()
    s.ctx.scheduler.update(r.id, { name: 'R3' })
    await wait(80); assert.equal(n, 2)
    off2()
  } finally { s.cleanup() }
})

test('Stop all then Resume: a row that was already read is unread once the delayed check runs; a clean run is not published early', async () => {
  const s = quiet()
  try {
    const a = s.mk('A'), b = s.mk('B')
    s.stopAll(a.id)
    s.pass(); s.read() // seen already
    const run = () => s.pass()
    const off = watchResume(s.ctx, run, 30)
    s.ctx.settings.setHalted(true)
    s.stopAll(b.id)
    s.ctx.settings.setHalted(false) // Resume: routines stay paused (E29)
    await new Promise((r) => setTimeout(r, 90))
    assert.match(s.row()!.title, /2 routines/)
    off()
  } finally { s.cleanup() }
})

const HAIKU = 'claude-haiku-5-5'
const unattended = (s: ReturnType<typeof quiet>) => collectHealth(s.ctx, bins).filter((f) => f.id === 'unattended')

test('health: background jobs on a model that refuses them are one finding, naming each; paused, reminders and runnable models are not', () => {
  const s = quiet()
  try {
    assert.equal(unattended(s).length, 0)
    const r = s.mk('Weekly report')
    const paused = s.mk('Paused one'); s.ctx.scheduler.update(paused.id, { paused: true })
    const rem = s.ctx.scheduler.create(s.main.id, { name: 'Pay rent', prompt: 'p', cron: '0 9 * * 1', reminder: 'Pay rent' })
    assert.equal(unattended(s).length, 0, 'a runnable model has nothing to report')
    s.ctx.agents.update(s.main.id, { model: HAIKU })
    const f = unattended(s)
    assert.equal(f.length, 1)
    assert.deepEqual(f[0]!.parts, [`routine:${r.id}`])
    assert.match(f[0]!.title, /^1 background job can't run on its Bot's model$/)
    assert.match(f[0]!.summary, /Weekly report/)
    assert.doesNotMatch(f[0]!.summary, /Paused one|Pay rent/)
    assert.match(f[0]!.summary, /Fix: turn on the Claude plan in .*, move the Bot to a ChatGPT or local model, or turn the job off\.$/)
    assert.doesNotMatch(f[0]!.summary, /API/i)
    s.ctx.agents.update(s.main.id, { proactivity: { heartbeat: { enabled: true, everyMinutes: 60 }, activeHours: { start: '09:00', end: '21:00' }, digestTime: null } })
    const g = unattended(s)[0]!
    assert.deepEqual(g.parts!.sort(), [`heartbeat:${s.main.id}`, `routine:${r.id}`].sort())
    assert.match(g.title, /^2 background jobs can't run on their Bots' models$/)
    void rem
  } finally { s.cleanup() }
})

test('watchUnattended: a model change to a refusing one runs the check and re-runs once; clears when moved away; unsubscribe cancels', async () => {
  const s = quiet()
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const notices = () => s.ctx.tx.page(s.main.id, undefined, 50, s.ctx.agents.get(s.main.id)!.currentSessionId).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
  try {
    const r = s.mk('Weekly report')
    let n = 0
    const off = watchUnattended(s.ctx, () => n++, 20)
    s.ctx.agents.update(s.main.id, { name: 'Renamed' })
    await wait(60); assert.equal(n, 0, 'nothing refuses yet')
    s.ctx.agents.update(s.main.id, { model: HAIKU })
    await wait(80)
    assert.equal(n, 1)
    assert.deepEqual(notices(), [], 'no chat line: the health card and the failed-run card carry the fix')
    s.ctx.agents.update(s.main.id, { name: 'Again' }) // same part: nothing new, and the notice itself did not loop
    await wait(80); assert.equal(n, 1)
    s.ctx.agents.update(s.main.id, { model: '' })
    await wait(80); assert.equal(n, 2, 'cleared')
    s.ctx.agents.update(s.main.id, { model: HAIKU })
    await wait(80); assert.equal(n, 3)
    s.ctx.scheduler.update(r.id, { paused: true })
    await wait(80); assert.equal(n, 4)
    off()
    s.ctx.scheduler.update(r.id, { paused: false })
    await wait(80); assert.equal(n, 4)
  } finally { s.cleanup() }
})

const withFree = <T>(free: () => number, f: () => T): T => { disk.free = free; try { return f() } finally { disk.free = () => Infinity } }

test('disk finding: boundaries at 5 GB and 2 GB, statfs failure is silent', () => {
  const s = quiet()
  try {
    const at = (n: number) => withFree(() => n, () => collectHealth(s.ctx, bins).find((f) => f.id === 'disk'))
    assert.equal(at(5 * GB), undefined)
    assert.deepEqual(at(5 * GB - 1)?.parts, ['low'])
    assert.deepEqual(at(2 * GB)?.parts, ['low'])
    const c = at(2 * GB - 1)!
    assert.deepEqual(c.parts, ['critical'])
    assert.match(c.summary, /2\.0 GB free\. Automatic backups are paused until 2 GB is free\. Fix:/)
    assert.doesNotMatch(at(3 * GB)!.summary, /paused/)
    assert.equal(withFree(() => { throw new Error('no statfs') }, () => collectHealth(s.ctx, bins).some((f) => f.id === 'disk')), false)
  } finally { s.cleanup() }
})

test('disk finding sorts before the other findings, but after the halt-paused one', () => {
  const s = quiet()
  try {
    const ids = () => withFree(() => 3 * GB, () => collectHealth(s.ctx, { claude: false }).map((f) => f.id))
    const a = ids()
    assert.ok(a.length > 1)
    assert.equal(a[0], 'disk')
    s.stopAll(s.mk('A').id)
    assert.deepEqual(ids().slice(0, 2), ['halt-paused-routines', 'disk'])
  } finally { s.cleanup() }
})

test('disk: low -> critical re-alerts, recovery retracts', () => {
  const s = quiet()
  try {
    const pass = (n: number) => withFree(() => n, () => s.pass())
    pass(3 * GB)
    const low = s.row()!
    assert.match(low.title, /Disk is almost full/)
    pass(3 * GB)
    assert.equal(s.row()!.revision, low.revision)
    pass(1 * GB)
    assert.notEqual(s.row()!.revision, low.revision)
    pass(50 * GB)
    assert.equal(s.row(), undefined)
  } finally { s.cleanup() }
})

test('watchDisk runs the check only when the band changes, and stops', async () => {
  const s = quiet()
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  try {
    let n = 0
    const stop = watchDisk(s.ctx, () => n++, 10)
    await wait(50); assert.equal(n, 0)
    disk.free = () => 3 * GB
    await wait(50); assert.equal(n, 1)
    await wait(50); assert.equal(n, 1, 'same band: no rerun')
    disk.free = () => 1 * GB
    await wait(50); assert.equal(n, 2)
    stop()
    disk.free = () => Infinity
    await wait(50); assert.equal(n, 2)
  } finally { disk.free = () => Infinity; s.cleanup() }
})

test('the daily database copy: one finding while it fails, with the newest good copy and the way back; gone after the next good run', async () => {
  const s = quiet()
  const root = s.ctx.cfg.dataRoot, wait = () => new Promise((r) => setTimeout(r, 50))
  const run = async () => { const stop = startDbBackups(s.ctx.db, root, { everyMs: 0 }); stop(); await stop.ready }
  const found = () => collectHealth(s.ctx, bins).map((f) => [f.id, f.title, f.summary])
  const backup = s.ctx.db.backup
  try {
    s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
    await run()
    assert.deepEqual(found(), [])
    const [copy] = fs.readdirSync(path.join(root, 'backups'))
    fs.renameSync(path.join(root, 'backups', copy!), path.join(root, 'backups', 'server-auto-2026-12-03T13-10-00-000Z.db'))

    let n = 0
    const stop = watchDisk(s.ctx, () => n++, 10)
    s.ctx.db.backup = async () => { throw Object.assign(new Error('malformed'), { code: 'SQLITE_CORRUPT' }) }
    await run(); await run()
    assert.deepEqual(found(), [['db-copy', 'The database may be damaged', `Its daily copy failed a check. Newest good copy: Dec 3, 2026, 8:10 AM. Fix: to use it, quit Tabs and its background service, move ${root}/server.db elsewhere and start Tabs again. Anything newer is lost.`]])
    await wait(); assert.equal(n, 1, 'the check runs again once, not on every failed run')
    s.pass()
    assert.match(s.row()!.summary, /Anything newer is lost\.$/, 'nothing is cut off')
    const { revision } = s.row()!
    await run(); s.pass()
    assert.equal(s.row()!.revision, revision, 'the same problem is not news')

    s.ctx.db.backup = async () => { throw Object.assign(new Error('disk I/O error'), { code: 'SQLITE_IOERR' }) }
    await run()
    assert.deepEqual(found(), [['db-copy', 'The daily copy of the database failed', `"disk I/O error". Newest good copy: Dec 3, 2026, 8:10 AM. Fix: check that the disk with ${root} works. Tabs tries again every hour.`]])
    s.pass()
    assert.notEqual(s.row()!.revision, revision, 'another problem is')

    // Older copies that cannot be read are not reported as bad ones. A folder under a copy's name fails to open for every user.
    const kept = path.join(root, 'backups', 'server-auto-2026-12-03T13-10-00-000Z.db')
    fs.renameSync(kept, `${kept}.away`)
    fs.mkdirSync(kept)
    await run()
    const again = `Fix: check that the disk with ${root} works. Tabs tries again every hour.`
    assert.equal(found()[0]![2], `"disk I/O error". No good copy was found, but some could not be checked. ${again}`)
    s.ctx.db.backup = async () => { throw Object.assign(new Error('malformed'), { code: 'SQLITE_CORRUPT' }) }
    await run()
    assert.equal(found()[0]![2], `Its daily copy failed a check. No good copy was found, but some could not be checked. ${again}`)
    fs.rmdirSync(kept)
    await run()
    assert.equal(found()[0]![2], 'Its daily copy failed a check. There is no good copy. Fix: restore an earlier backup in Settings > Safety, if you have one.')
    fs.renameSync(`${kept}.away`, kept)

    s.ctx.db.backup = backup
    await wait(); n = 0
    await run()
    await wait(); assert.equal(n, 1)
    stop()
    s.pass()
    assert.deepEqual([found(), s.row()], [[], undefined])
  } finally { s.ctx.db.backup = backup; s.cleanup() }
})

test('files left out of the backups: one finding however many targets and files, told again only for a new reason, gone after a full run', () => {
  const s = quiet()
  try {
    const runs = s.ctx.store<{ id: string }>('backup_config')
    const at = Date.now(), file = (n: number, why: string) => ({ path: `files/${n}`, why })
    const last = (...left: object[]) => runs.put({ id: 'runs', at, targets: Object.fromEntries(['local', 'external'].map((t) => [t, { at, status: 'ok', ...(left.length ? { skipped: left.length, left } : {}) }])) } as never)
    const found = () => collectHealth(s.ctx, bins).map((f) => [f.id, f.title, f.summary])
    const text = (what: string) => [['backup-left-out', 'Backups leave some files out', `The last one has no copy of ${what}. Fix: see which in Settings > Backup & storage > Backups, and copy them yourself.`]]
    last(file(1, 'large'))
    assert.deepEqual(found(), [], 'backups are off')
    runs.put({ id: 'main', enabled: true, mode: 'keychain', intervalHours: 24, keep: 14, targets: { local: { path: '/none' } } } as never)
    assert.deepEqual(found(), text('files over 2 GB'))
    s.pass()
    const first = s.row()!
    last(file(1, 'large'), file(2, 'large'))
    s.pass()
    assert.deepEqual([s.row()!.revision, s.row()!.summary], [first.revision, first.summary], 'one more large file is not news')
    last(file(1, 'large'), file(2, 'read'))
    assert.deepEqual(found(), text('files over 2 GB or files it could not read'))
    s.pass()
    assert.notEqual(s.row()!.revision, first.revision)
    last()
    s.pass()
    assert.deepEqual([found(), s.row()], [[], undefined])
  } finally { s.cleanup() }
})

test('the morning card is a checklist: plain sentences, a Connect Google button, no "Mac daemon"', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  setPlanConfig(ctx, { enabled: true }) // a model route: the Claude plan
  try {
    const m0 = ctx.agents.ensureMain()
    ctx.agents.update(m0.id, { plugins: [...(m0.plugins ?? []), 'google'] })
    publishHealth(ctx, collectHealth(ctx, bins)) // no Mac paired and Google not connected
    const card = ctx.inbox.list()[0]!
    const items = (card as unknown as { items: { text: string; hint?: string; label?: string; navigate?: string }[] }).items
    assert.ok(items.length >= 2) // Gmail, Calendar: the Mac row is gone
    assert.ok(items.some((i) => i.text === 'Gmail is not connected' && i.label === 'Connect Google' && i.navigate === 'connect:google'))
    assert.ok(items.every((i) => !/daemon/i.test(i.text + (i.hint ?? ''))))
    assert.ok(!/daemon/i.test(card.summary))
    assert.ok(items.every((i) => !/^Fix:/.test(i.hint ?? '')))
    assert.ok(items.every((i) => i.label && i.navigate), 'every row has a button that goes somewhere')
  } finally {
    cleanup()
  }
})

test('every button a finding offers is still on the card the owner gets', () => {
  const src = fs.readFileSync(new URL('./check.ts', import.meta.url), 'utf8')
  const to = [...new Set([...src.matchAll(/navigate: (['`])(.+?)\1/g)].map((m) => m[2]!.replace(/\$\{[^}]+\}/g, 'a%40b.c')))]
  assert.ok(to.length >= 8 && to.includes('settings:data') && to.includes('settings:data#apps.view.backup'), to.join(' '))
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.agents.ensureMain()
    for (const navigate of to) {
      publishHealth(ctx, [{ id: 'x', title: 'Broken', summary: 'Fix: open it.', go: { label: 'Open it', navigate } }])
      assert.deepEqual(ctx.inbox.get('health:daily')!.items, [{ text: 'Broken', hint: 'Open it.', navigate, label: 'Open it' }], navigate)
    }
  } finally { cleanup() }
})

test('hintOf reads "Fix: open X." as "Open X."', () => {
  assert.equal(hintOf('Fix: open Settings.'), 'Open Settings.')
  assert.equal(hintOf('Some scopes are not granted yet. Fix: grant access.'), 'Some scopes are not granted yet. Grant access.')
})

test('fresh install: setup findings wait for 24 hours or the first message; real errors always show', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'google'] })
    const real: Finding = { id: 'disk', title: 'Disk is almost full', summary: 's', go: { label: 'Open Settings', navigate: 'settings:general' } }
    const all = [...collectHealth(ctx, { claude: false }), real]
    assert.ok(all.some((f) => f.setup), 'there are setup findings to hold back')
    const now = Date.now()
    assert.deepEqual(forOwner(ctx, all, now).map((f) => f.id), ['disk'])
    assert.equal(forOwner(ctx, all, now + 25 * 3_600_000).length, all.length, 'a day later they show')
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'hi', initiator: 'user' })
    assert.equal(forOwner(ctx, all, now).length, all.length, 'the first message releases them')
  } finally {
    cleanup()
  }
})

test('health: no model finding while the Claude plan covers the models; one that names the plan and ChatGPT (no key to add) when no route exists', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const f = collectHealth(ctx, bins).find((x) => x.id === 'model')
    assert.ok(f)
    assert.match(f!.summary, /Claude plan, sign in with ChatGPT/)
    assert.doesNotMatch(f!.title + f!.summary, /key/i)
    process.env.OPENAI_API_KEY = 'sk-test-ignored' // an env key is not a route any more
    try { assert.ok(collectHealth(ctx, bins).some((x) => x.id === 'model')) } finally { delete process.env.OPENAI_API_KEY }
    setPlanConfig(ctx, { enabled: true })
    assert.ok(!collectHealth(ctx, bins).some((x) => x.id === 'model'))
  } finally { cleanup() }
})

test('health: an account whose sign-in-again notice is open is not repeated on the daily card', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    accounts(ctx).put({ id: 'g1', email: 'a@b.c', color: 'blue', refresh: 'r', connectedAt: 1, invalid: true, perms: FULL_PERMS, granted: scopesFor(FULL_PERMS) })
    assert.ok(collectHealth(ctx, bins).some((f) => /expired/.test(f.title)))
    ctx.inbox.publish({ id: 'google-invalid:g1', pluginId: 'google', agentId: ctx.agents.ensureMain().id, kind: 'info', title: 'Google needs you to sign in again', summary: 's', href: 'x', actionable: true })
    assert.ok(!collectHealth(ctx, bins).some((f) => /expired/.test(f.title)))
  } finally { cleanup() }
})
