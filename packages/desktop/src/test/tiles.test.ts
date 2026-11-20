import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { TileClose, TileControls } from '../renderer/src/components/TileClose'
import { withMotion } from '../renderer/src/lib/motion'
import { COMPACT_H, COMPACT_W, gridOf, gridShape, insert, leafRects, leaves, MIN_H, MIN_W, neighbor, openIds, remove, sanitize, setRatio, stacked, zoneAt, type TileNode } from '../renderer/src/lib/tiles'

const L = (bot: string): TileNode => ({ bot })
const two = insert(null, 'a', 'b', 'right')!

test('insert: each zone splits the target; left/top put the new bot first', () => {
  assert.deepEqual(two, { dir: 'row', ratio: 0.5, a: L('a'), b: L('b') })
  assert.deepEqual(leaves(insert(null, 'a', 'b', 'left')), ['b', 'a'])
  assert.deepEqual(insert(null, 'a', 'b', 'top'), { dir: 'col', ratio: 0.5, a: L('b'), b: L('a') })
  assert.deepEqual(insert(null, 'a', 'b', 'bottom'), { dir: 'col', ratio: 0.5, a: L('a'), b: L('b') })
  assert.deepEqual(leaves(insert(two, 'b', 'c', 'bottom')), ['a', 'b', 'c'])
})

test('insert: refuses itself and an unknown target; accepts a 5th and 6th tile; moves an already tiled bot', () => {
  assert.equal(insert(null, 'a', 'a', 'left'), null)
  assert.equal(insert(two, 'a', 'a', 'left'), two)
  assert.equal(insert(two, 'zz', 'c', 'left'), two)
  let l: TileNode | null = two
  for (const b of ['c', 'd', 'e', 'f']) l = insert(l, 'a', b, 'right')
  assert.equal(leaves(l).length, 6)
  assert.deepEqual([...leaves(l)].sort(), ['a', 'b', 'c', 'd', 'e', 'f'])
  assert.equal(leaves(insert(l, 'a', 'g', 'right')!).length, 7)
  const moved = insert(l, 'a', 'd', 'top')!
  assert.deepEqual([...leaves(moved)].sort(), ['a', 'b', 'c', 'd', 'e', 'f'])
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
  assert.deepEqual(leaves(sanitize(five, ['a', 'b', 'c', 'd', 'e'])), ['a', 'b', 'c', 'd', 'e'])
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

test('gridShape: 1 to 6 tiles rebalance rows and columns to the stage', () => {
  assert.deepEqual(gridShape(1, 1000, 800), { cols: 1, rows: 1 })
  assert.deepEqual(gridShape(2, 1200, 700), { cols: 2, rows: 1 })
  assert.deepEqual(gridShape(2, 500, 800), { cols: 1, rows: 2 })
  for (const n of [3, 4, 5, 6]) {
    const g = gridShape(n, 1600, 900)
    assert.ok(g.cols * g.rows >= n, `${n} tiles`)
    assert.ok(g.cols >= 1 && g.rows >= 1)
  }
  const six = gridShape(6, 1600, 900)
  assert.ok(six.cols >= 2 && six.rows >= 2, 'six tiles use more than one row and column')
  const wide = gridShape(4, 1600, 900)
  const narrow = gridShape(4, 500, 900)
  assert.ok(narrow.cols < wide.cols, 'a narrower stage uses fewer columns')
})

test('gridOf: fills the stage, compacts under the minimum, scrolls at the compact floor', () => {
  const two = gridOf(['a', 'b'], 1000, 600)
  assert.equal(two.cols, 2)
  assert.equal(two.rows, 1)
  assert.equal(two.scroll, false)
  assert.ok(two.rects.b.x > two.rects.a.x)
  assert.ok(Math.abs(two.rects.a.y - two.rects.b.y) < 1)
  assert.ok(two.rects.a.w >= MIN_W - 8)
  const compact = gridOf(['a', 'b', 'c', 'd', 'e', 'f'], 700, 520)
  assert.equal(compact.scroll, false)
  for (const r of Object.values(compact.rects)) {
    assert.ok(r.w >= COMPACT_W - 8 && r.h >= COMPACT_H - 8)
    assert.ok(r.w < MIN_W || r.h < MIN_H, 'cells may sit between the compact floor and the preferred minimum')
  }
  const scrolled = gridOf(['a', 'b', 'c', 'd', 'e', 'f'], 360, 280)
  assert.equal(scrolled.scroll, true)
  assert.ok(scrolled.contentW > 360 || scrolled.contentH > 280)
  for (const r of Object.values(scrolled.rects)) assert.ok(r.w + 8 >= COMPACT_W && r.h + 8 >= COMPACT_H)
})

test('openIds: minimized bots leave the grid and an unknown id is ignored', () => {
  assert.deepEqual(openIds(['a', 'b', 'c', 'd'], ['b', 'd', 'z']), ['a', 'c'])
  assert.deepEqual(openIds(['a'], []), ['a'])
})

test('TileClose: one button, same label contract for every tile', () => {
  const html = renderToStaticMarkup(createElement(TileClose, { label: 'Bot 05', onClose() {} }))
  assert.match(html, /class="tile-close"/)
  assert.match(html, /aria-label="Close Bot 05"/)
  assert.equal(html.match(/tile-close/g)?.length, 1)
})

test('TileControls: minimize + close live in the chat head, not as overlays on the tile', () => {
  const html = renderToStaticMarkup(createElement(TileControls, { label: 'Bot 05', onMinimize() {}, onClose() {} }))
  assert.match(html, /aria-label="Minimize Bot 05"/)
  assert.match(html, /aria-label="Close Bot 05"/)
  const rd = (f: string) => readFileSync(new URL(`../renderer/src/components/${f}`, import.meta.url), 'utf8')
  assert.doesNotMatch(rd('Tiles.tsx'), /className="tile-min"/) // Leaf no longer overlays them over the right panel
  assert.match(rd('Chat.tsx'), /<TileControls[\s\S]*?\{toggle\}\s*<\/header>/)
})

test('remove: 2 tiles collapse to none, 3 keep the other 2', () => {
  assert.equal(remove(two, 'b'), null)
  assert.deepEqual(leaves(remove(insert(two, 'b', 'c', 'bottom')!, 'b')), ['a', 'c'])
})

test('withMotion: runs the update when view transitions are unavailable', () => {
  let n = 0
  withMotion(() => { n += 1 })
  assert.equal(n, 1)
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
