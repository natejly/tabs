import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dragStarted, dropSlot, flipDeltas, shiftSigns, shouldDetach, tabLefts } from '../renderer/src/lib/stripMotion'

test('flipDeltas reports only tabs that moved, and ignores new ones', () => {
  const d = flipDeltas(new Map([['a', 0], ['b', 400], ['c', 800]]), new Map([['a', 0], ['b', 400.4], ['c', 600], ['n', 900]]))
  assert.deepEqual([...d], [['c', 200]])
})

test('drag: 10 px starts it, 15 px above or below the strip detaches', () => {
  assert.equal(dragStarted(0, 0, 6, 6), false); assert.equal(dragStarted(0, 0, 10, 0), true)
  assert.equal(shouldDetach(120, 100, 130), false); assert.equal(shouldDetach(146, 100, 130), true); assert.equal(shouldDetach(84, 100, 130), true)
})

test('dropSlot keeps pinned and unpinned apart; shiftSigns slides the tabs the drop passes', () => {
  const ids = ['p', 'a', 'b', 'c'], pins = new Set(['p'])
  assert.equal(dropSlot(ids, 'c', 'a', false, pins), 1)
  assert.equal(dropSlot(ids, 'c', 'p', false, pins), 1) // an unpinned tab cannot pass a pinned one
  assert.equal(dropSlot(ids, 'p', 'c', true, pins), 0) // nor the other way
  assert.deepEqual([...shiftSigns(ids, 'a', 3)], [['b', -1], ['c', -1]])
  assert.deepEqual([...shiftSigns(ids, 'c', 1)], [['a', 1], ['b', 1]])
  assert.equal(shiftSigns(ids, 'b', 2).size, 0)
})

/** A strip of tabs laid out `at` px into the scroller's content; `strip` is the scroller's own left edge, `slide` how far a slide in flight draws each tab from its place. */
function fakeStrip(at: Record<string, number>, { strip = 0, scroll = 0, slide = {} as Record<string, number>, bot = [] as string[] } = {}): HTMLElement {
  const box = { scrollLeft: scroll, getBoundingClientRect: () => ({ left: strip }) }
  const tabs = Object.entries(at).map(([id, x]) => ({ dataset: { tabId: id }, slide: slide[id] ?? 0, closest: (q: string) => (q === '.bs-bot-list' && !bot.includes(id) ? null : box), getBoundingClientRect: () => ({ left: strip + x - scroll + (slide[id] ?? 0) }) }))
  return { querySelectorAll: () => tabs } as unknown as HTMLElement
}

test('tabLefts: moving or scrolling the whole strip is not a tab move, and a slide in flight does not count', (t) => {
  const g = globalThis as Record<string, unknown>, was = [g.getComputedStyle, g.DOMMatrixReadOnly]
  t.after(() => { [g.getComputedStyle, g.DOMMatrixReadOnly] = was })
  g.getComputedStyle = (el: { slide: number }) => ({ transform: el.slide ? `matrix(1, 0, 0, 1, ${el.slide}, 0)` : 'none' })
  g.DOMMatrixReadOnly = class { m41: number; constructor(tf: string) { this.m41 = Number(tf.slice(7, -1).split(',')[4]) } }
  const at = { a: 0, b: 238, c: 476 }, rest = tabLefts(fakeStrip(at))
  assert.deepEqual([...rest], [['a', 0], ['b', 238], ['c', 476]])
  // the window widened, the sidebar hid, the divider moved: every tab shifts with its strip, so none slides
  assert.equal(flipDeltas(rest, tabLefts(fakeStrip(at, { strip: 517 }))).size, 0)
  assert.equal(flipDeltas(rest, tabLefts(fakeStrip(at, { strip: 517, scroll: 120 }))).size, 0)
  // a render halfway through a slide: the tabs are where they were going, so no second slide starts
  assert.equal(flipDeltas(rest, tabLefts(fakeStrip(at, { slide: { a: 90, b: -300 } }))).size, 0)
  // handed to a Bot, a tab is first in the Bot's own list: new there, not a tab that moved 476 px
  assert.equal(flipDeltas(rest, tabLefts(fakeStrip({ ...at, c: 0 }, { bot: ['c'] }))).size, 0)
  // a drop asks for the places on screen, to slide from there
  assert.deepEqual([...tabLefts(fakeStrip(at, { strip: 40, slide: { b: -238 } }), true)], [['a', 0], ['b', 0], ['c', 476]])
})
