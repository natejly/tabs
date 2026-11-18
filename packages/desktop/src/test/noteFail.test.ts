import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { guardNote, noteFailed, type NoteFailDeps } from '../main/noteFailLogic'

const spy = () => {
  const calls: string[] = []
  const d: NoteFailDeps = { flash: (t, ms) => (calls.push(`flash:${t}:${ms}`), true), bounce: (k) => { calls.push(`bounce:${k}`) } }
  return { calls, d }
}

test('a failed notification falls back to the notch pill and an informational bounce', () => {
  const { calls, d } = spy()
  const n = guardNote(new EventEmitter() as EventEmitter & { on(ev: 'failed', f: () => void): EventEmitter }, d, { title: 'Boathouse', body: 'Notifications are on.' })
  n.emit('failed', {}, 'not signed')
  assert.deepEqual(calls, ['flash:Boathouse: Notifications are on.:6000', 'bounce:informational'])
})

test('a failed approval ping bounces critically so it is never silently lost, and onFail runs first', () => {
  const { calls, d } = spy()
  const order: string[] = []
  const n = guardNote(new EventEmitter() as EventEmitter & { on(ev: 'failed', f: () => void): EventEmitter }, { ...d, flash: (t, ms) => (order.push('flash'), d.flash(t, ms)) }, { title: 'Bot 05 needs you', body: 'Approve: send email', approval: true }, () => order.push('onFail'))
  n.emit('failed')
  assert.deepEqual(order, ['onFail', 'flash'])
  assert.ok(calls.includes('bounce:critical'))
})

test('a shown notification (no failure) triggers nothing, and long text is cut', () => {
  const { calls, d } = spy()
  guardNote(new EventEmitter() as EventEmitter & { on(ev: 'failed', f: () => void): EventEmitter }, d, { title: 'x', body: 'y' })
  assert.deepEqual(calls, [])
  const long = spy()
  noteFailed(long.d, { title: 'T', body: 'b'.repeat(500) })
  assert.ok(long.calls[0]!.length <= 'flash:'.length + 140 + ':6000'.length)
})
