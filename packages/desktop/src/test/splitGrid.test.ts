import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addPane, canSplit, dropEdges, fillPane, gridSizes, neighbour, rects, removePane, sanitizeGroup, swapPanes, type Edge, type SplitGroup } from '../renderer/src/lib/splitGrid'

const g = (ids: (string | null)[], cols: number[]): SplitGroup => ({ ids, cols })
const EDGES: Edge[] = ['left', 'right', 'top', 'bottom']
const SHAPES: SplitGroup[] = [g(['a', 'b'], [1, 1]), g(['a', 'b'], [2]), g(['a', 'b', 'c'], [1, 2]), g(['a', 'b', 'c'], [2, 1]), g(['a', 'b', 'c', 'd'], [2, 2])]

test('addPane from one pane: left/right make two columns, top/bottom stack', () => {
  assert.deepEqual(addPane(null, 'a', 'n', 'left'), g(['n', 'a'], [1, 1]))
  assert.deepEqual(addPane(null, 'a', 'n', 'right'), g(['a', 'n'], [1, 1]))
  assert.deepEqual(addPane(null, 'a', 'n', 'top'), g(['n', 'a'], [2]))
  assert.deepEqual(addPane(null, 'a', null, 'bottom'), g(['a', null], [2]), 'null id: an empty pane')
  assert.equal(addPane(null, 'zzz', 'n', 'left')?.ids.includes('n'), true, 'a lone pane is the anchor whatever its id')
})

test('addPane on [1,1]: top/bottom stack inside that pane\'s column, left/right are invalid', () => {
  const s = g(['a', 'b'], [1, 1])
  assert.deepEqual(addPane(s, 'a', 'n', 'top'), g(['n', 'a', 'b'], [2, 1]))
  assert.deepEqual(addPane(s, 'a', 'n', 'bottom'), g(['a', 'n', 'b'], [2, 1]))
  assert.deepEqual(addPane(s, 'b', 'n', 'top'), g(['a', 'n', 'b'], [1, 2]))
  assert.deepEqual(addPane(s, 'b', 'n', 'bottom'), g(['a', 'b', 'n'], [1, 2]))
  for (const k of ['a', 'b']) for (const e of ['left', 'right'] as const) assert.equal(addPane(s, k, 'n', e), null)
})

test('addPane on [2]: left/right add a full-height column, top/bottom are invalid', () => {
  const s = g(['a', 'b'], [2])
  for (const k of ['a', 'b']) {
    assert.deepEqual(addPane(s, k, 'n', 'left'), g(['n', 'a', 'b'], [1, 2]))
    assert.deepEqual(addPane(s, k, 'n', 'right'), g(['a', 'b', 'n'], [2, 1]))
    assert.equal(addPane(s, k, 'n', 'top'), null)
    assert.equal(addPane(s, k, 'n', 'bottom'), null)
  }
})

test('addPane on [1,2] and [2,1]: only the lone pane takes top/bottom, giving 2x2', () => {
  const a = g(['a', 'b', 'c'], [1, 2])
  assert.deepEqual(addPane(a, 'a', 'n', 'top'), g(['n', 'a', 'b', 'c'], [2, 2]))
  assert.deepEqual(addPane(a, 'a', 'n', 'bottom'), g(['a', 'n', 'b', 'c'], [2, 2]))
  const b = g(['a', 'b', 'c'], [2, 1])
  assert.deepEqual(addPane(b, 'c', 'n', 'top'), g(['a', 'b', 'n', 'c'], [2, 2]))
  assert.deepEqual(addPane(b, 'c', 'n', 'bottom'), g(['a', 'b', 'c', 'n'], [2, 2]))
  for (const [s, stacked] of [[a, ['b', 'c']], [b, ['a', 'b']]] as const) {
    for (const k of stacked) for (const e of EDGES) assert.equal(addPane(s, k, 'n', e), null, `${k} ${e}`)
    for (const k of s.ids) for (const e of ['left', 'right'] as const) assert.equal(addPane(s, k!, 'n', e), null)
  }
})

