import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampRatio, itemFor, loadState, sanitizeState, saveState, shownIds, stageInit, stageReducer, viewingItem, RATIO_DEFAULT, type OpenItem, type StageAction, type StageState } from '../renderer/src/lib/stage'
import { heldIds, KEEP_KINDS, keptTabs, touchMru, WEB_CAP } from '../renderer/src/lib/tabKeep'

const f = (ref: string, botId = 'a', title = ref): OpenItem => ({ kind: 'file', ref, botId, title })
const run = (acts: StageAction[], s: StageState = stageInit): StageState => acts.reduce(stageReducer, s)
const open = (item: OpenItem, o: { beside?: boolean; focus?: boolean } = {}): StageAction => ({ t: 'open', item, ...o })
const ids = (s: StageState) => s.items.map((i) => i.id)

test('hidden until something opens; opening again focuses, never duplicates', () => {
  assert.equal(stageInit.shown, false)
  const s = run([open(f('1')), open(f('2')), open(f('1'))])
  assert.deepEqual(ids(s), ['file:1', 'file:2'])
  assert.equal(s.current, 'file:1')
  assert.equal(s.shown, true)
})

test('open focus:false adds without showing; a browser item id includes its Bot', () => {
  const s = run([open(f('1'), { focus: false })])
  assert.equal(s.shown, false)
  assert.equal(s.current, null)
  const b = run([open({ kind: 'browser', ref: 'https://x.test/', botId: 'a', title: 'B' }), open({ kind: 'browser', ref: 'https://x.test/', botId: 'b', title: 'B' })])
  assert.equal(b.items.length, 2)
})

test('beside: an explicit split of two; a third beside replaces the group; focus never adds to it', () => {
  assert.deepEqual(shownIds(run([open(f('1'), { beside: true })])), ['file:1']) // nothing showing: a plain open
  let s = run([open(f('1')), open(f('2'), { beside: true })])
  assert.deepEqual(s.split?.ids, ['file:1', 'file:2'])
  assert.equal(s.current, 'file:2')
  s = run([open(f('3'), { beside: true })], s)
  assert.deepEqual(s.split?.ids, ['file:2', 'file:3'])
  s = run([{ t: 'focus', id: 'file:1' }], s) // outside the group: shown alone, group intact
  assert.deepEqual(s.split?.ids, ['file:2', 'file:3'])
  assert.deepEqual(shownIds(s), ['file:1'])
  s = run([{ t: 'close', id: 'file:2' }], s)
  assert.equal(s.split, null)
  assert.equal(s.current, 'file:1')
})

test('close lands on the most recent item; closing the last hides the Stage', () => {
  let s = run([open(f('1')), open(f('2')), open(f('3')), { t: 'focus', id: 'file:1' }, { t: 'focus', id: 'file:3' }])
  s = run([{ t: 'close', id: 'file:3' }], s)
  assert.equal(s.current, 'file:1')
  s = run([{ t: 'close', id: 'file:1' }, { t: 'close', id: 'file:2' }], s)
  assert.equal(s.current, null)
  assert.equal(s.shown, false)
  assert.equal(s.items.length, 0)
})

test('hide keeps the items; focus shows again', () => {
  let s = run([open(f('1')), open(f('2')), open(f('3')), { t: 'hide' }])
  assert.equal(s.shown, false)
  assert.equal(s.items.length, 3)
  s = run([{ t: 'focus', id: 'file:1' }], s)
  assert.equal(s.shown, true)
  assert.equal(s.current, 'file:1')
})

test('reopen brings back the newest closed tab of this Bot, in front, and shows a hidden Stage', () => {
  const g = (n: string, botId = 'a'): OpenItem => ({ ...f(n), botId })
  let s = run([open(g('1')), open(g('2')), open(g('3', 'b')), { t: 'close', id: 'file:2' }, { t: 'close', id: 'file:3' }, { t: 'close', id: 'file:1' }])
  assert.equal(s.shown, false)
  assert.deepEqual(s.closed.map((i) => i.id), ['file:1', 'file:3', 'file:2'])
  s = run([{ t: 'reopen', own: (i) => i.botId === 'a' }], s)
  assert.equal(s.current, 'file:1'); assert.equal(s.shown, true)
  s = run([{ t: 'reopen', own: (i) => i.botId === 'a' }], s)
  assert.equal(s.current, 'file:2')
  assert.deepEqual(s.closed.map((i) => i.id), ['file:3'], 'the other Bot\'s tab stays in the stack')
  assert.equal(run([{ t: 'reopen', own: (i) => i.botId === 'a' }], s), s, 'nothing of this Bot left: unchanged')
})

