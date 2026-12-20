import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { SPAWN_MARKER, SPAWNREG_FILE, createSpawnRegistry, reapOrphans, scanEnviron } from './spawnreg.js'
import { parseStat, processIdentity } from './identity.js'

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'bh-spawnreg-')))
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (fn: () => unknown, ms = 5000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 20)) } }
const kids: ChildProcess[] = []
/** A long sleep in its own process group: the stand-in for a child (or for an unrelated process that reused a pid). */
const sleeper = (env: Record<string, string> = {}) => { const c = spawn('sleep', ['120'], { detached: true, stdio: 'ignore', env: { ...process.env, ...env } }); kids.push(c); return c }
after(() => { for (const c of kids) try { process.kill(c.pid!, 'SIGKILL') } catch { /* gone */ } })

test('registry replays intent, pid and tombstone; a torn last line is skipped', () => {
  const root = tmp()
  const r = createSpawnRegistry(root, { bootId: 'b1' })
  r.intent('a', 's-1'); r.spawned('a', 10, 10, 'id-a')
  r.intent('b')
  r.intent('c'); r.spawned('c', 11, 11, 'id-c'); r.exited('c')
  appendFileSync(join(root, SPAWNREG_FILE), '{"k":"p","id":"b","pid":12,"pg') // crash mid-write
  const k = createSpawnRegistry(root, { bootId: 'b2' })
  const open = Object.fromEntries(k.open().map((x) => [x.id, x]))
  assert.deepEqual(Object.keys(open).sort(), ['a', 'b'])
  assert.equal(open.a.pid, 10); assert.equal(open.a.ident, 'id-a'); assert.equal(open.a.sid, 's-1'); assert.equal(open.a.boot, 'b1')
  assert.equal(open.b.pid, undefined, 'the torn pid record never happened')
  k.compact()
  assert.equal(readFileSync(join(root, SPAWNREG_FILE), 'utf8').split('\n').filter(Boolean).length, 3)
  assert.deepEqual(createSpawnRegistry(root, { bootId: 'b3' }).open().map((x) => x.id).sort(), ['a', 'b'])
})

test('processIdentity: stable for a live pid, null for a gone one, comm with parens parses, ps path on macOS', async () => {
  assert.equal(processIdentity(process.pid), processIdentity(process.pid))
  assert.ok(processIdentity(process.pid))
  const c = sleeper(); const pid = c.pid!
  const before = processIdentity(pid)
  assert.ok(before)
  if (process.platform === 'linux') assert.notEqual(before, processIdentity(process.pid)) // lstart is per second on macOS: two processes started in the same second share it
  process.kill(pid, 'SIGKILL'); await until(() => !alive(pid))
  assert.equal(processIdentity(pid), null)
  assert.equal(processIdentity(-1), null)
  const stat = '123 (we ) ird (x) S 1 123 123 0 -1 4194560 1 0 0 0 0 0 0 0 20 0 1 0 98765 1 1 0 0 0\n'
  assert.deepEqual(parseStat(stat)?.slice(0, 3), ['S', '1', '123'])
  const fake = (start: string) => processIdentity(123, { platform: 'linux', readFile: (p) => (p.endsWith('boot_id') ? 'BOOT\n' : stat.replace('98765', start)) })
  assert.equal(fake('98765'), 'linux:BOOT:98765')
  assert.notEqual(fake('98765'), fake('98766'))
  assert.equal(processIdentity(5, { platform: 'darwin', ps: () => 'Mon Jan  1 10:00:00 2026\n' }), 'ps:Mon Jan  1 10:00:00 2026')
  const mac = (lstart: string) => processIdentity(5, { platform: 'darwin', ps: () => lstart + '\n' })
  assert.notEqual(mac('Mon Jan  1 10:00:00 2026'), mac('Mon Jan  1 10:00:01 2026'), 'a pid reused a second later is another process')
  assert.equal(processIdentity(5, { platform: 'darwin', ps: () => { throw new Error('no such process') } }), null)
})

