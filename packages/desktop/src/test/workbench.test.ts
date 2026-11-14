import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gutters, leafRects, leaves, place, ratioBounds, dropZoneAt, PANE_MIN_W, type TileNode } from '../renderer/src/lib/tiles'
import { registerTabKind, tabIcon, tabKindOf, tabTitle } from '../renderer/src/lib/tabKinds'
import { itemTab, lastTabOf, mainPaneId, paneTab, sourceOf, loadState, sanitizeState, saveState, shownTabs, viewingItem, wbInit, wbReducer, type OpenTab, type WbAction, type WbState } from '../renderer/src/lib/workbench'

const th = (ref: string, botId = 'a', title = ref): OpenTab => ({ kind: 'thread', ref, botId, title })
const run = (acts: WbAction[], s: WbState = wbInit): WbState => acts.reduce(wbReducer, s)
const open = (tab: OpenTab, o: { beside?: boolean; focus?: boolean } = {}): WbAction => ({ t: 'open', tab, ...o })
const ids = (s: WbState) => s.tabs.map((t) => t.id)

test('open: a tab appears once; opening again focuses it; a Bot\'s tabs stay together', () => {
  const s = run([open(th('t1', 'a')), open(th('t2', 'b')), open(th('t3', 'a')), open(th('t2', 'b'))])
  assert.deepEqual(ids(s), ['thread:t1', 'thread:t3', 'thread:t2'])
  assert.equal(s.focus, 'thread:t2')
  assert.equal(lastTabOf(s, 'a')?.id, 'thread:t3') // each Bot's last focused tab
})

test('open: two threads of the same Bot are two tabs; same file for two Bots is one tab', () => {
  const s = run([open(th('t1')), open(th('t2')), open({ kind: 'file', ref: 'file:f', botId: 'a', title: 'f' }), open({ kind: 'file', ref: 'file:f', botId: 'b', title: 'f2' })])
  assert.equal(s.tabs.length, 3)
  assert.equal(s.tabs.find((t) => t.kind === 'file')?.title, 'f2')
})

test('open focus:false keeps the focus; beside splits right', () => {
  let s = run([open(th('t1')), open(th('t2'), { focus: false })])
  assert.equal(s.focus, 'thread:t1')
  s = run([open(th('t2'), { beside: true })], s)
  assert.deepEqual(shownTabs(s), ['thread:t1', 'thread:t2'])
  assert.equal(s.focus, 'thread:t2')
})

test('focus on an untiled tab replaces the focused pane; a tiled one just takes focus', () => {
  let s = run([open(th('t1')), open(th('t2')), open(th('t3'))])
  s = run([{ t: 'drop', id: 'thread:t2', target: 'thread:t3', zone: 'right' }], s)
  assert.deepEqual(shownTabs(s), ['thread:t3', 'thread:t2'])
  s = run([{ t: 'focus', id: 'thread:t1' }], s)
  assert.ok(shownTabs(s).includes('thread:t1') && !shownTabs(s).includes('thread:t2'))
  s = run([{ t: 'focus', id: 'thread:t3' }], s)
  assert.equal(s.focus, 'thread:t3')
  assert.equal(shownTabs(s).length, 2)
})

test('drop: five zones; center swaps; cap of four panes', () => {
  let s = run([open(th('t1')), open(th('t2')), open(th('t3')), open(th('t4')), open(th('t5'))])
  s = run([{ t: 'focus', id: 'thread:t1' }, { t: 'drop', id: 'thread:t2', target: 'thread:t1', zone: 'right' }, { t: 'drop', id: 'thread:t3', target: 'thread:t2', zone: 'bottom' }, { t: 'drop', id: 'thread:t4', target: 'thread:t1', zone: 'left' }], s)
  assert.equal(shownTabs(s).length, 4)
  const before = s
  s = run([{ t: 'drop', id: 'thread:t5', target: 'thread:t1', zone: 'top' }], s)
  assert.equal(s, before) // fifth pane refused
  s = run([{ t: 'drop', id: 'thread:t5', target: 'thread:t1', zone: 'center' }], s) // center swaps even at the cap
  assert.ok(shownTabs(s).includes('thread:t5') && !shownTabs(s).includes('thread:t1'))
  assert.equal(s.tabs.length, 5) // the swapped-out tab stays in the strip
})