test('addPane: 2x2 takes nothing; a duplicate id, a missing anchor, a second empty pane are refused', () => {
  const full = SHAPES[4]!
  for (const k of full.ids) for (const e of EDGES) assert.equal(addPane(full, k!, 'n', e), null)
  assert.equal(canSplit(full), false)
  assert.equal(canSplit(null), true)
  assert.equal(canSplit(SHAPES[2]!), true)
  assert.equal(addPane(SHAPES[0]!, 'a', 'b', 'top'), null)
  assert.equal(addPane(SHAPES[0]!, 'x', 'n', 'top'), null)
  const withEmpty = g(['a', null], [1, 1])
  assert.equal(addPane(withEmpty, 'a', null, 'bottom'), null)
  assert.deepEqual(addPane(withEmpty, 'a', 'n', 'bottom'), g(['a', 'n', null], [2, 1]))
})

test('dropEdges lists exactly the edges addPane accepts', () => {
  assert.deepEqual(dropEdges(null), ['left', 'right', 'top', 'bottom'])
  assert.deepEqual(dropEdges(SHAPES[0]!, 0), ['top', 'bottom'])
  assert.deepEqual(dropEdges(SHAPES[1]!, 1), ['left', 'right'])
  assert.deepEqual(dropEdges(SHAPES[2]!, 0), ['top', 'bottom'])
  assert.deepEqual(dropEdges(SHAPES[2]!, 1), [])
  assert.deepEqual(dropEdges(SHAPES[4]!, 3), [])
  assert.deepEqual(dropEdges(g(['a', null], [1, 1]), 1), [], 'the empty pane takes no drop')
})

test('removePane collapses every shape at every index', () => {
  assert.equal(removePane(g(['a', 'b'], [1, 1]), 0), null)
  assert.equal(removePane(g(['a', 'b'], [2]), 1), null)
  assert.equal(removePane(g(['a', 'b'], [2]), 5), null)
  const one = g(['a', 'b', 'c'], [1, 2]) // a | b over c
  assert.deepEqual(removePane(one, 0), g(['b', 'c'], [2]), 'the lone column goes: the stacked pair remains')
  assert.deepEqual(removePane(one, 1), g(['a', 'c'], [1, 1]))
  assert.deepEqual(removePane(one, 2), g(['a', 'b'], [1, 1]))
  const two = g(['a', 'b', 'c'], [2, 1]) // a over b | c
  assert.deepEqual(removePane(two, 2), g(['a', 'b'], [2]))
  assert.deepEqual(removePane(two, 0), g(['b', 'c'], [1, 1]))
  assert.deepEqual(removePane(two, 1), g(['a', 'c'], [1, 1]))
  const four = g(['a', 'b', 'c', 'd'], [2, 2])
  assert.deepEqual(removePane(four, 0), g(['b', 'c', 'd'], [1, 2]))
  assert.deepEqual(removePane(four, 1), g(['a', 'c', 'd'], [1, 2]))
  assert.deepEqual(removePane(four, 2), g(['a', 'b', 'd'], [2, 1]))
  assert.deepEqual(removePane(four, 3), g(['a', 'b', 'c'], [2, 1]))
})

test('every add is undone by removing the new pane', () => {
  for (const s of [null, ...SHAPES]) {
    const ids = s ? s.ids : ['a']
    for (const k of ids) for (const e of EDGES) {
      const n = addPane(s, k!, 'new', e)
      if (!n) continue
      const back = removePane(n, n.ids.indexOf('new'))
      assert.deepEqual(back, s, `${s?.cols} + ${e} of ${k}`) // one pane (null group) has nothing left to collapse to
    }
  }
})

test('fillPane fills, swaps with an id already shown; swapPanes swaps', () => {
  const s = g(['a', null, 'c'], [1, 2])
  assert.deepEqual(fillPane(s, 1, 'n'), g(['a', 'n', 'c'], [1, 2]))
  assert.deepEqual(fillPane(s, 1, 'c'), g(['a', 'c', null], [1, 2]), 'the vacated pane becomes the empty one')
  assert.equal(fillPane(s, 0, 'a'), s)
  assert.equal(fillPane(s, 9, 'n'), s)
  assert.deepEqual(swapPanes(s, 0, 2), g(['c', null, 'a'], [1, 2]))
  assert.equal(swapPanes(s, 1, 1), s)
})