test('reap: a matching orphan group is killed and tombstoned; a reused pid is NEVER signalled', async () => {
  const root = tmp()
  const orphan = sleeper(), reuser = sleeper() // reuser plays the unrelated process that got an old child's pid
  const r = createSpawnRegistry(root, { bootId: 'old' })
  r.intent('orphan'); r.spawned('orphan', orphan.pid!, orphan.pid!, processIdentity(orphan.pid!))
  r.intent('reused'); r.spawned('reused', reuser.pid!, reuser.pid!, 'linux:BOOT:1') // recorded identity differs from what runs under that pid now
  r.intent('gone'); r.spawned('gone', 2 ** 22 - 3, 2 ** 22 - 3, 'x')
  const k = createSpawnRegistry(root, { bootId: 'new' })
  const reaped = await reapOrphans(k, 'new', { graceMs: 500 })
  assert.deepEqual(reaped, ['orphan'])
  await until(() => !alive(orphan.pid!))
  assert.ok(alive(reuser.pid!), 'the unrelated process survives')
  assert.deepEqual(createSpawnRegistry(root, { bootId: 'x' }).open(), [], 'everything is tombstoned')
})

test('reap: a fake identity mismatch at signal time sends nothing', async () => {
  const root = tmp()
  const victim = sleeper()
  const r = createSpawnRegistry(root, { bootId: 'old' })
  r.intent('v'); r.spawned('v', victim.pid!, victim.pid!, processIdentity(victim.pid!))
  const sent: unknown[] = []
  let calls = 0
  // identity matches while planning, then "changes" (the pid was reused in between): the re-check before the signal must stop it
  const reaped = await reapOrphans(createSpawnRegistry(root, { bootId: 'new' }), 'new', { identity: (p) => (++calls === 1 ? processIdentity(p) : 'other'), kill: (...a) => void sent.push(a), graceMs: 100 })
  assert.deepEqual(sent, []); assert.deepEqual(reaped, [])
  assert.ok(alive(victim.pid!))
})

test('reap: an intent with no pid record finds its child by the exact env marker (Linux), and only when it is orphaned', { skip: process.platform !== 'linux' }, async () => {
  const root = tmp()
  const child = sleeper({ [SPAWN_MARKER]: 'int-1' }), near = sleeper({ [SPAWN_MARKER]: 'int-10' }), other = sleeper()
  assert.deepEqual(scanEnviron(`${SPAWN_MARKER}=int-1`).map((p) => p.pid), [child.pid], 'int-10 does not match int-1')
  const r = createSpawnRegistry(root, { bootId: 'old', ownPid: 2 ** 22 - 5 }) // the old daemon's pid: dead
  r.intent('int-1')
  const k = createSpawnRegistry(root, { bootId: 'new' })
  const reaped = await reapOrphans(k, 'new', { graceMs: 500 })
  assert.deepEqual(reaped, ['int-1'])
  await until(() => !alive(child.pid!))
  assert.ok(alive(near.pid!) && alive(other.pid!))
  assert.deepEqual(k.open(), [])
})

test('reap: a marker child whose daemon is still alive is left alone', { skip: process.platform !== 'linux' }, async () => {
  const root = tmp()
  const child = sleeper({ [SPAWN_MARKER]: 'int-2' })
  const r = createSpawnRegistry(root, { bootId: 'old', ownPid: process.pid }) // "old daemon" = this live process, and it is the child's parent
  r.intent('int-2')
  const reaped = await reapOrphans(createSpawnRegistry(root, { bootId: 'new' }), 'new', { graceMs: 100, ownPid: -5 })
  assert.deepEqual(reaped, [])
  assert.ok(alive(child.pid!))
})

test('a supervised spawn is never reaped at boot (it is meant to outlive a daemon) and survives compaction with its socket and server', async () => {
  const root = tmp()
  const c = sleeper({ [SPAWN_MARKER]: 'sup1' }) // carries the env marker, parent gone: exactly what an orphan scan would kill
  const r = createSpawnRegistry(root, { bootId: 'b1' })
  r.intent('sup1'); r.supervised('sup1', '/x/sup1.sock', 'http://srv'); 
  const k = createSpawnRegistry(root, { bootId: 'b2' })
  assert.deepEqual(await reapOrphans(k, 'b2', { graceMs: 50 }), [])
  assert.ok(alive(c.pid!), 'untouched')
  k.compact()
  const again = createSpawnRegistry(root, { bootId: 'b3' }).open().find((x) => x.id === 'sup1')!
  assert.deepEqual([again.sock, again.srv], ['/x/sup1.sock', 'http://srv'])
})
