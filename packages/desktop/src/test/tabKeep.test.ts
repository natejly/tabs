import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keptTabs, PARK_MAX, parkReplaced, PIN_KEEP, stableOrder, touchMru, WEB_CAP } from '../renderer/src/lib/tabKeep'
import { restoreScroll, saveScroll } from '../renderer/src/lib/scrollKeep'

const tab = (id: string, kind = 'web') => ({ id, kind })

test('LRU: shown tabs lead the order, hidden ones keep it, and the cap discards the least recently viewed', () => {
  const tabs = Array.from({ length: 5 }, (_, i) => tab(`w${i}`))
  let mru: string[] = []
  for (const id of ['w0', 'w1', 'w2', 'w3', 'w4']) mru = touchMru(mru, [id]) // viewed one after another
  assert.deepEqual(mru, ['w4', 'w3', 'w2', 'w1', 'w0'])
  assert.deepEqual(keptTabs({ tabs, shown: ['w4'], mru, cap: 3 }), ['w3', 'w2'], 'cap 3 = the shown tab + the two most recent')
  mru = touchMru(mru, ['w0'])
  assert.deepEqual(keptTabs({ tabs, shown: ['w0'], mru, cap: 3 }), ['w4', 'w3'], 'viewing w0 again evicts w2 and w1 (discarded)')
  assert.deepEqual(keptTabs({ tabs, shown: ['w0'], mru, cap: 3 }).includes('w1'), false)
  // restore: a discarded tab is just shown again (not kept), and it then leads the order; nothing else is special
  mru = touchMru(mru, ['w1'])
  assert.deepEqual(mru.slice(0, 2), ['w1', 'w0'])
  assert.deepEqual(keptTabs({ tabs, shown: ['w1'], mru, cap: 3 }), ['w0', 'w4'])
})

test('Browser tabs are capped, every other viewed tab is kept until closed; a tab never viewed is not started; split panes count against the cap', () => {
  const tabs = [tab('w1'), tab('w2'), tab('t1', 'thread'), tab('f1', 'file'), tab('w3')]
  const mru = ['t1', 'w2', 'f1', 'w1']
  assert.deepEqual(keptTabs({ tabs, shown: ['t1'], mru }), ['w2', 'w1', 'f1'], 'files are kept uncapped; w3 was never viewed')
  assert.deepEqual(keptTabs({ tabs, shown: ['w1', 'w2'], mru: ['w1', 'w2', 'w3'], cap: 2 }), [], 'two shown web tabs use the whole cap')
  assert.equal(WEB_CAP, 12)
  assert.deepEqual(touchMru(['a', 'b'], ['b']), ['b', 'a'])
  assert.equal(touchMru(Array.from({ length: 100 }, (_, i) => `x${i}`), ['n'], 10).length, 10)
})

test('scroll: positions are saved by tree path and put back, even when content arrives late', async () => {
  const mk = (h: number) => {
    const root: any = { children: [] as any[], parentElement: null }
    const box: any = { children: [], parentElement: root, scrollTop: 0, scrollLeft: 0, _h: h, addEventListener() {}, removeEventListener() {}, hasAttribute() { return false } }
    Object.defineProperty(box, 'scrollTop', { get() { return this._t ?? 0 }, set(v) { this._t = Math.min(v, this._h) }, configurable: true })
    root.children.push(box)
    root.addEventListener = () => {}; root.removeEventListener = () => {}
    root.querySelectorAll = () => [box]
    return { root, box }
  }
  const a = mk(1000)
  a.box.scrollTop = 420
  saveScroll('t', a.root)
  const b = mk(0) // content not there yet
  ;(globalThis as any).requestAnimationFrame = (f: () => void) => setTimeout(f, 1)
  const stop = restoreScroll('t', b.root)
  await new Promise((r) => setTimeout(r, 15))
  assert.equal(b.box.scrollTop, 0)
  b.box._h = 1000 // the transcript loaded
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(b.box.scrollTop, 420)
  stop()
})

test('a background tab opened from a page link is started at once, behind viewed pages and within the cap', () => {
  const tabs = [{ id: 'w1', kind: 'web' }, { id: 'w2', kind: 'web' }, { id: 'b1', kind: 'web', opener: 'w1' }, { id: 'n1', kind: 'web' }]
  assert.deepEqual(keptTabs({ tabs, shown: ['w1'], mru: ['w1', 'w2'] }), ['w2', 'b1'], 'b1 is warm, n1 (never viewed, no opener) is not')
  assert.deepEqual(keptTabs({ tabs, shown: ['w1'], mru: ['w1', 'w2'], cap: 2 }), ['w2'], 'the cap still holds')
  assert.deepEqual(keptTabs({ tabs, shown: ['b1'], mru: ['b1', 'w1'] }), ['w1'], 'once shown it is an ordinary tab')
})

test('pinned sites stay running in the background outside the cap, up to PIN_KEEP', () => {
  const tabs = ['p1', 'p2', 'w1', 'w2'].map((id) => tab(id))
  assert.deepEqual(keptTabs({ tabs, shown: ['w1'], mru: ['w1', 'w2'], cap: 2, pinned: ['p1', 'p2'] }), ['p1', 'p2', 'w2'], 'pins never take room from viewed tabs')
  assert.deepEqual(keptTabs({ tabs, shown: ['p1'], mru: ['p1'], pinned: ['p1', 'p2'] }), ['p2'], 'a shown pin is not listed twice')
  const many = Array.from({ length: 12 }, (_, i) => tab(`q${i}`))
  assert.equal(keptTabs({ tabs: many, shown: [], mru: [], pinned: many.map((t) => t.id) }).length, PIN_KEEP)
  assert.deepEqual(keptTabs({ tabs, shown: [], mru: [], pinned: ['gone'] }), [])
})

test('a view swapped out of its tab is parked, newest first and capped; a close or a new tab parks nothing', () => {
  const c = (id: string) => tab(id, 'code'), keeps = () => true
  const park = (parked: { id: string; kind: string }[], prev: string[], next: string[]) => parkReplaced(parked, prev.map(c), next.map(c), keeps)
  let p = park([], ['a', 'x'], ['b', 'x'])
  assert.deepEqual(p.map((i) => i.id), ['a'])
  p = park(p, ['b', 'x'], ['a', 'x']) // swapped back: a is a tab again, b waits
  assert.deepEqual(p.map((i) => i.id), ['b'])
  assert.deepEqual(park([], ['a', 'x'], ['x']), [], 'closed')
  assert.deepEqual(park([], ['a'], ['a', 'x']), [], 'opened')
  assert.deepEqual(park([], ['a', 'x'], ['x', 'a']), [], 'reordered')
  assert.deepEqual(parkReplaced([], [c('a')], [c('b')], () => false), [], 'a kind that does not ask for it')
  let ids = 'a'
  p = []
  for (const n of ['b', 'c', 'd', 'e']) { p = park(p, [ids], [n]); ids = n }
  assert.deepEqual(p.map((i) => i.id), ['d', 'c', 'b'])
  assert.equal(p.length, PARK_MAX)
})

test('drawn order never moves a view that is already mounted', () => {
  assert.deepEqual(stableOrder([], ['a', 'x']), ['a', 'x'])
  assert.deepEqual(stableOrder(['a', 'x'], ['b', 'x', 'a']), ['a', 'x', 'b'])
  assert.deepEqual(stableOrder(['a', 'x', 'b'], ['a', 'x']), ['a', 'x'])
})
