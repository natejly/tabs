import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppleSttEvent } from '@boathouse/protocol'
import { createAppleStt } from './appleStt'

function io(ok = true) {
  let cb: ((e: AppleSttEvent) => void) | null = null
  const sent: string[] = []
  return { sent, emit: (e: AppleSttEvent) => cb?.(e), io: { open: async () => ok, send: (k: 'S' | 'A' | 'C' | 'D') => { sent.push(k) }, close: () => {}, on: (f: (e: AppleSttEvent) => void) => { cb = f; return () => { cb = null } } } }
}
const frame = new Float32Array(1600)

test('apple stt streams a turn and resolves the final', async () => {
  const t = io(); const s = createAppleStt({ io: t.io, sampleRate: 16000 })
  t.emit({ t: 'ready' }); assert.equal(s.up, true)
  s.push(frame); s.start(); s.push(frame)
  t.emit({ t: 'partial', text: 'hello' }); assert.equal(s.text, 'hello')
  const p = s.commit(); t.emit({ t: 'final', text: ' hello there ' })
  assert.equal(await p, 'hello there')
  assert.deepEqual(t.sent, ['S', 'A', 'A', 'C'])
})
test('apple stt goes down when the helper exits', async () => {
  const t = io(); let why = ''; const s = createAppleStt({ io: t.io, sampleRate: 16000, onFailed: (w) => { why = w } })
  t.emit({ t: 'ready' }); t.emit({ t: 'exit' })
  assert.equal(s.up, false); assert.equal(why, 'helper exited')
  await assert.rejects(s.commit())
})
test('apple stt fails when the helper cannot open', async () => {
  const t = io(false); let why = ''; createAppleStt({ io: t.io, sampleRate: 16000, onFailed: (w) => { why = w } })
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(why, 'unavailable')
})