test('drop: a single pane center drop is a focus change; onto itself is refused', () => {
  let s = run([open(th('t1')), open(th('t2'))])
  s = run([{ t: 'drop', id: 'thread:t2', target: 'thread:t1', zone: 'center' }], s)
  assert.equal(s.layout, null)
  assert.equal(s.focus, 'thread:t2')
  const same = run([{ t: 'drop', id: 'thread:t2', target: 'thread:t2', zone: 'left' }], s)
  assert.equal(same, s)
})

test('close: focus moves to a neighbour of the same Bot; the pane closes with its tab; one pane left ends the split', () => {
  let s = run([open(th('a1', 'a')), open(th('b1', 'b')), open(th('a2', 'a'))])
  s = run([{ t: 'close', id: 'thread:a2' }], s)
  assert.equal(s.focus, 'thread:a1')
  s = run([open(th('b1', 'b'), { beside: true })], s)
  assert.equal(shownTabs(s).length, 2)
  s = run([{ t: 'close', id: 'thread:b1' }], s)
  assert.equal(s.layout, null)
  assert.equal(s.focus, 'thread:a1')
  assert.equal(run([{ t: 'close', id: 'thread:a1' }], s).focus, 'main:a') // the last tab: the Bot's Main chat
})

test('closePane leaves the tab in the strip; exitSplit keeps the focused pane', () => {
  let s = run([open(th('t1')), open(th('t2'), { beside: true })])
  s = run([{ t: 'closePane', id: 'thread:t2' }], s)
  assert.equal(s.tabs.length, 2)
  assert.equal(s.layout, null)
  assert.equal(s.focus, 'thread:t1')
  s = run([open(th('t2'), { beside: true }), { t: 'exitSplit' }], s)
  assert.equal(s.layout, null)
  assert.equal(s.focus, 'thread:t2')
})

test('move, pin, step, nth', () => {
  let s = run([open(th('t1')), open(th('t2')), open(th('t3'))])
  s = run([{ t: 'move', id: 'thread:t3', before: 'thread:t1' }], s)
  assert.deepEqual(ids(s), ['thread:t3', 'thread:t1', 'thread:t2']) // dragged left: it takes the target's place
  s = run([{ t: 'pin', id: 'thread:t2' }], s)
  assert.equal(ids(s)[0], 'thread:t2') // pinned tabs lead the strip
  assert.equal(s.tabs[0]!.pinned, true)
  s = run([{ t: 'focus', id: ids(s).at(-1)! }, { t: 'step', dir: 1 }], s)
  assert.equal(s.focus, ids(s)[0])
  s = run([{ t: 'nth', n: 2 }], s)
  assert.equal(s.focus, ids(s)[1])
  assert.equal(run([{ t: 'nth', n: 9 }], s), s)
})

test('keep drops tabs (and their panes) that fail the test', () => {
  const s = run([open(th('t1', 'a')), open(th('t2', 'gone')), { t: 'keep', keep: (t) => t.botId !== 'gone' }])
  assert.deepEqual(ids(s), ['thread:t1'])
})

test('patch: title and dirty; unchanged patches keep the same state object', () => {
  let s = run([open({ kind: 'file', ref: 'file:1', botId: 'a', title: 'x' })])
  s = run([{ t: 'patch', id: 'file:file:1', patch: { dirty: true, title: 'y' } }], s)
  assert.equal(s.tabs[0]!.dirty, true)
  assert.equal(run([{ t: 'patch', id: 'file:file:1', patch: { dirty: true } }], s), s)
})

