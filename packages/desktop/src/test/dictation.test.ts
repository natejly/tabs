import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecorder } from '../renderer/src/lib/recorder'
import { insertAtCaret, micHint } from '../renderer/src/lib/micHint'

function rig(opts: { transcribe?: (b: Blob) => Promise<string>; webm?: boolean; data?: boolean } = {}) {
  let t = 0
  const stops: string[] = []
  const timers: Array<{ fn: () => void; ms: number; live: boolean }> = []
  const tracks = [{ stop: () => stops.push('t1') }, { stop: () => stops.push('t2') }]
  const calls: Blob[] = []
  let mimeUsed = ''
  class FakeMR {
    static isTypeSupported = () => opts.webm !== false
    mimeType = ''
    ondataavailable: ((e: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null
    constructor(_s: unknown, o?: { mimeType?: string }) { mimeUsed = o?.mimeType ?? ''; this.mimeType = mimeUsed }
    start() {}
    stop() { if (opts.data !== false) this.ondataavailable?.({ data: new Blob(['abc']) }); this.onstop?.() }
  }
  const texts: string[] = []
  const errors: string[] = []
  const states: string[] = []
  const r = createRecorder({
    getStream: async () => ({ getTracks: () => tracks }) as unknown as MediaStream,
    MediaRecorderCtor: FakeMR as never,
    now: () => t,
    transcribe: opts.transcribe ?? (async (b) => { calls.push(b); return 'hello' }),
    onText: (x) => texts.push(x), onError: (e) => errors.push(e.message), onChange: (s) => states.push(s),
    setTimeoutFn: (fn, ms) => { const h = { fn, ms, live: true }; timers.push(h); return () => { h.live = false } },
  })
  return { r, advance: (n: number) => { t += n }, stops, timers, calls, texts, errors, states, mime: () => mimeUsed }
}
const tick = () => new Promise((res) => setImmediate(res))

test('recorder: tap toggles, second press stops and transcribes', async () => {
  const h = rig()
  h.r.pointerDown(); await tick(); h.advance(100); h.r.pointerUp()
  assert.equal(h.r.state, 'recording')
  h.r.pointerDown(); await tick(); h.r.pointerUp(); await tick()
  assert.deepEqual(h.texts, ['hello'])
  assert.equal(h.r.state, 'idle')
  assert.equal(h.mime(), 'audio/webm;codecs=opus')
})

test('recorder: hold over 350ms stops on release', async () => {
  const h = rig()
  h.r.pointerDown(); await tick(); h.advance(400); h.r.pointerUp(); await tick()
  assert.deepEqual(h.texts, ['hello'])
})

test('recorder: falls back to audio/mp4', async () => {
  const h = rig({ webm: false })
  await h.r.start()
  assert.equal(h.mime(), 'audio/mp4')
})

test('recorder: 120s cap auto-stops and transcribes', async () => {
  const h = rig()
  await h.r.start()
  const cap = h.timers.find((x) => x.ms === 120_000)!
  assert.ok(cap)
  cap.fn(); await tick()
  assert.deepEqual(h.texts, ['hello'])
  assert.equal(h.r.state, 'idle')
})

test('recorder: cancel stops all tracks and never calls the API', async () => {
  const h = rig()
  await h.r.start()
  h.r.cancel(); await tick()
  assert.deepEqual(h.stops.sort(), ['t1', 't2'])
  assert.equal(h.calls.length, 0)
  assert.equal(h.r.state, 'idle')
  assert.deepEqual(h.texts, [])
})

test('recorder: dispose while recording releases tracks', async () => {
  const h = rig()
  await h.r.start()
  h.r.dispose()
  assert.equal(h.stops.length, 2)
  assert.equal(h.r.state, 'idle')
})

test('recorder: second start while recording is ignored', async () => {
  const h = rig()
  await Promise.all([h.r.start(), h.r.start()])
  await h.r.start()
  assert.equal(h.states.filter((s) => s === 'recording').length, 1)
})

test('recorder: transcript error surfaces and returns to idle', async () => {
  const h = rig({ transcribe: async () => { throw new Error('boom') } })
  await h.r.start()
  assert.equal(await h.r.stop(), '')
  assert.deepEqual(h.errors, ['boom'])
  assert.equal(h.r.state, 'idle')
})

test('micHint copy and priority', () => {
  const ok = { available: true }
  assert.equal(micHint({ dictation: ok, mic: 'granted' }), null)
  assert.match(micHint({ dictation: { available: false, reason: 'no_key' }, mic: 'denied' })!.text, /OpenAI key/)
  assert.deepEqual(micHint({ dictation: ok, mic: 'denied' }), { text: 'Microphone is off for Boathouse', action: 'open-settings' })
  assert.equal(micHint({ dictation: ok, mic: 'restricted' })!.action, undefined)
  assert.equal(micHint({ dictation: ok, mic: 'not-determined' })!.action, 'ask')
})

test('insertAtCaret adds a leading space only when needed', () => {
  assert.deepEqual(insertAtCaret('', 0, 0, 'hi'), { value: 'hi', caret: 2 })
  assert.deepEqual(insertAtCaret('hey', 3, 3, 'there'), { value: 'hey there', caret: 9 })
  assert.deepEqual(insertAtCaret('hey ', 4, 4, 'there'), { value: 'hey there', caret: 9 })
  assert.deepEqual(insertAtCaret('a XX b', 2, 4, 'yo'), { value: 'a yo b', caret: 4 })
})
