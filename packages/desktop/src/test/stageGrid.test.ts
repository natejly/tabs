import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyPane, focusedPane, loadState, sanitizeState, saveState, shownIds, shownPanes, stageInit, stageReducer, type OpenItem, type StageAction, type StageState } from '../renderer/src/lib/stage'
import { rects } from '../renderer/src/lib/splitGrid'

const f = (n: string): OpenItem => ({ kind: 'file', ref: n, botId: 'a', title: n })
const run = (acts: StageAction[], s: StageState = stageInit): StageState => acts.reduce(stageReducer, s)
const open = (n: string): StageAction => ({ t: 'open', item: f(n) })
const mem = () => { const m: Record<string, string> = {}; return { getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => void (m[k] = v), removeItem: (k: string) => void delete m[k], m } }
const F = (n: number) => `file:${n}`
const four = (): StageState => run([open('1'), open('2'), open('3'), open('4'), { t: 'split', id: F(2), with: F(1), edge: 'right' }, { t: 'split', id: F(3), with: F(1), edge: 'bottom' }, { t: 'split', id: F(4), with: F(2), edge: 'bottom' }])

test('build a 2x2 with edge splits: [1,1] -> [2,1] -> [2,2]', () => {
  let s = run([open('1'), open('2'), open('3'), open('4'), { t: 'split', id: F(2), with: F(1), edge: 'right' }])
  assert.deepEqual(s.split, { ids: [F(1), F(2)], cols: [1, 1] })
  assert.equal(s.current, F(2), 'the new tab takes focus')
  s = run([{ t: 'split', id: F(3), with: F(1), edge: 'bottom' }], s)
  assert.deepEqual(s.split, { ids: [F(1), F(3), F(2)], cols: [2, 1] })
  s = run([{ t: 'split', id: F(4), with: F(2), edge: 'bottom' }], s)
  assert.deepEqual(s.split, { ids: [F(1), F(3), F(2), F(4)], cols: [2, 2] })
  assert.deepEqual(shownIds(s), [F(1), F(3), F(2), F(4)])
  assert.equal(run([open('5'), { t: 'split', id: F(5), with: F(1), edge: 'top' }], s).split!.ids.length, 4, 'a fifth pane never fits')
})

test('a single-pane edge split anchors on the focused item; an invalid edge is a no-op; the old call still pairs', () => {
  const s = run([open('1'), open('2')])
  assert.deepEqual(run([{ t: 'split', id: F(1), edge: 'top' }], s).split, { ids: [F(1), F(2)], cols: [2] }, 'top: the new tab above the focused one')
  const two = run([{ t: 'split', id: F(1), side: 'left' }], s)
  assert.deepEqual(two.split, { ids: [F(1), F(2)], cols: [1, 1] })
  assert.equal(run([{ t: 'split', id: F(9), edge: 'left' }], s), s)
  const stacked = run([{ t: 'split', id: F(1), edge: 'bottom' }], run([open('1'), open('2'), open('3')]))
  assert.equal(run([{ t: 'split', id: F(2), edge: 'bottom', with: F(3) }], stacked), stacked, 'a column holds two')
})

test('an empty pane: split without id adds it and focuses it; fillPane fills and focuses the tab', () => {
  let s = run([open('1'), open('2'), { t: 'split', edge: 'right' }])
  assert.deepEqual(s.split, { ids: [F(2), null], cols: [1, 1] })
  assert.equal(s.current, F(2), 'current stays the last real item')
  assert.equal(s.pane, 1)
  assert.equal(focusedPane(s), 1)
  assert.equal(emptyPane(s), 1)
  assert.deepEqual(shownPanes(s), [F(2), null])
  assert.deepEqual(shownIds(s), [F(2)])
  assert.equal(run([{ t: 'split', edge: 'bottom' }], s).split!.ids.length, 2, 'only one empty pane at a time')
  s = run([{ t: 'fillPane', index: 1, id: F(1) }], s)
  assert.deepEqual(s.split, { ids: [F(2), F(1)], cols: [1, 1] })
  assert.equal(s.current, F(1)); assert.equal(s.pane, null); assert.equal(emptyPane(s), -1)
})

test('fillPane with a tab already in the grid swaps: the vacated pane is the empty one', () => {
  const s = run([{ t: 'split', edge: 'right' }, { t: 'fillPane', index: 1, id: F(1) }], run([open('1'), open('2'), { t: 'split', edge: 'right' }]))
  assert.deepEqual(s.split!.ids, [F(2), F(1)])
  const t = run([{ t: 'fillPane', index: 1, id: F(2) }], run([open('1'), open('2'), { t: 'split', edge: 'right' }]))
  assert.deepEqual(t.split!.ids, [null, F(2)], 'moved into the empty pane: its old pane is now the empty one')
})

