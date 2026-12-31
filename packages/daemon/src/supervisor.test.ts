import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@tabs/protocol'
import { createExecutor } from './executor.js'
import { createGuard, createSpawnRegistry } from './spawnreg.js'
import { createSupervisorHost, parseSupervisor, supervisionAvailable } from './supervisor.js'

// A coding session's process outlives the daemon: each `daemon()` here is one run of it over the same data root.

const skip = !supervisionAvailable()
const wd = { track: () => {}, untrack: () => {}, stop: () => {} } as never
const until = async (cond: () => boolean, ms = 8000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition'); await new Promise((r) => setTimeout(r, 25)) } }
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const roots: string[] = []
after(async () => { for (const r of roots) { await createSupervisorHost(r, createSpawnRegistry(r, { bootId: 'end' })).sweep(() => false); rmSync(r, { recursive: true, force: true }) } }) // a supervisor left behind would wait two days for a daemon

let runs = 0
function daemon(root: string, serverUrls: string[], serverId?: string, entryOf?: (bid: string) => string | undefined, busyMs?: number) {
  const reg = createSpawnRegistry(root, { bootId: `b${++runs}` }), host = createSupervisorHost(root, reg, undefined, entryOf, { busyMs }), frames: ResponseFrame[] = []
  const ex = createExecutor({ getSettings: () => ({ localToolPermission: 'always', localRoot: root }), send: (f) => frames.push(f), journal: null, supervisor: host, spawnGuard: createGuard(reg, wd), serverUrls, serverId })
  return { reg, host, ex, frames, exited: (id: string) => frames.some((f) => f.type === 'control' && f.requestId === id && f.event === 'exit') }
}
const spawnFrame = (id: string, cwd: string): RequestFrame => ({ type: 'spawn', requestId: id, command: '/bin/cat', args: [], cwd, authorizedBy: 'approval', replay: true })
async function session(d: ReturnType<typeof daemon>, id: string, root: string): Promise<number> {
  void d.ex.handle(spawnFrame(id, root))
  const started = () => d.frames.find((f) => f.type === 'control' && f.requestId === id && f.event === 'started') as { pid: number } | undefined
  await until(() => !!started())
  return started()!.pid
}
const fresh = () => { const r = realpathSync(mkdtempSync(join(tmpdir(), 'gb-sup-'))); roots.push(r); return r }
const A = 'http://100.99.2.50:4000', B = 'https://x.tail.ts.net'

test('a session survives a normal quit: the next daemon takes it over, also when it reaches the server at another of its addresses', { skip }, async () => {
  const root = fresh()
  const one = daemon(root, [B, A])
  const pid = await session(one, 's1', root)
  one.ex.detachAll()
  await new Promise((r) => setTimeout(r, 50))
  assert.ok(alive(pid) && existsSync(join(root, 'sup', 's1.sock')), 'its supervisor can still be reached')
  const two = daemon(root, [A, B])
  await two.ex.adopted
  assert.deepEqual(two.ex.liveSpawns(), ['s1'])
  await two.ex.handle({ type: 'spawn_ctl', requestId: 'c1', spawnId: 's1', op: 'stdin', data: 'hi\n' } as RequestFrame)
  await until(() => two.frames.some((f) => f.type === 'client' && f.requestId === 's1' && f.chunk.includes('hi')))
  assert.ok(alive(pid))
  // another server's daemon connection does not get it
  const other = createSupervisorHost(root, createSpawnRegistry(root, { bootId: 'x' }))
  assert.deepEqual(await other.adopt(['http://100.99.2.51:4000']), [])
  two.ex.stop() // the server is not served any more
  await until(() => !alive(pid) && two.exited('s1'))
  await until(() => !readdirSync(join(root, 'sup')).length) // nothing of it is left
  assert.deepEqual(createSpawnRegistry(root, { bootId: 'y' }).open(), [])
})

test('a second daemon taking a session over is not an exit for the first', { skip }, async () => {
  const root = fresh()
  const one = daemon(root, [A])
  const pid = await session(one, 's2', root)
  const two = daemon(root, [A])
  await two.ex.adopted
  await until(() => !one.ex.liveSpawns().length)
  assert.ok(!one.exited('s2') && alive(pid))
  assert.deepEqual(createSpawnRegistry(root, { bootId: 'z' }).open().map((r) => r.id), ['s2'])
  two.ex.stop()
  await until(() => !alive(pid))
})

test('sweep stops the sessions of a server that may not run things here any more, and no others', { skip }, async () => {
  const root = fresh()
  const one = daemon(root, [A]), kept = daemon(root, [B])
  const gone = await session(one, 'gone', root), stays = await session(kept, 'stays', root)
  one.ex.detachAll(); kept.ex.detachAll()
  const next = daemon(root, ['http://100.99.2.52:4000'])
  await next.host.sweep((r) => r.srv === B)
  await until(() => !alive(gone))
  assert.ok(alive(stays))
  assert.deepEqual(next.reg.open().map((r) => r.id), ['stays'])
  const holder = daemon(root, [B])
  await holder.ex.adopted
  await holder.host.sweep(() => false) // one a live connection holds is that connection's to stop
  assert.ok(alive(stays))
  holder.ex.stop()
  await until(() => !alive(stays))
})

test('a session whose socket an older daemon deleted when it quit is ended, not left running beside the one the server starts next', { skip }, async () => {
  const root = fresh()
  const one = daemon(root, [A]), kept = daemon(root, [B])
  const lost = await session(one, 'lost', root), swept = await session(one, 'swept', root), stays = await session(kept, 'stays2', root)
  one.ex.detachAll(); kept.ex.detachAll()
  for (const id of ['lost', 'swept']) unlinkSync(join(root, 'sup', `${id}.sock`))
  const two = daemon(root, ['http://100.99.2.52:4000'])
  await two.host.sweep((r) => r.id !== 'swept')
  await until(() => !alive(swept)) // the kill is sent; the process may take a moment to go
  assert.ok(alive(lost))
  const next = daemon(root, [A])
  await next.ex.adopted
  assert.deepEqual(next.ex.liveSpawns(), [])
  await until(() => !alive(lost))
  assert.ok(alive(stays), 'nothing else is touched')
  assert.deepEqual(createSpawnRegistry(root, { bootId: 'v' }).open().map((r) => r.id), ['stays2'])
  const holder = daemon(root, [B])
  await holder.ex.adopted
  holder.ex.stop()
  await until(() => !alive(stays))
})

test('the supervisor of a spawn is known by its whole command line', () => {
  const SCRIPT = "/usr/bin/node -e \\012const fs = require('fs')\\012server.listen(cfg.sock) /d/sup/s1.cfg"
  const ps = [`  10     1    10 ${SCRIPT}`, '  11    10    11 claude --resume', '  12    10    10 helper in its own group', '  13    11    11 child of claude', "  20     1    20 grep cfg.sock /d/sup/s1.cfg.bak", '  21     1    21 vim /d/sup/s1.cfg', `  30     1    30 ${SCRIPT.replace('s1', 's12')}`].join('\n')
  assert.deepEqual(parseSupervisor(ps, '/d/sup/s1.sock'), { pid: 10, children: [11] })
  assert.equal(parseSupervisor(ps, '/d/sup/s2.sock'), undefined)
  assert.equal(parseSupervisor('', '/d/sup/s1.sock'), undefined)
})

test('a session is kept with the app\'s entry it was started for, at whatever address that is now: another entry that lists the same address does not take it over', { skip }, async () => {
  const root = fresh()
  const mine = daemon(root, [A], 'mine')
  const pid = await session(mine, 's9', root)
  mine.ex.detachAll()
  createSpawnRegistry(root, { bootId: 'c' }).compact()
  assert.equal(createSpawnRegistry(root, { bootId: 'c2' }).open()[0]?.bid, 'mine')
  const old = daemon(root, [B, A], 'old')
  await old.ex.adopted
  assert.deepEqual(old.ex.liveSpawns(), [])
  const moved = daemon(root, ['http://100.99.2.59:4000'], 'mine')
  await moved.ex.adopted
  assert.deepEqual(moved.ex.liveSpawns(), ['s9'])
  moved.ex.detachAll()
  await old.host.sweep((r) => r.bid !== 'mine')
  await until(() => !alive(pid))
})

test('a session goes by the server\'s addresses when the entry it was started for is no more (a list lost and paired again)', { skip }, async () => {
  const root = fresh()
  const mine = daemon(root, [A], 'lost')
  const pid = await session(mine, 's10', root)
  mine.ex.detachAll()
  const again = daemon(root, [B, A], 'new', (bid) => (bid === 'lost' ? undefined : bid))
  await again.ex.adopted
  assert.deepEqual(again.ex.liveSpawns(), ['s10'])
  again.ex.stop()
  await until(() => !alive(pid))
})

const parent = (pid: number) => Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }))

