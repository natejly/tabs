import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { UcHelloRequest } from '@boathouse/protocol'
import { Bridge } from './bridge.js'
import { FakeClaude, makeCtx } from './testutil.js'

const hello: UcHelloRequest = { label: 'x', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true } }
const mk = (opts: ConstructorParameters<typeof Bridge>[2] = {}) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return { b: new Bridge(ctx.db, ctx.hub, opts), cleanup }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const exec = (id: string) => ({ type: 'exec' as const, requestId: id, kind: 'shell' as const, command: 'x', timeoutSec: 5, authorizedBy: 'standing' as const })

test('an open watch stream alone is not liveness: the daemon must keep polling', () => {
  mock.timers.enable({ apis: ['Date'] })
  const { b, cleanup } = mk()
  try {
    b.hello('m', hello)
    b.watch('m', () => {})
    mock.timers.tick(20_000)
    assert.equal(b.isOnline('m'), true)
    b.poll('m', [], 10) // a poll proves the daemon is alive
    mock.timers.tick(20_000)
    assert.equal(b.isOnline('m'), true)
    mock.timers.tick(20_000) // 40 s of silence behind a "healthy" stream (half-open socket)
    assert.equal(b.isOnline('m'), false)
  } finally { mock.timers.reset(); cleanup() }
})

test('credential TTL slides with authenticated traffic but has an absolute cap', () => {
  mock.timers.enable({ apis: ['Date'] })
  const { b, cleanup } = mk()
  try {
    const cred = b.mintCredential('m', 'x')
    const H = 3600_000
    for (let i = 0; i < 4; i++) { mock.timers.tick(10 * H); assert.ok(b.verify(cred, 'm'), `alive at ${(i + 1) * 10} h`); b.slideCredential('m') }
    const idle = b.mintCredential('idle', 'x')
    mock.timers.tick(13 * H)
    assert.equal(b.verify(idle, 'idle'), false, 'no traffic: expires at 12 h as before')
    // keep polling every 10 h until past 30 days since the mint
    for (let h = 40; h < 30 * 24; h += 10) { mock.timers.tick(10 * H); if (!b.verify(cred, 'm')) break; b.slideCredential('m') }
    mock.timers.tick(10 * H)
    assert.equal(b.verify(cred, 'm'), false, 'absolute 30-day cap')
  } finally { mock.timers.reset(); cleanup() }
})

test('removeMachine forgets an offline computer (credential, row, name, queue) and refuses an online one', async () => {
  const { b, cleanup } = mk({ onlineMs: 100 })
  try {
    const cred = b.mintCredential('old', 'x')
    b.hello('old', hello)
    b.setName('old', 'Sliger')
    assert.equal(b.removeMachine('old'), false, 'online')
    await sleep(150)
    assert.equal(b.removeMachine('old'), true)
    assert.equal(b.machines.get('old'), undefined)
    assert.equal(b.verify(cred, 'old'), false)
    assert.equal(b.nameOf('old'), undefined)
    assert.equal(b.known('old'), false)
  } finally { cleanup() }
})

test('queue: capped (oldest stdin first, kill kept), stale ctl expire after the TTL, kill never expires', async () => {
  const { b, cleanup } = mk({ maxQueue: 6, ctlTtlMs: 80, onlineMs: 60_000 })
  try {
    b.hello('m', hello)
    const p = b.request({ type: 'spawn', requestId: 's1', command: '/x', args: [], cwd: '/', authorizedBy: 'approval' }, { timeoutMs: 1500, machineId: 'm' })
    p.catch(() => {})
    for (let i = 0; i < 20; i++) b.send('m', { type: 'spawn_ctl', requestId: `c${i}`, spawnId: 's1', op: 'stdin', data: 'x' })
    b.send('m', { type: 'spawn_ctl', requestId: 'k', spawnId: 's1', op: 'kill', signal: 'SIGKILL' })
    const first = b.poll('m', [], 100)
    assert.ok(first.length <= 7, `capped, got ${first.length}`)
    assert.ok(first.some((g) => g.frame.type === 'spawn_ctl' && g.frame.op === 'kill'))
    await sleep(120)
    b.send('m', { type: 'spawn_ctl', requestId: 'old-stdin', spawnId: 's1', op: 'stdin', data: 'y' })
    await sleep(120)
    b.send('m', { type: 'spawn_ctl', requestId: 'k2', spawnId: 's1', op: 'kill', signal: 'SIGKILL' })
    const ids = b.poll('m', [], 100).map((g) => (g.frame as { requestId: string }).requestId)
    assert.ok(!ids.includes('old-stdin'), 'expired stdin dropped')
    assert.ok(ids.includes('k2'))
  } finally { cleanup() }
})

test('queued ctl frames of a spawn that already ended are dropped, but a kill is not', () => {
  const { b, cleanup } = mk({ onlineMs: 60_000 })
  try {
    b.hello('m', hello)
    b.request({ type: 'spawn', requestId: 's1', command: '/x', args: [], cwd: '/', authorizedBy: 'approval' }, { timeoutMs: 1500, machineId: 'm' }).catch(() => {})
    b.poll('m', [], 10).forEach((g) => b.poll('m', [g.id], 10))
    b.send('m', { type: 'spawn_ctl', requestId: 'c', spawnId: 's1', op: 'ack', bytes: 5 })
    b.submit('m', [{ type: 'control', requestId: 's1', event: 'exit', exitCode: 0 }]) // the spawn ended
    b.send('m', { type: 'spawn_ctl', requestId: 'k', spawnId: 's1', op: 'kill' })
    const ids = b.poll('m', [], 10).map((g) => (g.frame as { requestId: string }).requestId)
    assert.deepEqual(ids, ['k'])
  } finally { cleanup() }
})

test('a request aborted before pickup is removed from the queue (only the cancel goes out)', () => {
  const { b, cleanup } = mk({ onlineMs: 60_000 })
  try {
    b.hello('m', hello)
    const ac = new AbortController()
    b.request(exec('e1'), { timeoutMs: 1500, machineId: 'm', signal: ac.signal }).catch(() => {})
    ac.abort()
    const types = b.poll('m', [], 10).map((g) => g.frame.type)
    assert.deepEqual(types, ['cancel'])
  } finally { cleanup() }
})

test('a poll response stays under the byte cap but always carries at least one frame', () => {
  const { b, cleanup } = mk({ onlineMs: 60_000, pollBytes: 1000 })
  try {
    b.hello('m', hello)
    for (const id of ['u1', 'u2', 'u3']) b.request({ type: 'upload', requestId: id, path: '/p', contentBase64: 'A'.repeat(600), authorizedBy: 'standing' }, { timeoutMs: 1500, machineId: 'm' }).catch(() => {})
    assert.equal(b.poll('m', [], 20).length, 1)
    const big = mk({ onlineMs: 60_000, pollBytes: 10 }) // even a frame over the cap goes out alone
    big.b.hello('m', hello)
    big.b.request({ type: 'upload', requestId: 'u', path: '/p', contentBase64: 'A'.repeat(5000), authorizedBy: 'standing' }, { timeoutMs: 1500, machineId: 'm' }).catch(() => {})
    assert.equal(big.b.poll('m', [], 20).length, 1)
    big.cleanup()
  } finally { cleanup() }
})