test('cancelPane removes the empty pane (Esc); a filled pane is left alone', () => {
  const e = run([open('1'), open('2'), { t: 'split', edge: 'right' }])
  const s = run([{ t: 'cancelPane', index: 1 }], e)
  assert.equal(s.split, null); assert.equal(s.current, F(2)); assert.equal(s.pane, null)
  assert.equal(run([{ t: 'cancelPane', index: 0 }], e), e)
  const three = run([{ t: 'split', edge: 'bottom', with: F(2) }], run([open('1'), open('2'), { t: 'split', id: F(1), with: F(2), edge: 'left' }])) // 1 | 2 over empty
  assert.equal(three.split!.cols.join(), '1,2')
  assert.equal(run([{ t: 'cancelPane', index: emptyPane(three) }], three).split!.cols.join(), '1,1')
})

test('closing tabs collapses the grid pane by pane, focus lands on a neighbour', () => {
  let s = four() // 1 3 | 2 4 : [2,2]
  s = run([{ t: 'close', id: F(4) }], s)
  assert.deepEqual(s.split, { ids: [F(1), F(3), F(2)], cols: [2, 1] })
  assert.notEqual(s.current, F(4))
  assert.ok(s.split!.ids.includes(s.current!))
  s = run([{ t: 'close', id: F(1) }], s)
  assert.deepEqual(s.split, { ids: [F(3), F(2)], cols: [1, 1] }, 'a stacked pair lost one')
  s = run([{ t: 'close', id: F(2) }], s)
  assert.equal(s.split, null)
  assert.equal(s.current, F(3))
})

test('closing the focused pane of a pair focuses its partner (as before); a lone column going leaves the stack', () => {
  const pair = run([open('1'), open('2'), { t: 'split', id: F(1), with: F(2), side: 'left' }, { t: 'close', id: F(2) }])
  assert.equal(pair.current, F(1)); assert.equal(pair.split, null)
  const g3 = run([open('1'), open('2'), open('3'), { t: 'split', id: F(2), with: F(3), edge: 'left' }, { t: 'split', id: F(1), with: F(3), edge: 'bottom' }]) // 2 | 3 over 1
  assert.deepEqual(g3.split, { ids: [F(2), F(3), F(1)], cols: [1, 2] })
  const c = run([{ t: 'close', id: F(2) }], g3)
  assert.deepEqual(c.split, { ids: [F(3), F(1)], cols: [2] })
})

test('closePane closes only the pane: the tab stays open, the layout collapses, focus moves', () => {
  const s = four()
  const n = run([{ t: 'closePane', index: 2 }], run([{ t: 'focusPane', index: 2 }], s))
  assert.equal(n.items.length, 4, 'tabs stay open')
  assert.deepEqual(n.split, { ids: [F(1), F(3), F(4)], cols: [2, 1] })
  assert.ok(n.split!.ids.includes(n.current!)); assert.notEqual(n.current, F(2))
  let p = run([{ t: 'closePane', index: 0 }, { t: 'closePane', index: 0 }], n)
  assert.equal(p.split, null, 'one pane left: no split')
  assert.equal(p.current, F(4)); assert.equal(p.items.length, 4)
  const pair = run([open('1'), open('2'), { t: 'split', id: F(1), with: F(2), side: 'left' }])
  p = run([{ t: 'closePane', index: 1 }], pair)
  assert.equal(p.split, null); assert.equal(p.current, F(1))
  assert.equal(run([{ t: 'closePane', index: 7 }], pair), pair)
  const withEmpty = run([{ t: 'closePane', index: 1 }], run([{ t: 'split', edge: 'right' }], run([open('1'), open('2')])))
  assert.equal(withEmpty.split, null); assert.equal(withEmpty.current, F(2)); assert.equal(withEmpty.pane, null)
})

test('focusDir, focusPane and cyclePane move focus; an empty pane can take it and an item click clears it', () => {
  let s = run([{ t: 'focus', id: F(1) }], four()) // 1 3 | 2 4
  assert.equal(focusedPane(s), 0)
  assert.equal(run([{ t: 'focusDir', dir: 'down' }], s).current, F(3))
  assert.equal(run([{ t: 'focusDir', dir: 'right' }], s).current, F(2))
  assert.equal(run([{ t: 'focusDir', dir: 'up' }], s), s)
  assert.equal(run([{ t: 'cyclePane', dir: -1 }], s).current, F(4), 'wraps')
  assert.equal(run([{ t: 'cyclePane', dir: 1 }, { t: 'cyclePane', dir: 1 }], s).current, F(2))
  const e = run([{ t: 'closePane', index: 3 }, { t: 'split', edge: 'bottom', with: F(2) }], s)
  const ei = emptyPane(e)
  assert.ok(ei >= 0 && e.pane === ei)
  s = run([{ t: 'focusPane', index: 0 }], e)
  assert.equal(s.pane, null)
  s = run([{ t: 'focusDir', dir: 'right' }, { t: 'focusDir', dir: 'down' }], s)
  assert.equal(s.pane, ei, 'the empty pane takes focus; current stays a real item')
  assert.notEqual(s.current, null)
  assert.equal(run([{ t: 'focus', id: s.current! }], s).pane, null)
})

