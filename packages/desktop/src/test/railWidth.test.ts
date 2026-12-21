import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RAIL_HIDE_SLACK, clampRail, dragRail, loadRailWidth, railMin, saveRailWidth } from '../renderer/src/lib/railWidth'
import { stashDrop, takeDrop } from '../renderer/src/lib/railDrop'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }

test('dragging clamps, and past the minimum by the slack hides', () => {
  assert.deepEqual(dragRail(300, 40, true), { hide: false, width: 340 })
  assert.equal(dragRail(300, 400, true).width, 480)
  assert.deepEqual(dragRail(300, -90, true), { hide: false, width: 220 })
  assert.equal(dragRail(300, -(300 - railMin(true) + RAIL_HIDE_SLACK + 1), true).hide, true)
  assert.equal(clampRail(10, false), 76)
})

test('width persists per mode and ignores junk', () => {
  const st = mem()
  assert.equal(loadRailWidth(true, st), null)
  saveRailWidth(true, 350, st)
  assert.equal(loadRailWidth(true, st), 350)
  assert.equal(loadRailWidth(false, st), null)
  st.setItem('boathouse.railW.glass', 'wide')
  assert.equal(loadRailWidth(true, st), null)
  saveRailWidth(true, null, st)
  assert.equal(st.getItem('boathouse.railW.glass'), null)
})

test('dropped files wait for their composer once', () => {
  const f = { name: 'a.txt' } as File
  stashDrop('b1', [f])
  assert.equal(takeDrop('b2'), null)
  assert.deepEqual(takeDrop('b1'), [f])
  assert.equal(takeDrop('b1'), null)
})
