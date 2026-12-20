import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownerLine, isHeldTab, groupTabs, activeOf, foldSteps, lit, moveTab, nudgeTab, planTabDrop, pickActive, presentTense, wantsFromStep, rememberActive, rememberSplit, splitOf, rememberLayout, layoutFor, resetBrowserTabs, sortByOrder, stepTab, stripTabs, tabsToClose, pinnedFirst, selectRange, toggleSelect, menuTargets, insertAfter, visibleFor } from '../renderer/src/lib/browserTabs'
import type { StageItem } from '../renderer/src/lib/stage'

const it = (id: string, kind: string, botId: string): StageItem => ({ id, kind, botId, ref: id, title: id })
const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }

test('strip: pages, files and canvases; yours plus this Bot; a followed browser item hides behind its Bot pages', () => {
  const items = [it('w1', 'web', 'a'), it('p1', 'botweb', 'a'), it('p2', 'botweb', 'b'), it('f', 'file', 'a'), it('br', 'browser', 'a'), it('br2', 'browser', 'b'), it('c', 'canvas', 'a')]
  assert.deepEqual(stripTabs(items, new Set(['a'])).map((i) => i.id), ['w1', 'p1', 'f', 'c'])
  assert.deepEqual(stripTabs(items, new Set(['b'])).map((i) => i.id), ['p2'], 'a web page belongs to the Bot it was opened in')
  assert.deepEqual(stripTabs(items, new Set(['a']), (id) => id === 'br').map((i) => i.id), ['w1', 'p1', 'f', 'br', 'c'])
  assert.deepEqual(stripTabs(items, new Set(['a', 'b'])).map((i) => i.id), ['w1', 'p1', 'p2', 'f', 'c'])
  assert.equal(visibleFor(it('x', 'web', 'z'), new Set(['a'])), false, 'a page opened in another Bot is not shown')
  assert.equal(visibleFor(it('x', 'web', 'a'), new Set(['a'])), true)
  assert.equal(visibleFor(it('x', 'file', 'z'), new Set(['a'])), false)
  const tabs = stripTabs(items, new Set(['a']))
  assert.equal(lit('br', items, tabs, () => undefined), 'p1')
  assert.equal(lit('w1', items, tabs, () => undefined), 'w1')
  assert.equal(lit('f', items, tabs, () => undefined), 'f', 'a file is a tab of its own')
})
test('every panel (Details, Library, Computer, Context) is an ordinary tab of its own Bot; nothing is pinned', () => {
  const pane = (id: string, ref: string, bot: string) => ({ ...it(id, 'pane', bot), ref })
  const items = [it('w1', 'web', 'a'), pane('pl', 'Library', 'a'), pane('pd', 'Details', 'a'), pane('pc', 'Computer', 'a'), pane('px', 'Context', 'a'), pane('pxb', 'Context', 'b')]
  assert.deepEqual(stripTabs(items, new Set(['a'])).map((i) => i.id), ['w1', 'pl', 'pd', 'pc', 'px'])
})
test('switching Bots: the owner keeps its own front item; none falls back, then restores', () => {
  resetBrowserTabs()
  const items = [it('w1', 'web', 'a'), it('p1', 'botweb', 'a'), it('p2', 'botweb', 'b'), it('f2', 'file', 'b')]
  rememberActive('b', 'f2')
  assert.equal(activeOf('b'), 'f2')
  assert.equal(pickActive(items, new Set(['b']), 'p1', 'b'), 'f2', 'A page of Bot a is not in front for b: its remembered file is')
  assert.equal(pickActive(items, new Set(['b']), 'w1', 'b'), 'f2', 'another Bot\'s page in front does not hide what this Bot last had')
  resetBrowserTabs()
  assert.equal(pickActive(items, new Set(['b']), 'w1', 'b'), 'p2', 'nothing remembered: another Bot\'s web page is not in front for b, its first page is')
  assert.equal(pickActive(items, new Set(['b']), 'p2', 'b'), 'p2', 'an item of this Bot already in front stays (a toast just opened it)')
  assert.equal(pickActive(items, new Set(['a']), 'f2', 'a'), 'w1')
  assert.equal(pickActive([it('p1', 'botweb', 'a')], new Set(['b']), 'p1', 'b'), undefined)
})
test('order, reorder, stepping and width', () => {
  assert.deepEqual(moveTab(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b'])
  assert.deepEqual(moveTab(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a'])
  assert.deepEqual(moveTab(['a', 'b', 'c'], 'a', 'a'), ['a', 'b', 'c'])
  assert.deepEqual(sortByOrder([{ id: 'x' }, { id: 'y' }, { id: 'z' }], ['z', 'x']).map((t) => t.id), ['z', 'x', 'y'])
  assert.equal(stepTab(['a', 'b', 'c'], 'c', 1), 'a'); assert.equal(stepTab(['a', 'b', 'c'], 'a', -1), 'c'); assert.equal(stepTab([], null, 1), undefined)
})
test('steps fold repeats and read in the present tense', () => {
  const s = (id: string, text: string, state: 'done' | 'current' | 'error' = 'done') => ({ id, text, state })
  assert.deepEqual(foldSteps([s('1', 'Opened a.com'), s('2', 'Reading a.com'), s('3', 'Reading a.com'), s('4', 'Reading a.com', 'current'), s('5', 'Clicked Buy')]).map((l) => [l.text, l.n, l.state]), [['Opened a.com', 1, 'done'], ['Reading a.com', 3, 'current'], ['Clicked Buy', 1, 'done']])
  assert.equal(foldSteps([s('1', 'x', 'error'), s('2', 'x', 'error')]).length, 2)
  assert.equal(presentTense('Clicked Add to cart'), 'Clicking Add to cart'); assert.equal(presentTense('Opened a.com in a new tab'), 'Opening a.com in a new tab'); assert.equal(presentTense('Typing into the page'), 'Typing into the page')
  assert.equal(wantsFromStep('Clicked Add to cart'), 'click Add to cart'); assert.equal(wantsFromStep('Typing into the page'), 'type into the page'); assert.equal(wantsFromStep('Reading a.com'), null)
})

test('the strip groups your tabs first, then the chat\'s Bot pages, each keeping its order', () => {
  const tabs = [it('p1', 'botweb', 'a'), it('w1', 'web', 'a'), it('p2', 'botweb', 'a'), it('f', 'file', 'a'), it('w2', 'web', 'a')]
  assert.deepEqual(groupTabs(tabs).map((i) => i.id), ['w1', 'f', 'w2', 'p1', 'p2'])
  assert.deepEqual(groupTabs(tabs, (t) => t.id === 'w1').map((i) => i.id), ['f', 'w2', 'p1', 'w1', 'p2'], 'a page a Bot is driving joins the Bot side, in its place')
})

test('held: a hold only reads as yours while the feed is up, and per tab', () => {
  const st = { held: false, heldTabs: ['t7'], tabId: 't3' }
  assert.equal(isHeldTab(st, 't7', true), true)
  assert.equal(isHeldTab(st, 't3', true), false)
  assert.equal(isHeldTab({ held: true, heldTabs: [], tabId: 't3' }, 't3', true), true, 'a hold with no tab reads as the tab the Bot last acted on')
  assert.equal(isHeldTab({ held: true, heldTabs: [], tabId: 't3' }, undefined, true), true)
  assert.equal(isHeldTab(st, 't7', false), false, 'the feed dropped: the bar must not stay frozen on a Give back that goes nowhere')
  assert.equal(isHeldTab(undefined, 't7', true), false)
})

test('each Bot remembers its own split; clearing forgets it', () => {
  resetBrowserTabs()
  assert.equal(splitOf('a'), undefined)
  const pair = (a: string, b: string) => ({ ids: [a, b], cols: [1, 1] })
  rememberSplit('a', pair('w1', 'w2')); rememberSplit('b', pair('x', 'y'))
  assert.deepEqual(splitOf('a'), pair('w1', 'w2'))
  assert.deepEqual(splitOf('b'), pair('x', 'y'))
  rememberSplit('a', null)
  assert.equal(splitOf('a'), undefined)
  assert.deepEqual(splitOf('b'), pair('x', 'y'))
  assert.deepEqual(JSON.parse(mem.get('boathouse.browser.splits')!), { b: pair('x', 'y') }, 'persisted')
})
test('an older save of a split (a bare pair) and of a layout (no rows) still reads', () => {
  mem.set('boathouse.browser.splits', JSON.stringify({ a: ['w1', 'w2'], z: 'junk' }))
  mem.set('boathouse.browser.layouts', JSON.stringify({ a: { shown: true, full: false, ratio: 0.5, half: 0.4 } }))
  resetBrowserTabs(true)
  assert.deepEqual(splitOf('a'), { ids: ['w1', 'w2'], cols: [1, 1] })
  assert.equal(splitOf('z'), undefined)
  assert.deepEqual(layoutFor('a')!.rows, [0.5, 0.5])
  rememberLayout('b', { shown: true, full: false, ratio: 0.5, half: 0.4, rows: [0.3, 0.6] })
  assert.deepEqual(layoutFor('b')!.rows, [0.3, 0.6])
})
test('planTabDrop and nudgeTab: reorder, swap inside a group, leave the group', () => {
  const ids = ['a', 'b', 'c', 'd']
  assert.deepEqual(planTabDrop(ids, null, 'c', 'a'), { order: ['c', 'a', 'b', 'd'], unsplit: false, swap: false })
  assert.deepEqual(planTabDrop(ids, null, 'a', 'b', true).order, ['b', 'a', 'c', 'd'], 'far half: lands after')
  assert.deepEqual(planTabDrop(ids, null, 'a', 'd', true).order, ['b', 'c', 'd', 'a'])
  assert.deepEqual(planTabDrop(ids, ['b', 'c'], 'b', 'c'), { order: null, unsplit: false, swap: true }, 'on its partner: swap sides')
  assert.deepEqual(planTabDrop(ids, ['b', 'c'], 'b', 'd', true), { order: ['a', 'c', 'd', 'b'], unsplit: true, swap: false }, 'out of the group: unsplit')
  assert.deepEqual(planTabDrop(ids, ['b', 'c'], 'c', null), { order: ['a', 'b', 'd', 'c'], unsplit: true, swap: false })
  assert.deepEqual(planTabDrop(ids, ['b', 'c'], 'd', 'b', true).order, ['a', 'b', 'c', 'd'], 'after a group lands past both chips')
  assert.deepEqual(nudgeTab(ids, null, 'c', -1)?.order, ['a', 'c', 'b', 'd'])
  assert.deepEqual(nudgeTab(ids, null, 'b', 1)?.order, ['a', 'c', 'b', 'd'])
  assert.equal(nudgeTab(ids, null, 'a', -1), null); assert.equal(nudgeTab(ids, null, 'd', 1), null)
  assert.deepEqual(nudgeTab(ids, ['b', 'c'], 'a', 1)?.order, ['b', 'c', 'a', 'd'], 'a group is one slot')
  assert.deepEqual(nudgeTab(ids, ['b', 'c'], 'b', 1), { order: null, unsplit: false, swap: true })
  assert.equal(nudgeTab(ids, ['b', 'c'], 'b', -1), null, 'leaving a group is a drag')
})

test('owner tabs are per Bot: switching swaps them; owner first, hover line says whose', () => {
  const items = [it('w1', 'web', 'a'), it('w2', 'web', 'b'), it('p1', 'botweb', 'a'), it('p2', 'botweb', 'b'), it('d', 'pane', 'a'), it('d2', 'pane', 'b'), it('br', 'browser', 'b')]
  const a = groupTabs(stripTabs(items, new Set(['a']))).map((i) => i.id), b = groupTabs(stripTabs(items, new Set(['b']))).map((i) => i.id)
  assert.deepEqual(a, ['w1', 'd', 'p1'], 'a\'s page, its panel, then a\'s browser')
  assert.deepEqual(b, ['w2', 'd2', 'p2'], 'b\'s own page, panel and browser (its followed item hides behind p2)')
  assert.deepEqual(stripTabs(items, new Set(['c'])), [], 'a Bot with no tabs has none of the others\'')
  assert.equal(ownerLine(it('w1', 'web', 'a')), 'In your browser')
  assert.equal(ownerLine(it('p1', 'botweb', 'a'), 'Schoolwork'), "In Schoolwork's browser")
  assert.equal(ownerLine(it('d', 'pane', 'a'), 'Schoolwork'), undefined)
})

test('tabsToClose picks the others or the tabs to the right', () => {
  const ids = ['a', 'b', 'c', 'd']
  assert.deepEqual(tabsToClose(ids, 'b', 'others'), ['a', 'c', 'd'])
  assert.deepEqual(tabsToClose(ids, 'b', 'right'), ['c', 'd'])
  assert.deepEqual(tabsToClose(ids, 'z', 'right'), [])
})

test('pinned tabs lead the strip and survive close others', () => {
  const pinned = new Set(['c'])
  assert.deepEqual(pinnedFirst([{ id: 'a' }, { id: 'b' }, { id: 'c' }], pinned).map((t) => t.id), ['c', 'a', 'b'])
  assert.deepEqual(tabsToClose(['c', 'a', 'b'], 'a', 'others', pinned), ['b'])
})

test('multi-select: shift ranges in strip order, cmd toggles, menu actions cover the selection', () => {
  const ids = ['a', 'b', 'c', 'd']
  assert.deepEqual([...selectRange(ids, 'b', 'd')], ['b', 'c', 'd'])
  assert.deepEqual([...selectRange(ids, 'd', 'b')], ['b', 'c', 'd'])
  assert.deepEqual([...selectRange(ids, null, 'c')], ['c'])
  assert.deepEqual([...toggleSelect(new Set(), 'c', 'a')].sort(), ['a', 'c'], 'the tab in front joins the first cmd-click')
  assert.deepEqual([...toggleSelect(new Set(['a', 'c']), 'c', 'a')], ['a'])
  assert.deepEqual(menuTargets(ids, 'c', new Set(['d', 'c'])), ['c', 'd'])
  assert.deepEqual(menuTargets(ids, 'a', new Set(['d', 'c'])), ['a'], 'a tab outside the selection acts alone')
  assert.deepEqual(insertAfter(ids, 'b', 'n'), ['a', 'b', 'n', 'c', 'd'])
})