test('closed stack: capped at 10, a blank New tab and the Bot\'s own pages are never kept', () => {
  const many = Array.from({ length: 12 }, (_, n) => f(String(n)))
  let s = run(many.map((m) => open(m)))
  s = run(many.map((_, n) => ({ t: 'close' as const, id: `file:${n}` })), s)
  assert.equal(s.closed.length, 10)
  assert.equal(s.closed[0]!.id, 'file:11')
  const blank: OpenItem = { kind: 'newtab', ref: 'x', botId: 'a', title: 'New tab' }
  const bw: OpenItem = { kind: 'botweb', ref: 'y', botId: 'a', title: 'Page' }
  s = run([open(blank), open(bw), { t: 'close', id: 'newtab:x' }, { t: 'close', id: 'botweb:y' }])
  assert.deepEqual(s.closed, [])
})

test('replace swaps a blank item in place, or focuses the one that already exists', () => {
  const blank: OpenItem = { kind: 'web', ref: 'w1', botId: 'a', title: 'New page' }
  let s = run([open(f('1')), open(blank), { t: 'replace', id: 'web:w1', item: f('2') }])
  assert.deepEqual(ids(s), ['file:1', 'file:2'])
  assert.equal(s.current, 'file:2')
  s = run([open(blank), { t: 'replace', id: 'web:w1', item: f('1') }], s)
  assert.deepEqual(ids(s), ['file:1', 'file:2'])
  assert.equal(s.current, 'file:1')
})

test('patch changes title, dirty and payload only; keep drops items by rule', () => {
  let s = run([open(f('1', 'a')), open(f('2', 'b'))])
  const same = run([{ t: 'patch', id: 'file:1', patch: { title: '1' } }], s)
  assert.equal(same, s)
  s = run([{ t: 'patch', id: 'file:1', patch: { dirty: true } }], s)
  assert.equal(s.items[0]!.dirty, true)
  s = run([{ t: 'keep', keep: (i) => i.botId === 'a' }], s)
  assert.deepEqual(ids(s), ['file:1'])
})

test('ratio is clamped', () => {
  assert.equal(clampRatio(0.1), 0.3)
  assert.equal(clampRatio(0.9), 0.75)
  assert.equal(run([{ t: 'ratio', ratio: 0.2 }]).ratio, 0.3)
})

test('itemFor maps viewer items; viewingItem reads what is on show for a Bot', () => {
  assert.equal(itemFor({ type: 'canvas', id: 'c', title: 'C' }, 'a').kind, 'canvas')
  assert.equal(itemFor({ type: 'doc', id: 'd', title: 'D' }, 'a').kind, 'canvas')
  assert.equal(itemFor({ type: 'attachment', id: 'x', title: 'X' }, 'a').kind, 'file')
  for (const type of ['meeting', 'ui', 'preview'] as const) assert.equal(itemFor({ type, id: 'x', title: 'x' }, 'a').kind, 'viewer')
  assert.equal(itemFor({ type: 'code', id: 's1', title: 'x' }, 'a').kind, 'code') // a coding session is a tab of its own
  assert.equal(itemFor({ type: 'code', id: 'diff:s1', title: 'x' }, 'a').kind, 'viewer')
  const s = run([open(itemFor({ type: 'file', id: 'f', title: 'F', version: 3 }, 'a'))])
  assert.equal(viewingItem(s, 'a')?.id, 'f')
  assert.equal(viewingItem(s, 'b'), null)
  assert.equal(viewingItem({ ...s, shown: false }, 'a'), null) // a hidden Stage shows nothing
})

const mem = (init: Record<string, string> = {}) => { const m = { ...init }; return { getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => void (m[k] = v), removeItem: (k: string) => void delete m[k], m } }

