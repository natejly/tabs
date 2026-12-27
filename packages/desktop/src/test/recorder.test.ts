import assert from 'node:assert/strict'
import { mock, test } from 'node:test'

// The recorder's order of events on the way out: the shell hides the window on setRecording(false), so that must come after the last track. No real capture.
const log: string[] = []
let ended = false
const api = {
  meetingsSetup: async () => ({ transcriber: { ready: true }, providers: [], resolved: 'mic' }),
  meetingStart: async () => ({ id: 'm1', agentId: 'a', title: 'M', state: 'recording', startedAt: 0, notes: '', tracks: { me: true, them: 'none' } }),
  meetingPrefs: async () => null,
  meetingChunk: async () => { log.push('chunk') },
  meetingNotes: async () => {},
  meetingEnd: async () => { ended = true; log.push('end') },
  meeting: async () => ({ id: 'm1', agentId: 'a', title: 'M', state: 'ended', fileId: 'f' }),
}
mock.module(new URL('../renderer/src/api.ts', import.meta.url).href, { namedExports: { api, errText: String } })
/** The last chunk of a pause or a stop is ready only when this runs. */
let flush: (() => void)[] = []
class FakeRecorder {
  state = 'inactive'
  ondataavailable?: (e: { data: Blob }) => void
  onstop?: () => void
  start() { this.state = 'recording' }
  stop() { this.state = 'inactive'; flush.push(() => { this.ondataavailable?.({ data: new Blob(['x']) }); this.onstop?.() }) }
}
class FakeAudio {
  createAnalyser() { return { fftSize: 0, getFloatTimeDomainData(b: Float32Array) { b.fill(0.5) } } }
  createMediaStreamSource() { return { connect() {} } }
  async close() {}
}
const mic = { getTracks: () => [{ stop: () => log.push('mic off') }] }
Object.assign(globalThis, {
  MediaRecorder: FakeRecorder, AudioContext: FakeAudio,
  window: { desktop: { meetings: { sck: { available: async () => false }, setRecording: async (on: boolean) => { log.push(`recording ${on}`) } } } },
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform: 'Linux', mediaDevices: { getUserMedia: async () => mic } } })
const later = globalThis.setTimeout
let quick = false // the recorder's own limits (seconds) pass 100 times faster
globalThis.setTimeout = ((f: () => void, ms = 0) => { const t = later(f, quick && ms >= 1000 ? ms / 100 : ms); if (!quick && ms >= 10_000) t.unref(); return t }) as typeof setTimeout // stop()'s 15 s limit must not hold the run open
const { recorder } = await import('../renderer/src/plugins/meetings/lib/recorder')

const turn = () => new Promise((r) => setImmediate(r))
const settle = async () => { for (let i = 0; i < 10; i++) await turn() }
const release = () => { const f = flush; flush = []; f.forEach((x) => x()) }
const begin = async () => { log.length = 0; flush = []; ended = false; await recorder.start({ consented: true, providerPick: 'mic' }); await new Promise((r) => setTimeout(r, 150)) /* one loudness sample, or the audio counts as silent */ }

test('stop: the microphone is off before the shell hears it, and the last audio and the end still go out', async () => {
  await begin()
  const done = recorder.stop()
  await settle()
  assert.deepEqual(log, ['recording true'], 'nothing is reported while the last audio is still being cut')
  release()
  await done
  assert.deepEqual([...log].sort(), ['chunk', 'end', 'mic off', 'recording false', 'recording true'])
  assert.ok(log.indexOf('mic off') < log.indexOf('recording false'), log.join())
  assert.equal(ended, true)
  assert.equal(recorder.getSnapshot().phase, 'idle')
})

test('a stop during a pause that is still finishing: the pause does not report the microphone as off', async () => {
  await begin()
  const paused = recorder.pause()
  const done = recorder.stop()
  await settle()
  release()
  await Promise.all([paused, done])
  assert.equal(log.filter((l) => l === 'recording false').length, 1, log.join())
  assert.ok(log.indexOf('mic off') < log.indexOf('recording false'), log.join())
})

test('an encoder that hangs does not keep the microphone on, and audio that comes late is still sent', async () => {
  await begin()
  quick = true
  try {
    const done = recorder.stop()
    await new Promise((r) => later(r, 60))
    assert.deepEqual(log, ['recording true', 'mic off', 'recording false'])
    release()
    await done
    assert.deepEqual(log.slice(3), ['chunk', 'end'])
  } finally { quick = false }
})

test('an encoder that never answers: the meeting still ends, and the lost audio is reported', async () => {
  await begin()
  quick = true
  const lost: boolean[] = []
  const off = recorder.subscribe(() => { lost.push(recorder.getSnapshot().lostAudio) })
  try {
    await Promise.race([recorder.stop(), new Promise((r) => later(r, 1000))])
    assert.deepEqual(log, ['recording true', 'mic off', 'recording false', 'end'])
    assert.ok(lost.includes(true))
    assert.equal(recorder.getSnapshot().phase, 'idle')
  } finally { quick = false; off() }
})

test('a pause that hangs: End meeting still turns the microphone off', async () => {
  await begin()
  quick = true
  try {
    void recorder.pause()
    await Promise.race([recorder.stop(), new Promise((r) => later(r, 1000))])
    assert.deepEqual(log, ['recording true', 'mic off', 'recording false', 'end'])
  } finally { quick = false }
})

test('a pause tells the shell that the microphone is still on', async () => {
  await begin()
  const paused = recorder.pause()
  await settle()
  release()
  await paused
  assert.deepEqual(log.filter((l) => l.startsWith('recording')), ['recording true', 'recording paused'])
  recorder.resume()
  const done = recorder.stop()
  await settle()
  release()
  await done
  assert.deepEqual(log.filter((l) => /^recording|^mic/.test(l)), ['recording true', 'recording paused', 'recording true', 'mic off', 'recording false'])
})
