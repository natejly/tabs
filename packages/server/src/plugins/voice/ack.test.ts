import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAck, pick } from './ack.js'

let n = 0
function rig(o: { ms?: number; timed?: 'work' | 'lookup' | false; signal?: AbortSignal; agentId?: string } = {}) {
  const said: string[] = []
  let fn: (() => void) | undefined
  const a = createAck({
    agentId: o.agentId ?? `a${++n}`, ms: o.ms ?? 1200, timed: o.timed ?? false, signal: o.signal,
    say: (p) => said.push(p),
    setTimer: (f) => { fn = f; return 1 },
    clearTimer: () => { fn = undefined },
  })
  return { a, said, fire: () => fn?.(), armed: () => !!fn }
}

test('a quick conversational turn never acks', () => {
  const r = rig()
  assert.equal(r.armed(), false)
  r.a.text(); r.a.done()
  assert.deepEqual(r.said, [])
})

test('text before the threshold means no ack', () => {
  const r = rig({ timed: 'work' })
  r.a.text()
  r.fire()
  assert.deepEqual(r.said, [])
})

test('a work turn silent past the threshold acks exactly once', () => {
  const r = rig({ timed: 'work' })
  r.fire(); r.fire(); r.a.tool('work')
  assert.equal(r.said.length, 1)
  assert.match(r.said[0]!, /\S $/)
  assert.ok(r.said[0]!.trim().length >= 12)
})

test('a tool call acks now, and a tool after a timer ack adds nothing', () => {
  const r = rig()
  r.a.tool('lookup')
  assert.equal(r.said.length, 1)
  const t = rig({ timed: 'work' })
  t.fire(); t.a.tool('work')
  assert.equal(t.said.length, 1)
})

test('text then a tool call: no ack', () => {
  const r = rig()
  r.a.text(); r.a.tool('work')
  assert.deepEqual(r.said, [])
})

test('an aborted signal never acks', () => {
  const c = new AbortController()
  const r = rig({ timed: 'work', signal: c.signal })
  c.abort()
  r.fire(); r.a.tool('work')
  assert.deepEqual(r.said, [])
})

test('ms = 0 disables everything', () => {
  const r = rig({ ms: 0, timed: 'work' })
  assert.equal(r.armed(), false)
  r.a.tool('work'); r.a.done()
  assert.deepEqual(r.said, [])
})

test('done clears the timer', () => {
  const r = rig({ timed: 'work' })
  r.a.done()
  assert.equal(r.armed(), false)
})

test('consecutive acks for one agent differ, and every phrase is long enough for a first chunk', () => {
  for (const kind of ['work', 'lookup'] as const) {
    let p = ''
    for (let i = 0; i < 40; i++) {
      const next = pick('vary', kind)
      assert.notEqual(next, p)
      assert.ok(next.length >= 12)
      p = next
    }
  }
})

test('barge disarms the timer but a tool call still acks once', () => {
  const said: string[] = []
  let armed = false
  const a = createAck({ agentId: 'barge1', ms: 1200, timed: 'work', barge: true, say: (p) => said.push(p), setTimer: () => ((armed = true), 1), clearTimer: () => {} })
  assert.equal(armed, false)
  a.tool('work'); a.tool('work')
  assert.equal(said.length, 1)
})