test('persistence round-trips and drops the dirty flag', () => {
  const st = mem()
  const s = run([open(f('1')), open(f('2'), { beside: true }), { t: 'patch', id: 'file:1', patch: { dirty: true } }])
  saveState(s, st)
  const back = loadState(st)
  assert.deepEqual(back.split?.ids, ['file:1', 'file:2'])
  assert.equal(back.current, 'file:2')
  assert.equal(back.items[0]!.dirty, undefined)
  assert.equal(back.shown, true)
})

test('the old workbench state migrates: tabs that map stay, the rest drop', () => {
  const old = { v: 2, tabs: [
    { id: 'x', kind: 'canvas', ref: 'canvas:c', botId: 'a', title: 'Board', pinned: true },
    { id: 'y', kind: 'new', ref: 'n1', botId: 'a', title: 'New page' },
    { id: 'z', kind: 'history', ref: 's1', botId: 'a', title: 'Old' },
    { id: 'w', kind: 'thread', ref: 't1', botId: 'a', title: 'Gone' },
    { kind: 'file' },
  ], focus: { kind: 'tab', tabId: 'canvas:canvas:c' }, layout: { dir: 'row', ratio: 0.5, a: { src: { kind: 'tab', tabId: 'canvas:canvas:c' } }, b: { src: { kind: 'tab', tabId: 'history:s1' } } }, last: { a: 'canvas:canvas:c' } }
  const st = mem({ 'boathouse.workbench': JSON.stringify(old) })
  const s = loadState(st)
  assert.deepEqual(ids(s), ['canvas:canvas:c', 'history:s1'])
  assert.deepEqual(s.split?.ids, ['canvas:canvas:c', 'history:s1'])
  assert.equal(s.current, 'canvas:canvas:c')
  assert.equal(s.shown, true)
  assert.equal(st.getItem('boathouse.workbench'), null) // read once, then gone
  // a state whose focus was a Bot's chat pane has no Stage item to show
  const chatFocus = sanitizeState({ tabs: [{ kind: 'canvas', ref: 'canvas:c', botId: 'a', title: 'B' }], focus: { kind: 'main', botId: 'a' }, layout: null })
  assert.equal(chatFocus.shown, false)
  assert.equal(chatFocus.ratio, RATIO_DEFAULT)
  assert.deepEqual(sanitizeState('junk'), stageInit)
})

test('web keep-alive cap is still 12 and discards the least recently viewed', () => {
  assert.equal(WEB_CAP, 12)
  assert.ok(KEEP_KINDS.has('web'))
  const items = Array.from({ length: 15 }, (_, i) => ({ id: `web:${i}`, kind: 'web' }))
  let mru: string[] = []
  for (const i of items) mru = touchMru(mru, [i.id])
  const kept = keptTabs({ tabs: items, shown: ['web:14'], mru })
  assert.equal(kept.length, 11) // 12 live pages including the shown one
  assert.ok(!kept.includes('web:0'))
})

test('the migration writes boathouse.stage before it drops the old key, so a quit before any change loses nothing', () => {
  const old = { v: 2, tabs: [{ kind: 'canvas', ref: 'canvas:c', botId: 'a', title: 'Board' }], focus: 'canvas:canvas:c', layout: null, last: {} }
  const st = mem({ 'boathouse.workbench': JSON.stringify(old) })
  const first = loadState(st) // no dispatch after this: the app quits
  assert.equal(first.items.length, 1)
  assert.notEqual(st.getItem('boathouse.stage'), null)
  assert.equal(st.getItem('boathouse.workbench'), null)
  const second = loadState(st) // next launch
  assert.deepEqual(second.items.map((i) => i.id), ['canvas:canvas:c'])
  assert.equal(second.current, 'canvas:canvas:c')
  assert.equal(second.shown, true)
  // a write that does not take keeps the old key for the next try
  const full = { ...mem({ 'boathouse.workbench': JSON.stringify(old) }), setItem: () => { throw new Error('quota') } }
  assert.equal(loadState(full).items.length, 1)
  assert.notEqual(full.getItem('boathouse.workbench'), null)
})