test('swap, rows and half: dividers are clamped and swapping tracks the empty focus', () => {
  const s = run([{ t: 'swap', a: 0, b: 3 }], four())
  assert.deepEqual(s.split!.ids, [F(4), F(3), F(2), F(1)])
  assert.deepEqual(run([{ t: 'rows', y: [0.01, 0.99] }]).rows, [0.2, 0.8])
  assert.equal(run([{ t: 'rows', y: [0.5, 0.5] }]), stageInit)
  const e = run([{ t: 'split', edge: 'right' }, { t: 'swap' }], run([open('1'), open('2')]))
  assert.deepEqual(e.split!.ids, [null, F(2)]); assert.equal(e.pane, 0)
})

test('a group waits while another tab is in front, and comes back on focusing a member', () => {
  const s = run([open('9'), { t: 'focus', id: F(9) }], four())
  assert.deepEqual(shownIds(s), [F(9)])
  assert.equal(s.split!.ids.length, 4)
  assert.deepEqual(shownIds(run([{ t: 'focus', id: F(2) }], s)).length, 4)
})

test('move to another Bot takes its pane out of the grid', () => {
  const s = run([{ t: 'move', id: F(2), botId: 'b' }], four())
  assert.deepEqual(s.split, { ids: [F(1), F(3), F(4)], cols: [2, 1] })
  assert.ok(s.split!.ids.includes(s.current!))
})

test('group restores a whole grid; ids that are gone drop out', () => {
  const g = four().split!
  const s = run([{ t: 'group', group: g, focus: F(3), quiet: true }], run([open('1'), open('2'), open('3'), open('4'), { t: 'hide' }]))
  assert.deepEqual(s.split, g); assert.equal(s.current, F(3)); assert.equal(s.shown, false, 'quiet')
  const t = run([{ t: 'group', group: g }], run([open('1'), open('2'), open('3')]))
  assert.deepEqual(t.split, { ids: [F(1), F(3), F(2)], cols: [2, 1] })
  assert.equal(run([{ t: 'group', group: { ids: ['x', 'y'], cols: [1, 1] } }], t), t)
})

test('replace swaps the id inside the grid, empty pane included', () => {
  const s = run([{ t: 'replace', id: F(3), item: f('7') }], four())
  assert.deepEqual(s.split!.ids, [F(1), F(7), F(2), F(4)])
})

test('the grid, its shares and rows survive a reload; the empty pane too', () => {
  const st = mem()
  const s = run([{ t: 'half', half: 0.35 }, { t: 'rows', y: [0.3, 0.7] }], four())
  saveState(s, st)
  const back = loadState(st)
  assert.deepEqual(back.split, s.split); assert.equal(back.half, 0.35); assert.deepEqual(back.rows, [0.3, 0.7]); assert.equal(back.pane, null)
  const e = run([{ t: 'split', edge: 'right' }], run([open('1'), open('2')]))
  saveState(e, st)
  assert.deepEqual(loadState(st).split, { ids: [F(2), null], cols: [1, 1] })
  const g = rects(back.split!, { x: back.half, y: back.rows })
  assert.equal(g.length, 4)
})

test('an OLD saved v3 state with split: [a, b] loads as cols [1,1], half kept; garbage groups load as no split', () => {
  const items = [{ kind: 'file', ref: '1', botId: 'a', title: '1' }, { kind: 'file', ref: '2', botId: 'a', title: '2' }, { kind: 'file', ref: '3', botId: 'a', title: '3' }]
  const old = sanitizeState({ v: 3, items, current: F(2), split: [F(1), F(2)], half: 0.4, shown: true, ratio: 0.5, mru: [] })
  assert.deepEqual(old.split, { ids: [F(1), F(2)], cols: [1, 1] })
  assert.equal(old.half, 0.4); assert.deepEqual(old.rows, [0.5, 0.5]); assert.equal(old.current, F(2))
  const st = mem()
  saveState(run(items.map((i) => open(i.ref))), st)
  const key = Object.keys(st.m)[0]!
  st.m[key] = JSON.stringify({ ...JSON.parse(st.m[key]!), v: 3, split: [F(2), F(3)], half: 0.6 }) // what an older build wrote
  assert.deepEqual(loadState(st).split, { ids: [F(2), F(3)], cols: [1, 1] })
  assert.equal(loadState(st).half, 0.6)
  assert.equal(sanitizeState({ items, split: [F(1), 'gone'] }).split, null)
  assert.equal(sanitizeState({ items, split: { ids: [F(1), F(2), F(3)], cols: [1, 1] } }).split, null)
  assert.equal(sanitizeState({ items, split: { ids: [F(1), F(2), F(3)], cols: [1, 2] }, rows: ['x', 5] }).rows[1], 0.8)
  assert.equal(sanitizeState({ items, split: [F(1), F(2)] }).current, F(1), 'no saved focus: the first item of the group')
})

test('recently closed tabs survive a restart, even after the last tab closed', () => {
  const st = mem()
  const s = run([{ t: 'close', id: F(1) }], run([open('1')]))
  assert.equal(s.items.length, 0); assert.equal(s.closed.length, 1)
  saveState(s, st)
  assert.deepEqual(loadState(st).closed.map((i) => i.id), [F(1)])
  saveState({ ...s, closed: [] }, st)
  assert.equal(loadState(st).closed.length, 0)
})