test('rects tile the whole body with no overlap, at any shares', () => {
  const sizes = [{ x: 0.5, y: [0.5, 0.5] as [number, number] }, { x: 0.3, y: [0.65, 0.25] as [number, number] }, { x: 0.9, y: [0.05, 0.99] as [number, number] }]
  for (const s of SHAPES) for (const z of sizes) {
    const r = rects(s, z)
    assert.equal(r.length, s.ids.length)
    const area = r.reduce((a, b) => a + b.width * b.height, 0)
    assert.ok(Math.abs(area - 1) < 1e-9, `${s.cols} area ${area}`)
    for (const b of r) assert.ok(b.left >= 0 && b.top >= 0 && b.left + b.width <= 1 + 1e-9 && b.top + b.height <= 1 + 1e-9)
    for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
      const a = r[i]!, b = r[j]!
      const ox = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left), oy = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
      assert.ok(ox <= 1e-9 || oy <= 1e-9, `${s.cols}: ${i} overlaps ${j}`)
    }
  }
  assert.deepEqual(rects(SHAPES[0]!, { x: 0.3, y: [0.5, 0.5] }).map((b) => [b.left, b.width]), [[0, 0.3], [0.3, 0.7]])
  assert.equal(rects(SHAPES[0]!, { x: 0.05, y: [0.5, 0.5] })[0]!.width, 0.2, 'clamped')
  assert.deepEqual(rects(SHAPES[2]!, { x: 0.5, y: [0.5, 0.25] }).map((b) => b.height), [1, 0.25, 0.75])
})

test('gridSizes: half is x for two columns and y[0] for the stacked column', () => {
  assert.deepEqual(gridSizes(SHAPES[0]!, 0.3, [0.4, 0.6]), { x: 0.3, y: [0.4, 0.6] })
  assert.equal(gridSizes(SHAPES[1]!, 0.3, [0.4, 0.6]).y[0], 0.3)
  assert.equal(rects(SHAPES[1]!, gridSizes(SHAPES[1]!, 0.3, [0.4, 0.6]))[0]!.height, 0.3)
})

test('neighbour moves between panes of every shape', () => {
  const pairs = g(['a', 'b'], [1, 1])
  assert.equal(neighbour(pairs, 0, 'right'), 1); assert.equal(neighbour(pairs, 1, 'left'), 0)
  assert.equal(neighbour(pairs, 0, 'left'), null); assert.equal(neighbour(pairs, 0, 'down'), null)
  const st = g(['a', 'b'], [2])
  assert.equal(neighbour(st, 0, 'down'), 1); assert.equal(neighbour(st, 1, 'up'), 0); assert.equal(neighbour(st, 0, 'right'), null)
  const one = SHAPES[2]! // a | b over c
  assert.equal(neighbour(one, 0, 'right'), 1, 'a lone pane goes to the top of the next column')
  assert.equal(neighbour(one, 2, 'left'), 0)
  assert.equal(neighbour(one, 1, 'down'), 2); assert.equal(neighbour(one, 2, 'down'), null)
  const two = SHAPES[3]! // a over b | c
  assert.equal(neighbour(two, 1, 'right'), 2); assert.equal(neighbour(two, 0, 'right'), 2); assert.equal(neighbour(two, 2, 'left'), 0)
  const four = SHAPES[4]!
  assert.equal(neighbour(four, 0, 'right'), 2); assert.equal(neighbour(four, 1, 'right'), 3); assert.equal(neighbour(four, 3, 'left'), 1); assert.equal(neighbour(four, 2, 'up'), null)
  assert.equal(neighbour(four, 9, 'left'), null)
})

