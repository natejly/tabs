import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { guardNote, type NoteFailDeps } from '../main/noteFailLogic'

const spy = () => {
  const calls: string[] = []
  const d: NoteFailDeps = { bounce: (k) => { calls.push(`bounce:${k}`) } }
  return { calls, d }
}
type Emitter = EventEmitter & { on(ev: 'failed', f: () => void): EventEmitter }

test('a failed notification falls back to an informational dock bounce', () => {
  const { calls, d } = spy()
  const n = guardNote(new EventEmitter() as Emitter, d, { title: 'Tabs', body: 'Notifications are on.' })
  n.emit('failed', {}, 'not signed')
  assert.deepEqual(calls, ['bounce:informational'])
})

test('a failed approval ping bounces critically so it is never silently lost, and onFail runs first', () => {
  const order: string[] = []
  const d: NoteFailDeps = { bounce: (k) => { order.push(`bounce:${k}`) } }
  const n = guardNote(new EventEmitter() as Emitter, d, { title: 'Bot 05 needs you', body: 'Approve: send email', approval: true }, () => order.push('onFail'))
  n.emit('failed')
  assert.deepEqual(order, ['onFail', 'bounce:critical'])
})

test('a shown notification (no failure) triggers nothing', () => {
  const { calls, d } = spy()
  guardNote(new EventEmitter() as Emitter, d, { title: 'x', body: 'y' })
  assert.deepEqual(calls, [])
})