test('a supervisor that is slow to answer is not gone: its session is taken over once it does, and kept on record when it does not', { skip }, async () => {
  const root = fresh()
  const one = daemon(root, [A])
  const pid = await session(one, 'slow', root), sup = parent(pid)
  one.ex.detachAll()
  await new Promise((r) => setTimeout(r, 50))
  process.kill(sup, 'SIGSTOP')
  try {
    const gaveUp = daemon(root, [A], undefined, undefined, 100)
    await gaveUp.ex.adopted
    assert.deepEqual(gaveUp.ex.liveSpawns(), [])
    assert.ok(alive(pid) && existsSync(join(root, 'sup', 'slow.sock')))
    assert.deepEqual(createSpawnRegistry(root, { bootId: 'k' }).open().map((r) => r.id), ['slow'])
    setTimeout(() => process.kill(sup, 'SIGCONT'), 2500)
    const next = daemon(root, [A])
    await next.ex.adopted
    assert.deepEqual(next.ex.liveSpawns(), ['slow'])
    next.ex.stop()
    await until(() => !alive(pid))
  } finally { try { process.kill(sup, 'SIGCONT') } catch { /* gone */ } }
})

test('sweep also ends a session whose supervisor does not answer; one it is about to end is not taken over meanwhile', { skip }, async () => {
  const root = fresh()
  const one = daemon(root, [A])
  const stuck = await session(one, 'stuck', root), second = await session(one, 'second', root), sup = parent(stuck)
  one.ex.detachAll()
  await new Promise((r) => setTimeout(r, 50))
  process.kill(sup, 'SIGSTOP')
  const next = daemon(root, [B])
  const swept = next.host.sweep(() => false)
  assert.deepEqual(await next.host.adopt([A]), [])
  await swept
  await until(() => !alive(stuck) && !alive(sup) && !alive(second))
  assert.deepEqual(createSpawnRegistry(root, { bootId: 'w' }).open(), [])
})

