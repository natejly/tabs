import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeProfile, choosePlacement, DEFAULT_PLACEMENT, placementProblem, type CodePlacement, type PlacementProfile } from './codePlacement.js'

const prof = (o: Partial<PlacementProfile> = {}): PlacementProfile => ({ id: 'p', name: 'P', pick: 'order', computers: [{ id: 'a', max: 2 }, { id: 'b' }], ...o })
const idle = { cpu: 0.05, memFreePct: 80 }

test('in order: the first computer is filled to its limit before the next is used, however idle that one is', () => {
  const at = (n: number) => choosePlacement(prof(), [{ id: 'b', running: 0, load: idle }, { id: 'a', running: n, load: { cpu: 0.8, memFreePct: 20 } }]).id
  assert.deepEqual([at(0), at(1), at(2)], ['a', 'a', 'b'])
})
test('an overloaded computer is passed over, unless all are', () => {
  const hot = { cpu: 0.99, memFreePct: 50 }
  assert.equal(choosePlacement(prof(), [{ id: 'a', running: 0, load: hot }, { id: 'b', running: 0, load: idle }]).id, 'b')
  assert.equal(choosePlacement(prof(), [{ id: 'a', running: 0, load: hot }, { id: 'b', running: 0, load: hot }]).id, 'a')
})
test('never means never, and full is told apart from none', () => {
  assert.deepEqual(choosePlacement(prof({ computers: [{ id: 'a', never: true }] }), [{ id: 'a', running: 0 }]), {})
  assert.deepEqual(choosePlacement(prof({ computers: [{ id: 'a', max: 1 }] }), [{ id: 'a', running: 1 }]), { full: true })
  assert.equal(choosePlacement(prof(), [{ id: 'new', running: 9 }]).id, 'new') // not listed: last, no limit
})
test('spread: the least busy, and a burst does not all go to one', () => {
  const run = { a: 0, b: 0 }, p = prof({ pick: 'spread', computers: [] })
  for (let i = 0; i < 6; i++) run[choosePlacement(p, [{ id: 'a', running: run.a, load: idle }, { id: 'b', running: run.b, load: idle }]).id as 'a' | 'b']++
  assert.deepEqual(run, { a: 3, b: 3 })
})
test('profiles: a picked one wins, else the hours, across midnight too', () => {
  const p: CodePlacement = { on: true, active: 'auto', profiles: [prof({ id: 'day' }), prof({ id: 'night', hours: { days: [1], from: '22:00', to: '06:00' } })] }
  const mon = (h: number, d = 4) => activeProfile(p, new Date(2027, 0, d, h)).id // 4 January 2027 is a Monday
  assert.deepEqual([mon(12), mon(23), mon(3, 5), mon(7, 5), mon(3)], ['day', 'night', 'night', 'day', 'day'])
  assert.equal(activeProfile({ ...p, active: 'night' }, new Date(2027, 0, 4, 12)).id, 'night')
})
test('a setting that cannot work is refused in plain words', () => {
  assert.equal(placementProblem(DEFAULT_PLACEMENT), undefined)
  assert.match(placementProblem({ on: true, active: 'auto', profiles: [prof({ hours: { days: [1], from: '09:00', to: '17:00' } })] })!, /without hours/)
  assert.match(placementProblem({ on: true, active: 'gone', profiles: [prof()] })!, /no longer exists/)
  assert.match(placementProblem({ on: true, active: 'auto', profiles: [prof({ computers: [{ id: 'a' }, { id: 'a' }] })] })!, /twice/)
})