test('persistence: round trip, dropped garbage, unsaved flag not stored', () => {
  const store = new Map<string, string>()
  const st = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  let s = run([open(th('t1')), open(th('t2'), { beside: true }), { t: 'patch', id: 'thread:t2', patch: { dirty: true } }])
  saveState(s, st)
  const back = loadState(st)
  assert.deepEqual(shownTabs(back), ['thread:t1', 'thread:t2'])
  assert.equal(back.tabs[1]!.dirty, undefined)
  assert.equal(back.focus, 'thread:t2')
  const bad = sanitizeState({ tabs: [{ kind: 'thread', ref: 'x', botId: 'a' }, { kind: 'thread', ref: 'x', botId: 'a' }, { nope: 1 }, null], focus: 'zzz', layout: { dir: 'row', ratio: 0.5, a: { bot: 'thread:x' }, b: { bot: 'missing' } }, last: { a: 'thread:x', b: 'thread:x' } })
  assert.equal(bad.tabs.length, 1)
  assert.equal(bad.focus, 'thread:x')
  assert.equal(bad.layout, null)
  assert.deepEqual(bad.last, { a: 'thread:x' })
  s = wbInit
  saveState(s, st)
  assert.equal(store.size, 0)
  assert.equal(loadState({ ...st, getItem: () => '{not json' }).tabs.length, 0)
})

test('itemTab maps viewer items; meeting, code and ui stay in the side pane', () => {
  assert.equal(itemTab({ type: 'canvas', id: 'c', title: 'C' }, 'a')?.kind, 'canvas')
  assert.equal(itemTab({ type: 'doc', id: 'd', title: 'D' }, 'a')?.kind, 'canvas')
  assert.equal(itemTab({ type: 'file', id: 'f', title: 'F' }, 'a')?.kind, 'file')
  assert.equal(itemTab({ type: 'attachment', id: 'f', title: 'F' }, 'a')?.kind, 'file')
  for (const type of ['meeting', 'code', 'ui'] as const) assert.equal(itemTab({ type, id: 'x', title: 'x' }, 'a'), null)
  const s = run([open(itemTab({ type: 'file', id: 'f', title: 'F', version: 3 }, 'a')!)])
  assert.equal(viewingItem(s, 'a')?.id, 'f')
  assert.equal(viewingItem(s, 'b'), null)
})

test('tabKinds registry: register, replace, icon and title fallbacks', () => {
  const C = () => null
  registerTabKind({ kind: 'x-test', icon: 'file', component: C })
  assert.equal(tabKindOf('x-test')?.component, C)
  const tab = { id: 'x-test:1', kind: 'x-test', botId: 'a', ref: '1', title: '' }
  assert.equal(tabTitle(tab), 'x-test')
  assert.equal(tabIcon(tab), 'file')
  const D = () => null
  registerTabKind({ kind: 'x-test', icon: (t) => (t.dirty ? 'edit' : 'globe'), title: () => 'Named', component: D })
  assert.equal(tabKindOf('x-test')?.component, D) // the last registration wins
  assert.equal(tabIcon({ ...tab, dirty: true }), 'edit')
  assert.equal(tabTitle(tab), 'Named')
  assert.equal(tabIcon({ ...tab, kind: 'nope' }), 'file')
})

test('tiles: place, gutters, ratioBounds, dropZoneAt', () => {
  const two = place(null, 'a', 'b', 'right')!
  assert.deepEqual(leaves(two), ['a', 'b'])
  assert.deepEqual(leaves(place(two, 'a', 'c', 'center')!), ['c', 'b'])
  assert.deepEqual(leaves(place(two, 'b', 'a', 'center')!).length, 1) // moving a onto b: a's old pane closes
  assert.equal(place(two, 'a', 'a', 'left'), two)
  assert.equal(place(two, 'zzz', 'c', 'left'), two)
  assert.equal(place(two, 'a', 'c', 'left', 2), two) // cap
  const three = place(two, 'b', 'c', 'bottom')!
  const g = gutters(three, 1000, 800)
  assert.equal(g.length, 2)
  assert.deepEqual(g.map((x) => x.dir).sort(), ['col', 'row'])
  const root = g.find((x) => x.path.length === 0)!
  assert.equal(root.x, 500)
  assert.equal(root.h, 800)
  const [lo, hi] = ratioBounds(three, [], 1000, 800)
  assert.ok(lo >= PANE_MIN_W / 1000 - 1e-9 && hi <= 1 - PANE_MIN_W / 1000 + 1e-9)
  // a side that holds two panes side by side needs room for both
  const wide = place(place(null, 'a', 'b', 'right'), 'b', 'c', 'right')!
  const [, hi2] = ratioBounds(wide, [], 1000, 800)
  assert.ok(hi2 <= 1 - (2 * PANE_MIN_W) / 1000 + 1e-9)
  assert.equal(Object.keys(leafRects(three as TileNode, 1000, 800)).length, 3)
  const box = { x: 0, y: 0, w: 300, h: 300 }
  assert.equal(dropZoneAt(150, 150, box), 'center')
  assert.equal(dropZoneAt(10, 150, box), 'left')
  assert.equal(dropZoneAt(150, 290, box), 'bottom')
})

