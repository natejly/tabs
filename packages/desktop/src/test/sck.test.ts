import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { ChildProcess } from 'node:child_process'
import { createRecordingGuard, createSck, STOPPED } from '../main/sck'

class Fake extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  signals: string[] = []
  exitOn: string | null = 'SIGTERM'
  kill(sig: string) { this.signals.push(sig); if (sig === this.exitOn || sig === 'SIGKILL') setImmediate(() => this.emit('exit', null, sig)); return true }
}
const setup = (o: { timeout?: number } = {}) => {
  const fake = new Fake()
  const frames: { sampleRate: number; pcm: Buffer }[] = []
  const errors: string[] = []
  let spawned = 0
  const sck = createSck({ spawn: () => (spawned++, fake as unknown as ChildProcess), binary: async () => '/bin/x', onFrame: (f) => frames.push(f), onError: (m) => errors.push(m), readyTimeoutMs: o.timeout, killAfterMs: 20 })
  return { fake, sck, frames, errors, spawned: () => spawned }
}
const tick = () => new Promise((r) => setImmediate(r))

test('start resolves on READY and frames reach the callback at 48k', async () => {
  const { fake, sck, frames } = setup()
  const p = sck.start()
  await tick()
  fake.stderr.emit('data', Buffer.from('READY\n'))
  await p
  fake.stdout.emit('data', Buffer.from([2, 0, 0, 0, 5, 6]))
  assert.equal(frames[0]!.sampleRate, 48000)
  assert.deepEqual([...frames[0]!.pcm], [5, 6])
})

test('start rejects with the ERR sentence', async () => {
  const { fake, sck } = setup()
  const p = sck.start()
  await tick()
  fake.stderr.emit('data', Buffer.from('ERR Screen Recording permission is needed.\n'))
  fake.emit('exit', 1)
  await assert.rejects(p, /Screen Recording permission is needed\./)
  assert.equal(sck.running(), false)
})

test('early exit without ERR rejects with the generic sentence', async () => {
  const { fake, sck } = setup()
  const p = sck.start()
  await tick()
  fake.emit('exit', 1)
  await assert.rejects(p, new RegExp(STOPPED))
})

test('times out and kills the helper', async () => {
  const { fake, sck } = setup({ timeout: 20 })
  await assert.rejects(sck.start(), /did not start/)
  await tick()
  assert.ok(fake.signals.includes('SIGTERM'))
})

test('second start while running is refused', async () => {
  const { fake, sck, spawned } = setup()
  const p = sck.start()
  await tick()
  fake.stderr.emit('data', Buffer.from('READY\n'))
  await p
  await assert.rejects(sck.start(), /already running/)
  assert.equal(spawned(), 1)
})

test('stop sends SIGTERM, then SIGKILL if it hangs', async () => {
  const { fake, sck } = setup()
  fake.exitOn = null
  const p = sck.start()
  await tick()
  fake.stderr.emit('data', Buffer.from('READY\n'))
  await p
  await sck.stop()
  assert.deepEqual(fake.signals, ['SIGTERM', 'SIGKILL'])
  assert.equal(sck.running(), false)
})

test('unexpected exit after READY reports through onError', async () => {
  const { fake, sck, errors } = setup()
  const p = sck.start()
  await tick()
  fake.stderr.emit('data', Buffer.from('READY\n'))
  await p
  fake.emit('exit', 1)
  assert.deepEqual(errors, [STOPPED])
})

test('recording guard: blocker, keep prevents close, stop releases', async () => {
  const log: string[] = []
  let keep = true
  const g = createRecordingGuard({ block: () => (log.push('block'), 7), unblock: (id) => log.push(`unblock${id}`), ask: async () => keep, stopCapture: () => log.push('stop') })
  assert.equal(await g.onClose(), false)
  g.set(true); g.set(true)
  assert.equal(await g.onClose(), true)
  keep = false
  assert.equal(await g.onClose(), false)
  assert.deepEqual(log, ['block', 'stop', 'unblock7'])
})

test('meetings: a torn (odd-length) PCM frame is dropped, not delivered', async () => {
  const { fake, sck, frames } = setup()
  const p = sck.start()
  await tick()
  fake.stderr.emit('data', Buffer.from('READY\n'))
  await p
  fake.stdout.emit('data', Buffer.from([3, 0, 0, 0, 1, 2, 3, 2, 0, 0, 0, 5, 6]))
  assert.deepEqual(frames.map((f) => [...f.pcm]), [[5, 6]])
})
