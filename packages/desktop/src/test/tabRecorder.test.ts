import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REC_MAX_BYTES } from '../shared/recording'

// A recording that stops by itself says what stopped it: the owner is told to free disk space only when that is the reason.

class FakeRecorder {
  static last: FakeRecorder
  static isTypeSupported = () => true
  state = 'inactive'
  ondataavailable?: (e: { data: { size: number; arrayBuffer(): Promise<ArrayBuffer> } }) => void
  onstop?: () => void
  constructor() { FakeRecorder.last = this }
  start() { this.state = 'recording' }
  stop() { this.state = 'inactive'; queueMicrotask(() => this.onstop?.()) }
  piece(size: number) { this.ondataavailable?.({ data: { size, arrayBuffer: async () => new ArrayBuffer(1) } }) }
}
let room = true
const drawing: unknown = new Proxy(() => {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : drawing), set: () => true, apply: () => drawing })
Object.assign(globalThis, {
  MediaRecorder: FakeRecorder,
  document: { createElement: () => ({ getContext: () => drawing, captureStream: () => ({}) }) },
  window: { desktop: { web: {
    recBegin: async () => ({ w: 800, h: 600 }), recFrame: async () => null, recEnd: async () => {},
    recWrite: async () => room, recSave: async () => '/r/recording.webm',
  } } },
})
const settle = () => new Promise((r) => setTimeout(r, 20))

const record = async (then: (r: FakeRecorder) => Promise<void> | void) => {
  const { isRecording, startRecording, stopRecording } = await import('../renderer/src/lib/tabRecorder')
  room = true
  assert.deepEqual(await startRecording(1, { fps: 30, overlays: false }), { ok: true })
  FakeRecorder.last.piece(1000)
  await settle()
  await then(FakeRecorder.last)
  await settle()
  assert.equal(isRecording(1), true, 'until its file was asked for')
  const r = await stopRecording(1)
  assert.deepEqual([isRecording(1), await stopRecording(1)], [false, { ok: false, error: 'This tab is not being recorded' }])
  assert.ok(r.ok)
  return { path: r.path, truncated: r.truncated, why: r.why }
}

test('a recording that stopped by itself is still handed over, with what stopped it', async () => {
  assert.deepEqual(await record(() => {}), { path: '/r/recording.webm', truncated: false, why: undefined })
  assert.deepEqual(await record((r) => { room = false; r.piece(1000) }), { path: '/r/recording.webm', truncated: true, why: 'disk' })
  assert.equal(FakeRecorder.last.state, 'inactive')
  assert.deepEqual(await record(async (r) => { r.piece(REC_MAX_BYTES * 0.96); await settle(); r.piece(10) }), { path: '/r/recording.webm', truncated: true, why: 'size' })
})