const memStore = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }
// ---- the people-left, work-top model: Main chats are pane sources, never tabs ----
const main = (botId: string, beside = false): WbAction => ({ t: 'main', botId, ...(beside ? { beside } : {}) })

test('main: replaces the focused pane without making a tab; a Bot already showing is focused instead', () => {
  let s = run([open(th('t1', 'a')), main('a')])
  assert.equal(s.focus, 'main:a')
  assert.deepEqual(ids(s), ['thread:t1']) // the strip only holds work
  s = run([open(th('t2', 'b')), main('b'), { t: 'drop', id: mainPaneId('c'), target: 'main:b', zone: 'right' }], s) // two panes: b | c
  assert.deepEqual(shownTabs(s), ['main:b', 'main:c'])
  s = run([main('b'), main('a')], s) // b is showing: focus it; a replaces the focused pane (b)
  assert.deepEqual(shownTabs(s), ['main:a', 'main:c'])
  const before = run([main('c')], s)
  assert.equal(before.focus, 'main:c')
  assert.deepEqual(shownTabs(before), ['main:a', 'main:c']) // focused the existing pane, replaced nothing
})

test('main beside: its own pane to the right; refused at the cap falls back to replacing', () => {
  let s = run([open(th('t1', 'a')), main('b', true)])
  assert.deepEqual(shownTabs(s), ['thread:t1', 'main:b'])
  assert.equal(s.focus, 'main:b')
  s = run([main('c', true), main('d', true), main('e', true)], s)
  assert.equal(shownTabs(s).length, 4)
  assert.ok(shownTabs(s).includes('main:e')) // at the cap it took the focused pane
})

test('closePane on a Main pane drops it when split; alone it does nothing', () => {
  let s = run([open(th('t1', 'a')), main('a')])
  assert.equal(run([{ t: 'closePane', id: 'main:a' }], s), s) // the only pane: nothing
  s = run([main('b', true)], s)
  s = run([{ t: 'closePane', id: 'main:b' }], s)
  assert.equal(s.layout, null)
  assert.equal(s.tabs.length, 1)
})

test('closing a tab returns its pane to the Bot: a neighbour tab, else its Main chat', () => {
  let s = run([open(th('t1', 'a')), open(th('t2', 'b'))])
  s = run([{ t: 'close', id: 'thread:t2' }], s)
  assert.equal(s.focus, 'main:b')
  assert.equal(paneTab(s, s.focus)?.botId, 'b')
})

test('a Main pane can be dropped on an edge or the center of any pane', () => {
  let s = run([open(th('t1', 'a')), open(th('t2', 'a'))])
  s = run([{ t: 'drop', id: 'main:b', target: 'thread:t2', zone: 'right' }], s)
  assert.deepEqual(shownTabs(s), ['thread:t2', 'main:b'])
  s = run([{ t: 'drop', id: 'main:c', target: 'thread:t2', zone: 'center' }], s) // center swaps the pane's content
  assert.deepEqual(shownTabs(s), ['main:c', 'main:b'])
  assert.equal(s.tabs.length, 2) // the swapped-out tab stays in the strip
})

test('step from a Main pane goes to the first or last tab', () => {
  const s = run([open(th('t1', 'a')), open(th('t2', 'a')), main('a')])
  assert.equal(run([{ t: 'step', dir: 1 }], s).focus, 'thread:t1')
  assert.equal(run([{ t: 'step', dir: -1 }], s).focus, 'thread:t2')
})