test('a held Bot page stays mounted while hidden; a free one does not', () => {
  const items = [{ id: 'botweb:k1', kind: 'botweb', ref: 'k1' }, { id: 'botweb:k2', kind: 'botweb', ref: 'k2' }, { id: 'file:f', kind: 'file', ref: 'f' }]
  assert.deepEqual(heldIds(items, { k1: true, k2: false }), ['botweb:k1'])
  assert.deepEqual(heldIds(items, {}), [])
})

test('Focus page: full toggles, shows the Stage, and ends when the Stage hides or the last item closes', () => {
  let s = run([open(f('1')), { t: 'full' }])
  assert.equal(s.full, true)
  assert.equal(run([{ t: 'full' }], s).full, false)
  assert.equal(run([{ t: 'full', on: true }], s), s) // already on: no change
  assert.equal(run([{ t: 'hide' }], s).full, false)
  s = run([{ t: 'close', id: 'file:1' }], s)
  assert.equal(s.full, false)
  assert.equal(s.shown, false)
  const alone = run([{ t: 'full', on: true }]) // from nothing: the Stage opens (empty), the chat strips
  assert.equal(alone.shown, true)
  assert.equal(saveAndLoadFull(alone), true) // a maximized panel comes back after a restart (T3 saves it per thread; P102)
})

function saveAndLoadFull(s: StageState): boolean {
  const m: Record<string, string> = {}
  const st = { getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => void (m[k] = v), removeItem: (k: string) => void delete m[k] }
  saveState({ ...run([open(f('1'))]), full: true }, st)
  void s
  return loadState(st).full
}

test('a page with a very long title cannot push the saved state past the store quota', () => {
  const st = mem()
  const items = Array.from({ length: 30 }, (_, i) => ({ kind: 'web', ref: `r${i}`, botId: 'a', title: 'T'.repeat(300_000) }))
  const s = run(items.map((item) => open(item as OpenItem)))
  saveState(s, st)
  const raw = st.getItem('boathouse.stage')!
  assert.ok(raw.length < 100_000, `${raw.length}`)
  const back = loadState(st)
  assert.equal(back.items.length, 30)
  assert.ok(back.items.every((i) => i.title.length <= 200))
})

// ---- split tabs: the model behind the chip menu, tab drag, divider and ⌘⇧\ ----
const three = () => run([open(f('1')), open(f('2')), open(f('3'))]) // 3 focused, mru 3 2 1

test('split: the dragged or chosen tab goes on its side of the focused one and takes focus', () => {
  let s = run([{ t: 'split', id: 'file:1', side: 'left' }], three())
  assert.deepEqual(s.split?.ids, ['file:1', 'file:3'])
  assert.equal(s.current, 'file:1')
  assert.deepEqual(shownIds(s), ['file:1', 'file:3'])
  s = run([{ t: 'split', id: 'file:2' }], three()) // default side: right
  assert.deepEqual(s.split?.ids, ['file:3', 'file:2'])
})

test('split with the focused tab itself pairs it with the one viewed before; nothing to pair is a no-op', () => {
  const s = run([{ t: 'split', id: 'file:3', side: 'right' }], three())
  assert.deepEqual(s.split?.ids, ['file:2', 'file:3'])
  const one = run([open(f('1'))])
  assert.equal(run([{ t: 'split', id: 'file:1' }], one), one)
  assert.equal(run([{ t: 'split', id: 'file:9' }], three()).split, null)
})

test('split with `with` and `focus`: the previous-tab shortcut keeps the current tab focused', () => {
  const s = run([{ t: 'split', id: 'file:2', with: 'file:3', side: 'left', focus: 'file:3' }], three())
  assert.deepEqual(s.split?.ids, ['file:2', 'file:3'])
  assert.equal(s.current, 'file:3')
})

test('swap flips the sides, unsplit keeps both tabs open, focus stays', () => {
  let s = run([open(f('1')), open(f('2'), { beside: true }), { t: 'swap' }])
  assert.deepEqual(s.split?.ids, ['file:2', 'file:1'])
  assert.equal(s.current, 'file:2')
  s = run([{ t: 'unsplit' }], s)
  assert.equal(s.split, null)
  assert.equal(s.items.length, 2)
  assert.equal(run([{ t: 'swap' }], s), s)
})

