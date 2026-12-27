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
globalThis.setTimeout = ((f: () => void, ms?: number) => { const t = later(f, ms); if ((ms ?? 0) >= 10_000) t.unref(); return t }) as typeof setTimeout // stop()'s 15 s limit must not hold the run open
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
