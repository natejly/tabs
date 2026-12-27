import assert from 'node:assert/strict'
import test from 'node:test'
import { flashRow } from '../renderer/src/lib/reveal'

const row = () => {
  const cls = new Set<string>()
  return { cls, el: { classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c) }, offsetWidth: 0 } as unknown as HTMLElement }
}

test('flashRow: jumping to the same row again gives it a full mark, not the rest of the first one', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { cls, el } = row()
  flashRow(el)
  t.mock.timers.tick(1000)
  flashRow(el)
  t.mock.timers.tick(2100)
  assert.ok(cls.has('entry-flash'), '2.1s after the second jump it is still marked')
  t.mock.timers.tick(200)
  assert.equal(cls.size, 0)
})

test('flashRow: rows are timed apart, and a caller picks its own mark and length', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const a = row(), b = row()
  flashRow(a.el)
  flashRow(b.el, 'msg-flash', 1200)
  t.mock.timers.tick(1300)
  assert.deepEqual([...a.cls], ['entry-flash'])
  assert.equal(b.cls.size, 0)
})

test('flashRow: a second kind of mark on the same row replaces the first, and neither stays', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [one, two] of [['entry-flash', 'msg-flash'], ['msg-flash', 'entry-flash']] as const) {
    const { cls, el } = row()
    flashRow(el, one, 2200)
    t.mock.timers.tick(1000)
    flashRow(el, two, 1200)
    assert.deepEqual([...cls], [two])
    t.mock.timers.tick(1100)
    assert.deepEqual([...cls], [two], 'the first timer does not cut it short')
    t.mock.timers.tick(5000)
    assert.equal(cls.size, 0)
  }
})