test('sanitizeGroup rejects garbage and accepts the old pair', () => {
  const ok = new Set(['a', 'b', 'c'])
  for (const bad of [null, undefined, 5, 'x', [], {}, { ids: ['a', 'b'] }, { ids: ['a', 'b'], cols: [2, 2] }, { ids: ['a', 'b', 'c'], cols: [3] }, { ids: ['a'], cols: [1, 1] }, { ids: ['a', 'a'], cols: [1, 1] }, { ids: [null, null], cols: [1, 1] },
    { ids: ['a', 1], cols: [1, 1] }, { ids: ['a', ''], cols: [1, 1] }, { ids: ['a', 'b'], cols: [1.5, 0.5] }, { ids: ['a', 'b', null, null], cols: [2, 2] }, ['a'], ['a', 'a']]) assert.equal(sanitizeGroup(bad, ok), null, JSON.stringify(bad))
  assert.deepEqual(sanitizeGroup(['a', 'b'], ok), g(['a', 'b'], [1, 1]))
  assert.deepEqual(sanitizeGroup({ ids: ['a', null, 'c'], cols: [1, 2] }, ok), g(['a', null, 'c'], [1, 2]))
  assert.deepEqual(sanitizeGroup({ ids: ['a', 'zz', 'c'], cols: [1, 2] }, ok), g(['a', 'c'], [1, 1]), 'a gone item drops its pane')
  assert.equal(sanitizeGroup({ ids: ['zz', 'yy'], cols: [1, 1] }, ok), null)
  assert.equal(sanitizeGroup({ ids: ['a', 'zz'], cols: [1, 1] }, ok), null, 'one survivor: a group of one is not a group')
})

test('paneShare keeps 20-80% and each pane at its pixel minimum', async () => {
  const { paneShare } = await import('../renderer/src/lib/splitGrid')
  assert.equal(paneShare(0.5, 1000, 340), 0.5)
  assert.equal(paneShare(0.05, 1000, 340), 0.34)
  assert.ok(Math.abs(paneShare(0.95, 1000, 340) - 0.66) < 1e-9)
  assert.equal(paneShare(0.05, 2000, 340), 0.2)
})

test('stackedRects: n equal rows; streamPanes: focused first then reading order, capped', async () => {
  const { stackedRects, streamPanes, planDrop, dropEdgesFor } = await import('../renderer/src/lib/splitGrid')
  assert.deepEqual(stackedRects(4).map((r) => r.top), [0, 0.25, 0.5, 0.75])
  assert.deepEqual([...streamPanes(['a', 'b', 'c', 'd'], 'c')], ['c', 'a'])
  assert.deepEqual([...streamPanes(['a', 'b', 'c', 'd'], null)], ['a', 'b'])
  assert.deepEqual([...streamPanes(['a', 'b'], 'x', 3)], ['a', 'b'])
  // a drop on the right edge of a lone pane fills the right half; the top edge of a [1,1] pane fills the top half of its column
  assert.deepEqual(planDrop(null, 'a', 'x', 'right')?.region, { left: 0.5, top: 0, width: 0.5, height: 1 })
  assert.deepEqual(planDrop({ ids: ['a', 'b'], cols: [1, 1] }, 'b', 'x', 'top')?.region, { left: 0.5, top: 0, width: 0.5, height: 0.5 })
  assert.equal(planDrop({ ids: ['a', 'b'], cols: [1, 1] }, 'b', 'x', 'left'), null)
  // a tab dropped on its own pane adds an empty pane
  assert.deepEqual(planDrop(null, 'a', 'a', 'bottom')?.group, { ids: ['a', null], cols: [2] })
  // a full grid takes a move (the tab leaves its pane first) but nothing new
  const full: SplitGroup = { ids: ['a', 'b', 'c', 'd'], cols: [2, 2] }
  assert.deepEqual(dropEdgesFor(full, 'a', 'x'), [])
  assert.ok(dropEdgesFor(full, 'c', 'd').length > 0)
})

test('splitEdgeFor: the asked edge, else the other that works, else null', async () => {
  const { splitEdgeFor } = await import('../renderer/src/lib/splitGrid')
  assert.equal(splitEdgeFor(null, 'a', 'right'), 'right')
  assert.equal(splitEdgeFor(null, 'a', 'bottom'), 'bottom')
  const two: SplitGroup = { ids: ['a', 'b'], cols: [1, 1] }
  assert.equal(splitEdgeFor(two, 'a', 'right'), 'bottom') // no third column: stack under the pane
  const stacked: SplitGroup = { ids: ['a', 'b'], cols: [2] }
  assert.equal(splitEdgeFor(stacked, 'a', 'bottom'), 'right')
  const l: SplitGroup = { ids: ['a', 'b', 'c'], cols: [1, 2] }
  assert.equal(splitEdgeFor(l, 'b', 'right'), null)
  assert.equal(splitEdgeFor({ ids: ['a', 'b', 'c', 'd'], cols: [2, 2] }, 'a', 'right'), null)
})