test('keep with bots: Main panes of deleted Bots go', () => {
  let s = run([open(th('t1', 'a')), main('b', true)])
  s = run([{ t: 'keep', keep: () => true, bots: (b) => b === 'a' }], s)
  assert.deepEqual(shownTabs(s), ['thread:t1'])
  assert.equal(run([main('x'), { t: 'keep', keep: () => true, bots: () => false }]).focus, null)
})

test('absorbMain: a Main pane already on screen becomes the Main thread tab, never a second pane', () => {
  const s = run([open(th('side', 'a')), main('a', true), { t: 'open', tab: th('main1', 'a'), absorbMain: true }])
  assert.deepEqual(ids(s), ['thread:side', 'thread:main1'])
  assert.deepEqual(shownTabs(s), ['thread:side', 'thread:main1']) // the pane's place, not an extra one
  assert.equal(s.focus, 'thread:main1')
  const lone = run([main('a'), { t: 'open', tab: th('main1', 'a'), absorbMain: true }])
  assert.deepEqual(shownTabs(lone), ['thread:main1'])
  assert.equal(run([{ t: 'open', tab: th('main1', 'a'), absorbMain: true }], s).tabs.length, 2) // already open: focus, no duplicate
})

test('absorbMain: a stale Main pane is removed when its tab already occupies another split pane', () => {
  const s = run([
    open(th('side', 'a')),
    open(th('main1', 'a'), { beside: true }),
    { t: 'drop', id: mainPaneId('a'), target: 'thread:main1', zone: 'right' },
    { t: 'open', tab: th('main1', 'a'), absorbMain: true },
  ])
  assert.deepEqual(shownTabs(s), ['thread:side', 'thread:main1'])
  assert.equal(s.focus, 'thread:main1')
})

test('persistence stores pane sources and reads the old tab-id format', () => {
  const st = memStore()
  const s = run([open(th('t1', 'a')), main('b', true)])
  saveState(s, st)
  const raw = JSON.parse(st.getItem('boathouse.workbench')!)
  assert.deepEqual(raw.focus, { kind: 'main', botId: 'b' })
  assert.deepEqual(raw.layout.b, { src: { kind: 'main', botId: 'b' } })
  assert.deepEqual(raw.layout.a, { src: { kind: 'tab', tabId: 'thread:t1' } })
  const back = loadState(st)
  assert.deepEqual(shownTabs(back), ['thread:t1', 'main:b'])
  assert.equal(back.focus, 'main:b')
  // old format: leaves are plain tab ids, focus a string
  const old = sanitizeState({ tabs: [{ kind: 'thread', ref: 'x', botId: 'a' }, { kind: 'thread', ref: 'y', botId: 'a' }], focus: 'thread:y', layout: { dir: 'row', ratio: 0.5, a: { bot: 'thread:x' }, b: { bot: 'thread:y' } }, last: {} })
  assert.deepEqual(shownTabs(old), ['thread:x', 'thread:y'])
  // a lone Main pane with no tabs is saved too
  const lone = memStore()
  saveState(run([main('a')]), lone)
  assert.equal(loadState(lone).focus, 'main:a')
  assert.deepEqual(sourceOf('main:a'), { kind: 'main', botId: 'a' })
})

test('persistence migrates legacy Browser ids in panes, focus, and last', () => {
  const ref = 'https://example.com/report'
  const legacy = `browser:${ref}`
  const state = sanitizeState({
    tabs: [
      { kind: 'browser', ref, botId: 'a', title: 'Report' },
      { kind: 'browser', ref, botId: 'b', title: 'Report' },
      { kind: 'browser', ref, botId: 'a', title: 'Duplicate' },
    ],
    focus: legacy,
    layout: { bot: legacy },
    last: { a: legacy },
  })
  assert.deepEqual(ids(state), [`browser:a:${ref}`, `browser:b:${ref}`])
  assert.deepEqual(shownTabs(state), [`browser:a:${ref}`])
  assert.equal(state.focus, `browser:a:${ref}`)
  assert.deepEqual(state.last, { a: `browser:a:${ref}` })
})
