import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitFoot, footSlots } from '../renderer/src/lib/railFoot.ts'

const IDS = ['new', 'library', 'search', 'settings', 'link:prs', 'link:usage', 'update', 'plugins']
const DROP = ['plugins', 'update', 'link:usage', 'link:prs', 'library', 'new']

test('footSlots counts 44 px tiles with 4 px gaps', () => {
  assert.equal(footSlots(44), 1)
  assert.equal(footSlots(92), 2)
  assert.equal(footSlots(91), 1)
  assert.equal(footSlots(-30), 0)
})

test('everything stays when the window is tall', () => {
  const r = fitFoot(IDS, DROP, Infinity, 1)
  assert.deepEqual(r.shown, IDS)
  assert.deepEqual(r.more, [])
})

test('plugin items leave first, then Update, then the links; the More tile takes a slot itself', () => {
  // 8 items + the bell = 9 slots; 8 slots: plugins leave and More takes their slot, so Update leaves too
  const r = fitFoot(IDS, DROP, 8, 1)
  assert.deepEqual(r.more, ['plugins', 'update'])
  assert.equal(r.shown.length + 1 + 1, 8)
})

test('Search and Settings never leave, whatever the height', () => {
  for (let slots = 0; slots < 10; slots++) {
    const r = fitFoot(IDS, DROP, slots, 1)
    assert.ok(r.shown.includes('search') && r.shown.includes('settings'), `slots ${slots}`)
  }
})

test('at the minimum window (4 slots: Search, Settings, the bell, More) everything else is in More', () => {
  const r = fitFoot(IDS, DROP, 4, 1)
  assert.deepEqual(r.shown, ['search', 'settings'])
  assert.deepEqual(r.more, DROP)
})

test('without a glass + the order of the rest is kept', () => {
  const r = fitFoot(IDS.filter((i) => i !== 'new'), DROP, 6, 1)
  assert.deepEqual(r.shown, ['library', 'search', 'settings', 'link:prs'])
  assert.deepEqual(r.more, ['plugins', 'update', 'link:usage'])
})
