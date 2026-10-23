import assert from 'node:assert/strict'
import { test } from 'node:test'
import { insert, leafRects, leaves, MAX_TILES, neighbor, remove, sanitize, setRatio, stacked, zoneAt, type TileNode } from '../renderer/src/lib/tiles'

const L = (bot: string): TileNode => ({ bot })
const two = insert(null, 'a', 'b', 'right')!

test('insert: each zone splits the target; left/top put the new bot first', () => {
  assert.deepEqual(two, { dir: 'row', ratio: 0.5, a: L('a'), b: L('b') })
  assert.deepEqual(leaves(insert(null, 'a', 'b', 'left')), ['b', 'a'])
  assert.deepEqual(insert(null, 'a', 'b', 'top'), { dir: 'col', ratio: 0.5, a: L('b'), b: L('a') })
  assert.deepEqual(insert(null, 'a', 'b', 'bottom'), { dir: 'col', ratio: 0.5, a: L('a'), b: L('b') })
  assert.deepEqual(leaves(insert(two, 'b', 'c', 'bottom')), ['a', 'b', 'c'])
})

test('insert: refuses itself, unknown target and a fifth tile; moves an already tiled bot', () => {
  assert.equal(insert(null, 'a', 'a', 'left'), null)
  assert.equal(insert(two, 'a', 'a', 'left'), two)
  assert.equal(insert(two, 'zz', 'c', 'left'), two)
  let l: TileNode | null = two
  for (const b of ['c', 'd']) l = insert(l, 'a', b, 'right')
  assert.equal(leaves(l).length, MAX_TILES)
  assert.equal(insert(l, 'a', 'e', 'right'), l)
  const moved = insert(l, 'a', 'd', 'top')!
  assert.deepEqual([...leaves(moved)].sort(), ['a', 'b', 'c', 'd'])
  assert.deepEqual(leaves(insert(two, 'a', 'b', 'top')), ['b', 'a']) // two tiles: moving collapses then re-splits
})

test('remove: sibling takes the parent place; one leaf left ends tiling', () => {
  const three = insert(two, 'b', 'c', 'bottom')!
  assert.deepEqual(remove(three, 'c'), two)
  assert.deepEqual(leaves(remove(three, 'a')), ['b', 'c'])
  assert.equal(remove(two, 'a'), null)
  assert.equal(remove(two, 'zz'), two)
})

test('setRatio: by path, clamped', () => {
  assert.equal((setRatio(two, [], 0.3) as { ratio: number }).ratio, 0.3)
  assert.equal((setRatio(two, [], 0) as { ratio: number }).ratio, 0.15)
  assert.equal((setRatio(two, [], 5) as { ratio: number }).ratio, 0.85)
  const three = insert(two, 'b', 'c', 'bottom') as Extract<TileNode, { dir: string }>
  const t = setRatio(three, ['b'], 0.7) as typeof three
  assert.equal((t.b as { ratio: number }).ratio, 0.7)
  assert.equal(t.ratio, 0.5)
})

test('sanitize: drops garbage, unknown and duplicate bots; fewer than two tiles is no layout', () => {
  const known = ['a', 'b', 'c']
  assert.deepEqual(sanitize(JSON.parse(JSON.stringify(two)), known), two)
  for (const bad of [null, 'x', 3, {}, { bot: 'a' }, { dir: 'diag', a: L('a'), b: L('b') }]) assert.equal(sanitize(bad, known), null)
  assert.equal(sanitize(two, ['a']), null)
  assert.deepEqual(leaves(sanitize(insert(two, 'b', 'ghost', 'right'), known)), ['a', 'b'])
  assert.deepEqual(leaves(sanitize({ dir: 'row', ratio: 9, a: L('a'), b: L('a') }, known)), [])
  assert.equal((sanitize({ ...two, ratio: 'nope' }, known) as { ratio: number }).ratio, 0.5)
  const five = ['a', 'b', 'c', 'd', 'e'].map(L).reduce((x, y) => ({ dir: 'row', ratio: 0.5, a: x, b: y }))
  assert.equal(sanitize(five, ['a', 'b', 'c', 'd', 'e']), null) // > MAX_TILES
})

test('zoneAt: nearest edge by normalised distance', () => {
  const r = { x: 100, y: 0, w: 400, h: 200 }
  assert.equal(zoneAt(110, 100, r), 'left')
  assert.equal(zoneAt(490, 100, r), 'right')
  assert.equal(zoneAt(300, 10, r), 'top')
  assert.equal(zoneAt(300, 190, r), 'bottom')
})

test('leafRects / stacked: px rects from ratios; narrow windows stack', () => {
  const l = setRatio(two, [], 0.4)
  assert.deepEqual(leafRects(l, 1000, 600), { a: { x: 0, y: 0, w: 400, h: 600 }, b: { x: 400, y: 0, w: 600, h: 600 } })
  assert.equal(stacked(l, 1000, 600), false)
  assert.equal(stacked(l, 600, 600), true) // 240px tile
  assert.equal(stacked(insert(null, 'a', 'b', 'bottom')!, 800, 380), true) // 190px tall
})

test('neighbor: nearest tile in a direction, null at the edge', () => {
  const g = insert(insert(two, 'a', 'c', 'bottom'), 'b', 'd', 'bottom')! // a/c left column, b/d right column
  const r = leafRects(g, 1000, 800)
  assert.equal(neighbor(r, 'a', 'right'), 'b')
  assert.equal(neighbor(r, 'a', 'bottom'), 'c')
  assert.equal(neighbor(r, 'd', 'left'), 'c')
  assert.equal(neighbor(r, 'd', 'top'), 'b')
  assert.equal(neighbor(r, 'a', 'left'), null)
  assert.equal(neighbor(r, 'a', 'top'), null)
})
