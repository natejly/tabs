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

test('stop while the helper is still being built: that start ends at once and nothing is spawned; the next start works', async () => {
  const fake = new Fake()
  let built!: (bin: string) => void, spawned = 0
  const compile = new Promise<string>((r) => { built = r })
  const sck = createSck({ spawn: () => (spawned++, fake as unknown as ChildProcess), binary: () => compile, onFrame: () => {}, onError: () => {} })
  const p = sck.start()
  assert.equal(sck.running(), true, 'a second start would be refused')
  const refused = assert.rejects(p, /stopped/)
  await sck.stop()
  assert.equal(sck.running(), false)
  const again = sck.start()
  await refused
  assert.equal(sck.running(), true, 'the old start does not undo the new one')
  built('/bin/x')
  await tick()
  assert.equal(spawned, 1)
  fake.stderr.emit('data', Buffer.from('READY\n'))
  await again
  await sck.stop()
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

type G = ReturnType<typeof createRecordingGuard<string, string>>
/** `onStop` is what the recorder does when it is told to stop. */
const guarded = (o: { keep?: boolean; confirmMs?: number; onStop?: (g: G) => unknown; ask?: () => Promise<boolean> } = {}) => {
  const log: string[] = []
  const g: G = createRecordingGuard<string, string>({
    block: () => (log.push('block'), 7), unblock: (id) => log.push(`unblock${id}`),
    ask: async (w, paused) => { log.push(`ask ${w}${paused ? ' (paused)' : ''}`); return o.ask ? o.ask() : o.keep === true },
    stopCapture: async (who) => { log.push(`stop ${who.join('+')}`.trim()); await o.onStop?.(g) },
    failed: async (w) => { log.push(`failed ${w}`) },
    confirmMs: o.confirmMs ?? 1000,
  })
  return { g, log }
}

test('recording guard: not recording asks nothing; Keep recording stops nothing and keeps the window', async () => {
  const { g, log } = guarded({ keep: true })
  assert.equal(await g.onClose('main'), false)
  g.set('main', true); g.set('main', true)
  assert.equal(await g.onClose('main'), true)
  assert.equal(g.holds('main'), true)
  assert.deepEqual(log, ['block', 'ask main'])
})

test('recording guard: Stop and close lets the window go only once the recorder says the microphone is off', async () => {
  let stopped!: () => void
  const told = new Promise<void>((r) => { stopped = r })
  const { g, log } = guarded({ onStop: () => stopped() }) // the helper ends at once; that alone must not count
  g.set('main', true)
  let result: boolean | undefined
  const closing = g.onClose('main').then((keep) => { result = keep })
  await told
  await tick(); await tick()
  assert.equal(result, undefined, 'still waiting for the recorder')
  g.set('main', false)
  await closing
  assert.equal(result, false)
  assert.deepEqual(log, ['block', 'ask main', 'stop main', 'unblock7'])
})

test('recording guard: no answer from the recorder keeps the window open and says so', async () => {
  const { g, log } = guarded({ confirmMs: 20 })
  g.set('main', true)
  assert.equal(await g.onClose('main'), true)
  assert.deepEqual(log, ['block', 'ask main', 'stop main', 'failed main'])
  assert.equal(g.holds('main'), true)
  g.set('main', false) // a late answer is still taken
  assert.equal(await g.onClose('main'), false, 'the next close asks nothing')
})

test('recording guard: a meeting that ended while the question was open closes at once, and the stop still goes out', async () => {
  const x: ReturnType<typeof guarded> = guarded({ ask: async () => { x.g.set('main', false); return false } })
  x.g.set('main', true)
  assert.equal(await x.g.onClose('main'), false)
  assert.deepEqual(x.log, ['block', 'ask main', 'unblock7', 'stop'])
})

test('recording guard: a second close while the question is open shares its answer', async () => {
  let answer!: (keep: boolean) => void
  const { g, log } = guarded({ ask: () => new Promise((r) => { answer = r }), onStop: (x) => x.set('main', false) })
  g.set('main', true)
  const both = [g.onClose('main'), g.onClose('main')]
  await tick()
  answer(false)
  assert.deepEqual(await Promise.all(both), [false, false])
  assert.equal(log.filter((l) => l.startsWith('ask')).length, 1)
})

test('recording guard: a meeting paused while the question was open still holds the microphone, so its release is awaited', async () => {
  const x: ReturnType<typeof guarded> = guarded({ confirmMs: 20, ask: async () => { x.g.set('main', 'paused'); return false } })
  x.g.set('main', true)
  assert.equal(await x.g.onClose('main'), true)
  assert.deepEqual(x.log, ['block', 'ask main', 'unblock7', 'stop main', 'failed main'])
})

test('recording guard: with two microphones a close waits for both, or only for its own page', async () => {
  const { g, log } = guarded({ confirmMs: 20 })
  g.set('main', 'paused'); g.set('chat', true)
  setTimeout(() => g.set('chat', false), 5)
  assert.equal(await g.onClose('chat', 'chat'), false)
  assert.equal(g.holds('main'), true)
  assert.deepEqual(log, ['block', 'ask chat', 'stop chat', 'unblock7'])
  log.length = 0
  g.set('chat', true)
  setTimeout(() => g.set('chat', false), 5)
  assert.equal(await g.onClose('main'), true, 'the main page never let go')
  assert.deepEqual(log, ['block', 'ask main', 'stop main+chat', 'unblock7', 'failed main'])
  g.clear()
  assert.equal(await g.onClose('main'), false)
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
