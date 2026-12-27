import assert from 'node:assert/strict'
import test from 'node:test'
import { cleanNtp, gridStep, readNtp, togglePart, writeNtp } from '../renderer/src/lib/ntpPrefs'

test('what the page shows: a part switches off and on; damaged storage shows everything', () => {
  assert.deepEqual(togglePart({ off: [] }, 'library'), { off: ['library'] })
  assert.deepEqual(togglePart({ off: ['library', 'servers'] }, 'library'), { off: ['servers'] })
  for (const bad of ['nope', null, { off: 'library' }]) assert.deepEqual(cleanNtp(bad), { off: [] })
  assert.deepEqual(cleanNtp({ off: ['sites', 'library', 'x'] }), { off: ['library'] })
})

test('a change keeps the site shortcuts an earlier version stored', () => {
  const kept = new Map([['boathouse.ntp', JSON.stringify({ mine: [{ title: 'A', url: 'https://a.test/' }], hidden: [], off: ['sites'] })]])
  const g = globalThis as { localStorage?: unknown }, was = g.localStorage
  g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }
  try {
    writeNtp(togglePart(readNtp(), 'servers'))
    assert.deepEqual(JSON.parse(kept.get('boathouse.ntp')!), { mine: [{ title: 'A', url: 'https://a.test/' }], hidden: [], off: ['servers'] })
  } finally { g.localStorage = was }
})

test('arrows move over the tile grid by place, not by order', () => {
  const at = (x: number, y: number) => ({ x, y, w: 100, h: 100 })
  const five = [at(0, 0), at(100, 0), at(200, 0), at(50, 120), at(150, 120)] // three, then two centred under them
  assert.equal(gridStep(five, -1, 'down'), 0)
  assert.equal(gridStep(five, 2, 'down'), 4)
  assert.equal(gridStep(five, 3, 'up'), 0)
  assert.equal(gridStep(five, 4, 'down'), 4)
  assert.equal(gridStep(five, 0, 'left'), 0)
  assert.equal(gridStep(five, 1, 'right'), 2)
})