test('closing the focused side ends the split and leaves the other side focused', () => {
  const s = run([open(f('1')), open(f('2'), { beside: true }), { t: 'close', id: 'file:2' }])
  assert.equal(s.split, null)
  assert.equal(s.current, 'file:1')
  assert.deepEqual(shownIds(s), ['file:1'])
})

test('focus moves between the two sides without changing the split', () => {
  const s = run([open(f('1')), open(f('2'), { beside: true }), { t: 'focus', id: 'file:1' }])
  assert.deepEqual(s.split?.ids, ['file:1', 'file:2'])
  assert.equal(s.current, 'file:1')
})

test('half is clamped, and persists with the split across a reload', () => {
  assert.equal(run([{ t: 'half', half: 0.05 }]).half, 0.2)
  assert.equal(run([{ t: 'half', half: 0.95 }]).half, 0.8)
  const st = mem()
  saveState(run([open(f('1')), open(f('2'), { beside: true }), { t: 'half', half: 0.35 }, { t: 'swap' }]), st)
  const back = loadState(st)
  assert.deepEqual(back.split?.ids, ['file:2', 'file:1'])
  assert.equal(back.half, 0.35)
  assert.equal(sanitizeState({ items: [], half: 'x' }).half, 0.5)
})

// ---- per-Bot tab sets ----
const web = (ref: string, botId: string): OpenItem => ({ kind: 'web', ref, botId, title: ref })

test('move: a web page joins another Bot; it leaves the front, falling back to what that Bot had before; a split holding it ends', () => {
  let s = run([open(web('1', 'a')), open(web('2', 'a')), open(web('3', 'b')), { t: 'focus', id: 'web:2' }])
  s = run([{ t: 'move', id: 'web:2', botId: 'b' }], s)
  assert.equal(s.items.find((i) => i.id === 'web:2')!.botId, 'b')
  assert.equal(s.current, 'web:1', 'what Bot a had in front before')
  const only = run([open(web('1', 'a')), { t: 'move', id: 'web:1', botId: 'b' }])
  assert.equal(only.current, null)
  assert.equal(only.shown, false)
  const sp = run([open(web('1', 'a')), open(web('2', 'a'), { beside: true }), { t: 'move', id: 'web:2', botId: 'b' }])
  assert.equal(sp.split, null)
  assert.equal(run([{ t: 'move', id: 'file:x', botId: 'b' }], s), s, 'no such tab: nothing')
  assert.equal(run([{ t: 'move', id: 'web:1', botId: 'a' }], s), s, 'to its own Bot: nothing')
})

test('move: canvases, files and sessions move too; tabs tied to one Bot never do', () => {
  const cv: OpenItem = { kind: 'canvas', ref: 'canvas:c1', botId: 'a', title: 'C' }
  let s = run([open(f('1')), open(cv), { t: 'move', id: 'canvas:canvas:c1', botId: 'b' }])
  assert.equal(s.items.find((i) => i.id === 'canvas:canvas:c1')!.botId, 'b')
  assert.equal(s.current, 'file:1', 'focus stays with the Bot it left')
  s = run([{ t: 'move', id: 'file:1', botId: 'b' }], s)
  assert.equal(s.items.find((i) => i.id === 'file:1')!.botId, 'b')
  for (const kind of ['pane', 'computer', 'browser', 'botweb']) {
    const t = run([open({ kind, ref: 'x', botId: 'a', title: 'T' })])
    assert.equal(run([{ t: 'move', id: t.items[0]!.id, botId: 'b' }], t), t, kind)
  }
})

test('split restore on a Bot switch can be quiet: a hidden Stage stays hidden', () => {
  const base = run([open(f('1')), open(f('2')), { t: 'hide' }])
  const s = run([{ t: 'split', id: 'file:1', with: 'file:2', side: 'left', quiet: true }], base)
  assert.deepEqual(s.split?.ids, ['file:1', 'file:2'])
  assert.equal(s.shown, false)
})