test('a supervisor that starts too late is stopped when the start is given up, and never runs the command', { skip }, async () => {
  const root = fresh(), slow = join(root, 'slow.cjs'), ran = join(root, 'ran')
  writeFileSync(slow, `if (process.execArgv.join(' ').includes('cfg.sock') || process.argv.join(' ').includes('.cfg')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500)`)
  const d = daemon(root, [A]), had = process.env.NODE_OPTIONS
  d.reg.intent('late')
  process.env.NODE_OPTIONS = `--require ${slow}`
  try {
    await assert.rejects(createSupervisorHost(root, d.reg, undefined, undefined, { upMs: 1000 }).launch('late', A, { command: '/bin/sh', args: ['-c', `echo x > '${ran}'; exec cat`], cwd: root, env: { PATH: '/bin:/usr/bin' } }), /did not start/)
  } finally { if (had === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = had }
  await new Promise((r) => setTimeout(r, 2500))
  assert.ok(!existsSync(ran))
  assert.deepEqual(readdirSync(join(root, 'sup')), [], 'its config held the environment')
  assert.equal(execFileSync('ps', ['-axww', '-o', 'command='], { encoding: 'utf8' }).includes(join(root, 'sup')), false)
})

test('without ps, a session whose supervisor is gone is dropped at once: nothing waits for it at every start', { skip }, async () => {
  const root = fresh(), PATH = process.env.PATH
  const one = daemon(root, [A])
  const pid = await session(one, 'dead', root), sup = parent(pid)
  one.ex.detachAll()
  for (const p of [-pid, sup]) process.kill(p, 'SIGKILL')
  await until(() => !alive(sup) && !alive(pid))
  process.env.PATH = root
  try {
    const next = daemon(root, [A]), t0 = Date.now()
    await next.ex.adopted
    assert.ok(Date.now() - t0 < 5000)
    assert.deepEqual(next.reg.open(), [])
  } finally { process.env.PATH = PATH }
})