// ---- a split is a group: leaving it keeps it, coming back restores it ----
test('group: a tab outside it fills the Stage and the group (sides, divider, focus) waits; either member brings it back', () => {
  let s = run([{ t: 'split', id: 'file:1', with: 'file:2', side: 'left', focus: 'file:2' }, { t: 'half', half: 0.3 }], three())
  s = run([{ t: 'focus', id: 'file:3' }], s)
  assert.deepEqual(shownIds(s), ['file:3'])
  assert.deepEqual(s.split?.ids, ['file:1', 'file:2'])
  assert.equal(s.half, 0.3)
  s = run([{ t: 'focus', id: 'file:1' }], s)
  assert.deepEqual(shownIds(s), ['file:1', 'file:2'])
  assert.equal(s.half, 0.3)
})

test('group: a new tab opened from outside never joins it', () => {
  let s = run([{ t: 'split', id: 'file:1', with: 'file:2', side: 'left' }, { t: 'focus', id: 'file:3' }], three())
  s = run([open(f('4'))], s)
  assert.deepEqual(s.split?.ids, ['file:1', 'file:2'])
  assert.deepEqual(shownIds(s), ['file:4'])
  s = run([{ t: 'replace', id: 'file:4', item: f('5') }], s)
  assert.deepEqual(s.split?.ids, ['file:1', 'file:2'])
  assert.deepEqual(shownIds(s), ['file:5'])
})

test('group: closing one tab dissolves it, even while another tab is in front', () => {
  let s = run([{ t: 'split', id: 'file:1', with: 'file:2', side: 'left' }, { t: 'focus', id: 'file:3' }], three())
  s = run([{ t: 'close', id: 'file:2' }], s)
  assert.equal(s.split, null)
  assert.equal(s.current, 'file:3')
})

test('group: persists while a tab outside it is in front', () => {
  const st = mem()
  saveState(run([{ t: 'split', id: 'file:1', with: 'file:2', side: 'left' }, { t: 'focus', id: 'file:3' }], three()), st)
  const back = loadState(st)
  assert.deepEqual(back.split?.ids, ['file:1', 'file:2'])
  assert.equal(back.current, 'file:3')
})

test('saved owner web pages keep the Bot they were opened in; one saved without a Bot loads with none (Stage files it under the main Bot)', () => {
  const saved = { v: 3, items: [{ kind: 'web', ref: 'w1', botId: 'a', title: 'X' }, { kind: 'web', ref: 'w2', botId: 'b', title: 'Y' }, { kind: 'web', ref: 'w3', title: 'Z' }, { kind: 'file', ref: 'f', title: 'F' }], current: null, shown: false }
  const s = sanitizeState(saved)
  assert.deepEqual(s.items.map((i) => [i.id, i.botId]), [['web:w1', 'a'], ['web:w2', 'b'], ['web:w3', '']])
  const moved = run([{ t: 'move', id: 'web:w3', botId: 'main' }], s)
  assert.equal(moved.items.find((i) => i.id === 'web:w3')!.botId, 'main')
})

test('deleting a Bot closes its web tabs too; move re-files a tab to another Bot', () => {
  let s = run([{ t: 'open', item: { kind: 'web', ref: 'w1', botId: 'a', title: 'A' } }, { t: 'open', item: { kind: 'web', ref: 'w2', botId: 'b', title: 'B' } }], stageInit)
  assert.deepEqual(run([{ t: 'keep', keep: (i) => i.botId === 'b' }], s).items.map((i) => i.id), ['web:w2'])
  s = run([{ t: 'move', id: 'web:w1', botId: 'b' }], s)
  assert.deepEqual(s.items.map((i) => i.botId), ['b', 'b'])
})

test('a preview tab is replaced by the next preview until it is kept', () => {
  const p = (ref: string): OpenItem => ({ ...f(ref), preview: true })
  const s = run([open(p('1')), open(p('2'))])
  assert.deepEqual(ids(s), ['file:2'])
  const kept = run([{ t: 'pin', id: 'file:2' }, open(p('3'))], s)
  assert.deepEqual(ids(kept), ['file:2', 'file:3'])
  assert.deepEqual(ids(run([open(p('4'))], kept)), ['file:2', 'file:4']) // only the preview one is replaced
  assert.equal(run([open(f('3'))], kept).items.find((i) => i.id === 'file:3')?.preview, undefined) // opening it for real keeps it
  assert.equal(run([{ t: 'patch', id: 'file:3', patch: { dirty: true } }], kept).items.find((i) => i.id === 'file:3')?.preview, undefined) // unsaved edits keep it
})
