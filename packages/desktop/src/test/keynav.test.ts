import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isKeyLetter, tabArrow, isNavMessage, isTypingTarget, keyAction, listIndex, msgStep, paneSwitchOk, sectionIndex, stepId, turnIndex } from '../renderer/src/lib/keynav'

/** A target whose closest() matches when any listed selector fragment appears in the query. */
const el = (...frags: string[]) => ({ closest: (s: string) => (frags.some((f) => s.includes(f)) ? {} : null) }) as unknown as EventTarget
const body = el()
const ev = (key: string, target: EventTarget | null = body, o: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target, ...o })
const act = (key: string, target?: EventTarget | null, o?: Parameters<typeof ev>[2], mac = true, modal = false) => keyAction(ev(key, target, o), mac, modal)

test('typing targets: inputs, editors and the terminal swallow every bare key', () => {
  for (const t of [el('textarea'), el('.cm-editor'), el('[data-md-editor]'), el('.xterm'), el('[role="textbox"]')]) {
    assert.equal(isTypingTarget(t), true)
    for (const k of ['w', 's', 'j', 'k', '?', ' ', 'Backspace', 'Enter', 'ArrowUp', 'ArrowDown']) assert.equal(act(k, t, k === '?' ? { shiftKey: true } : {}), null, k)
  }
  assert.equal(isTypingTarget(body), false)
  assert.equal(isTypingTarget(null), false)
})

test('W/S behave exactly like the arrows, case-insensitively', () => {
  assert.equal(act('w'), act('ArrowUp'))
  assert.equal(act('s'), act('ArrowDown'))
  assert.equal(act('W'), 'scroll-up')
  assert.equal(act('ArrowDown'), 'scroll-down')
})

test('arrows and W/S stay out of listboxes, menus and sliders', () => {
  for (const k of ['ArrowUp', 'ArrowDown', 'w', 's']) assert.equal(act(k, el('[role="listbox"]')), null)
  assert.equal(act('ArrowDown', el('[role="slider"]')), null)
  assert.equal(act('j', el('[role="listbox"]')), 'list-next') // J/K are not arrow keys
})

test('Space pages, but leaves buttons and links alone', () => {
  assert.equal(act(' '), 'page-down')
  assert.equal(act(' ', body, { shiftKey: true }), 'page-up')
  assert.equal(act(' ', el('button')), null)
  assert.equal(act('Enter', el('[data-nav-item]')), 'open')
  assert.equal(act('Enter', el('[data-nav-item]', 'button')), null) // a native button clicks itself
  assert.equal(act('Enter'), null)
})

test('bare keys never fire with a modifier or while a modal is open', () => {
  for (const k of ['w', 's', 'j', 'k', 'Backspace', ' ']) {
    assert.equal(act(k, body, { metaKey: true }, false), null)
    assert.equal(act(k, body, { ctrlKey: true }), null)
    assert.equal(act(k, body, { shiftKey: true }) === (k === ' ' ? 'page-up' : null), true, `shift ${k}`)
    assert.equal(act(k, body, {}, true, true), null, `modal ${k}`)
  }
  assert.equal(act('?', body, { shiftKey: true }), 'cheatsheet')
  assert.equal(act('?', body, { shiftKey: true }, true, true), null) // no stacking
  assert.equal(act('j', body, { altKey: true }), null)
})

test('Opt-Up/Down jump between turns', () => {
  assert.equal(act('ArrowUp', body, { altKey: true }), 'turn-prev')
  assert.equal(act('ArrowDown', body, { altKey: true }), 'turn-next')
  assert.equal(act('ArrowDown', el('textarea'), { altKey: true }), null)
})

test('KB-1: ⌘B, ⌘\\ and (Mac only) ⌃⌘S each hide the sidebar', () => {
  assert.equal(act('b', body, { metaKey: true }), 'hide-rail')
  assert.equal(act('\\', body, { metaKey: true }), 'hide-rail')
  assert.equal(act('s', body, { metaKey: true, ctrlKey: true }), 'hide-rail')
  assert.equal(act('s', body, { metaKey: true, ctrlKey: true }, false), null, 'no ⌃⌘S off the Mac')
  assert.equal(act('b', body, { ctrlKey: true }, false), 'hide-rail')
})

test('KB-1: with an editor focused, ⌘B stays bold but ⌘\\ (what the menu click replays) still hides the sidebar', () => {
  for (const t of [el('.cm-editor'), el('[data-md-editor]'), el('textarea')]) {
    assert.equal(act('b', t, { metaKey: true }), null, '⌘B is bold in an editor')
    assert.equal(act('\\', t, { metaKey: true }), 'hide-rail')
    assert.equal(act('\\', t, { ctrlKey: true }, false), 'hide-rail')
  }
})

test('Cmd combos map; Ctrl is not Cmd on the Mac', () => {
  assert.equal(act('f', body, { metaKey: true }), null, '⌘F is find-in-page on a web tab, nothing here')
  assert.equal(act('l', body, { metaKey: true }), 'focus-composer')
  assert.equal(act('b', body, { metaKey: true }), 'hide-rail', '⌘B hides the sidebar, ⌘\\ is its alias')
  assert.equal(act('b', el('.cm-editor'), { metaKey: true }), null, 'bold wins inside a document editor')
  assert.equal(act('b', body, { metaKey: true, shiftKey: true }), null, '⌘⇧B is the layout cycle, handled by the Stage')
  assert.equal(act('\\', body, { metaKey: true }), 'hide-rail')
  assert.equal(act('\\', el('.cm-editor'), { metaKey: true }), 'hide-rail', 'works while typing')
  assert.equal(act('\\', body, { metaKey: true, shiftKey: true }), null)
  assert.equal(act('\\', body, { ctrlKey: true }), null, 'Ctrl is not Cmd on the Mac')
  assert.equal(act('\\', body, { ctrlKey: true }, false), 'hide-rail')
  assert.equal(act('E', body, { metaKey: true, shiftKey: true }), 'files')
  assert.equal(act('N', body, { metaKey: true, shiftKey: true }), 'new-note')
  assert.equal(act('A', body, { metaKey: true, shiftKey: true }), 'focus-approval')
  assert.equal(act('ArrowUp', body, { metaKey: true, altKey: true }), 'agent-prev')
  assert.equal(act('ArrowDown', body, { metaKey: true, altKey: true }), 'agent-next')
  assert.equal(act('f', body, { ctrlKey: true }), null)
  assert.equal(act('p', body, { metaKey: true }), null) // no ⌘P
  assert.equal(act('k', body, { metaKey: true }), null) // ⌘K does nothing now
})

test('Cmd-L and the rest are not taken inside editors (their find, bold, italic)', () => {
  for (const k of ['f', 'l', 'b']) assert.equal(act(k, el('.cm-editor'), { metaKey: true }), null, k)
  assert.equal(act('f', el('[data-md-editor]'), { metaKey: true }), null)
  assert.equal(act('E', el('.cm-editor'), { metaKey: true, shiftKey: true }), null)
})

test('Ctrl-digits are sections on the Mac only', () => {
  assert.equal(act('1', body, { ctrlKey: true }), 'section:1')
  assert.equal(sectionIndex(act('3', body, { ctrlKey: true })), 2)
  for (const d of ['4', '5', '9']) assert.equal(act(d, body, { ctrlKey: true }), null, `Ctrl-${d}: only three sections exist`)
  assert.equal(sectionIndex(act('j')), null)
  assert.equal(act('1', body, { ctrlKey: true }, false), null) // Ctrl-1 picks an agent there
  assert.equal(act('1', body, { metaKey: true }), null) // Cmd-digit is the agent switch
  assert.equal(act('0', body, { ctrlKey: true }), null)
})

test('Ctrl-Tab is the Stage\'s (next tab); keynav leaves it alone', () => {
  assert.equal(act('Tab', el('textarea'), { ctrlKey: true }), null)
  assert.equal(act('Tab', body, { ctrlKey: true, shiftKey: true }), null)
  assert.equal(act('Tab'), null)
})

test('list and agent stepping', () => {
  assert.equal(listIndex(-1, 3, 1), 0)
  assert.equal(listIndex(0, 3, -1), 0)
  assert.equal(listIndex(2, 3, 1), 2)
  assert.equal(listIndex(1, 3, 1), 2)
  assert.equal(stepId(['a', 'b', 'c'], 'c', 1), 'a')
  assert.equal(stepId(['a', 'b', 'c'], 'a', -1), 'c')
  assert.equal(stepId(['a', 'b'], 'zz', 1), 'a')
  assert.equal(stepId([], 'a', 1), undefined)
})

test('turnIndex finds the next/previous message top', () => {
  const tops = [0, 100, 300]
  assert.equal(turnIndex(tops, 100, 1), 2)
  assert.equal(turnIndex(tops, 100, -1), 0)
  assert.equal(turnIndex(tops, 0, -1), -1)
  assert.equal(turnIndex(tops, 300, 1), -1)
})

const field = (v: string, ...frags: string[]) => ({ ...(el(...frags) as object), value: v }) as unknown as EventTarget
const composer = (v: string) => field(v, 'textarea', 'textarea[aria-label="Message"]')

test('isNavMessage: only owner messages and non-blank agent replies', () => {
  const um = (o: object = {}) => ({ kind: 'user_message', text: 'hi', initiator: 'user', ...o }) as never
  assert.equal(isNavMessage(um()), true)
  assert.equal(isNavMessage(um({ initiator: 'routine' })), false)
  assert.equal(isNavMessage(um({ from: { agentId: 'a' } })), false)
  assert.equal(isNavMessage({ kind: 'assistant_text', text: 'yo', streaming: false } as never), true)
  assert.equal(isNavMessage({ kind: 'assistant_text', text: '  ', streaming: true } as never), false)
  for (const kind of ['tool_call', 'notice', 'event_line', 'approval', 'error', 'widget', 'digest', 'routine_report']) assert.equal(isNavMessage({ kind } as never), false, kind)
})

test('msgStep: repeated next visits every message, even ones that cannot reach the top', () => {
  const ids = ['a', 'b', 'c', 'd'], tops = [0, 100, 200, 300]
  let cur: string | null = null, at = 16
  const seen: number[] = []
  for (let n = 0; n < 5; n++) {
    const i = msgStep(tops, ids, cur, cur !== null, at, 1)
    seen.push(i)
    if (i >= ids.length) break
    cur = ids[i]!
    at = Math.min(tops[i]! - 16, 150) + 16 // scrollTop clamps near the bottom
  }
  assert.deepEqual(seen, [1, 2, 3, 4])
})

test('msgStep: ends, cursor fallback and prev', () => {
  const ids = ['a', 'b', 'c'], tops = [0, 100, 200]
  assert.equal(msgStep(tops, ids, 'a', true, 16, -1), -1) // before first -> top
  assert.equal(msgStep(tops, ids, 'c', true, 216, 1), 3) // past last -> bottom
  assert.equal(msgStep(tops, ids, 'b', true, 116, -1), 0)
  assert.equal(msgStep(tops, ids, 'b', false, 216, -1), 2) // cursor off screen: reading line decides
  assert.equal(msgStep(tops, ids, 'zz', true, 16, 1), 1) // unknown cursor
  assert.equal(msgStep(tops, ids, null, false, 500, 1), 3)
})

test('Opt+Up/Down fire from an empty composer only', () => {
  const alt = { altKey: true }
  assert.equal(act('ArrowDown', composer(''), alt), 'turn-next')
  assert.equal(act('ArrowUp', composer(''), alt), 'turn-prev')
  assert.equal(act('ArrowDown', composer('hello'), alt), null)
  assert.equal(act('ArrowDown', field('', 'input'), alt), null)
  assert.equal(act('ArrowDown', composer(''), { altKey: true, shiftKey: true }), null)
  assert.equal(act('ArrowDown', composer(''), { altKey: true, metaKey: true }), 'agent-next')
})

test('paneSwitchOk: free focus or empty field yes, text or editors no', () => {
  assert.equal(paneSwitchOk(body), true)
  assert.equal(paneSwitchOk(el('button')), true)
  assert.equal(paneSwitchOk(composer('')), true)
  assert.equal(paneSwitchOk(composer('x')), false)
  assert.equal(paneSwitchOk({ ...(el('[contenteditable]') as object), textContent: '' } as unknown as EventTarget), true)
  assert.equal(paneSwitchOk({ ...(el('[contenteditable]') as object), textContent: 'a' } as unknown as EventTarget), false)
  for (const f of ['.xterm', '.cm-editor', '[data-md-editor]']) assert.equal(paneSwitchOk({ ...(el(f, 'textarea') as object), value: '' } as unknown as EventTarget), false, f)
})

// ---- window regions ----
import { regionKey, type RegionCtx } from '../renderer/src/lib/keynav'
import { itemIndex, orderRegions, stepRegion } from '../renderer/src/lib/regions'
const rk = (key: string, target: EventTarget | null, ctx: Partial<RegionCtx> & { zone: RegionCtx['zone'] }, o?: Parameters<typeof ev>[2], mac = true, modal = false) =>
  regionKey(ev(key, target, o), mac, { tabs: false, ...ctx }, modal)
const txt = (value: string) => ({ value, closest: (s: string) => (s.includes('textarea') ? {} : null) }) as unknown as EventTarget
const L = 'ArrowLeft', R = 'ArrowRight', cmd = { metaKey: true }

test('regions: order left to right, step without wrapping', () => {
  const ids = orderRegions([{ id: 'panel', x: 900, y: 0 }, { id: 'tile:b', x: 300, y: 0 }, { id: 'rail', x: 0, y: 0 }, { id: 'tile:c', x: 300, y: 400 }])
  assert.deepEqual(ids, ['rail', 'tile:b', 'tile:c', 'panel'])
  assert.equal(stepRegion(ids, 'rail', 1), 'tile:b')
  assert.equal(stepRegion(ids, 'rail', -1), undefined)
  assert.equal(stepRegion(ids, 'panel', 1), undefined)
  assert.equal(stepRegion(ids, 'nope', 1), undefined)
  assert.equal(itemIndex(-1, 3, 1), 0)
  assert.equal(itemIndex(2, 3, 1), 2)
  assert.equal(itemIndex(0, 3, -1), 0)
  assert.equal(itemIndex(1, 3, 'first'), 0)
  assert.equal(itemIndex(1, 3, 'last'), 2)
  assert.equal(itemIndex(0, 0, 1), -1)
})

test('regions: a 2x2 tile grid steps row-major', () => {
  const ids = orderRegions([{ id: 'panel', x: 900, y: 0 }, { id: 'tile:d', x: 500, y: 401 }, { id: 'tile:b', x: 500, y: 0 }, { id: 'tile:c', x: 100, y: 400 }, { id: 'rail', x: 0, y: 0 }, { id: 'tile:a', x: 100, y: 0 }])
  assert.deepEqual(ids, ['rail', 'tile:a', 'tile:b', 'tile:c', 'tile:d', 'panel'])
})

test('regions: Left/Right move off text, empty fields too; Cmd+Left/Right are the tab switch, not a region move', () => {
  for (const zone of ['rail', 'chat'] as const) {
    assert.deepEqual(rk(R, body, { zone }), { t: 'move', dir: 1 })
    assert.deepEqual(rk(L, body, { zone }), { t: 'move', dir: -1 })
    assert.equal(rk(R, body, { zone }, cmd), null)
    assert.deepEqual(rk(L, txt(''), { zone }), { t: 'move', dir: -1 })
    assert.equal(rk(L, txt(''), { zone }, cmd), null)
  }
  assert.equal(rk(R, body, { zone: 'chat' }, { ctrlKey: true }, false), null) // Ctrl+Right off the Mac is the tab switch too
  assert.equal(rk(R, body, { zone: 'chat' }, { ctrlKey: true }, true), null) // Ctrl is not the app key on the Mac
  assert.equal(rk(R, body, { zone: 'chat' }, { metaKey: true }, false), null)
})

test('regions: text in a field keeps the caret; Cmd keeps line start/end', () => {
  for (const o of [undefined, cmd]) for (const k of [L, R]) assert.equal(rk(k, txt('hi'), { zone: 'chat' }, o), null)
  assert.equal(rk('ArrowDown', txt(''), { zone: 'rail' }), null) // a text field never lists
})

test('regions: right panel switches tabs on plain arrows; Cmd is left to the Stage even while typing', () => {
  assert.deepEqual(rk(R, body, { zone: 'panel' }), { t: 'tab', dir: 1 })
  assert.deepEqual(rk(L, txt(''), { zone: 'panel' }), { t: 'tab', dir: -1 })
  assert.equal(rk(L, txt('x'), { zone: 'panel' }), null)
  for (const t of [body, txt('x'), txt('')]) for (const k of [L, R]) assert.equal(rk(k, t, { zone: 'panel' }, cmd), null)
  const tabs = el('[role="tablist"]', '[role="tab"]')
  assert.equal(rk(R, tabs, { zone: 'panel', tabs: true }), null) // the tab strip owns plain arrows
  assert.equal(rk(R, tabs, { zone: 'panel', tabs: true }, cmd), null)
})

test('regions: never inside terminals, editors, sliders, menus, modals', () => {
  for (const t of [el('.xterm'), el('.cm-editor'), el('[data-md-editor]'), el('.screen-frame'), el('[role="slider"]'), el('[role="separator"]')])
    for (const o of [undefined, cmd]) for (const k of [L, R, 'ArrowDown']) assert.equal(rk(k, t, { zone: 'panel' }, o), null)
  for (const r of ['listbox', 'menu', 'radiogroup', 'tree']) for (const k of [L, R, 'ArrowUp']) assert.equal(rk(k, el(`[role="${r}"]`), { zone: 'rail' }), null)
  assert.equal(rk(R, body, { zone: 'rail' }, undefined, true, true), null)
  assert.equal(rk(R, body, { zone: null }), null)
  assert.equal(rk(R, body, { zone: 'rail' }, { altKey: true }), null)
  assert.equal(rk(R, body, { zone: 'rail' }, { shiftKey: true }), null)
})

test('regions: Up/Down/Home/End list in the rail and panel, scroll stays in the chat', () => {
  for (const zone of ['rail', 'panel'] as const) {
    assert.deepEqual(rk('ArrowDown', body, { zone }), { t: 'item', to: 1 })
    assert.deepEqual(rk('ArrowUp', body, { zone }), { t: 'item', to: -1 })
    assert.deepEqual(rk('Home', body, { zone }), { t: 'item', to: 'first' })
    assert.deepEqual(rk('End', body, { zone }), { t: 'item', to: 'last' })
    assert.equal(rk('ArrowDown', body, { zone }, cmd), null)
  }
  for (const k of ['ArrowUp', 'ArrowDown', 'Home', 'End']) assert.equal(rk(k, body, { zone: 'chat' }), null)
  assert.deepEqual(rk('ArrowDown', el('[role="tablist"]'), { zone: 'panel', tabs: true }), { t: 'item', to: 'first' })
  assert.equal(rk('ArrowUp', el('[role="tablist"]'), { zone: 'panel', tabs: true }), null)
})

// ---- Cmd+Left/Right: previous / next tab ----
const ta = (key: string, target: EventTarget | null, o?: Parameters<typeof ev>[2], mac = true, modal = false) => tabArrow(ev(key, target, o), mac, modal)

test('tabArrow: Cmd+Left/Right step tabs from free focus or an empty message box', () => {
  for (const t of [body, el('button'), el('[role="listbox"]'), el('[role="tab"]'), composer(''), txt('')]) {
    assert.equal(ta(R, t, cmd), 1)
    assert.equal(ta(L, t, cmd), -1)
  }
  assert.equal(ta(R, body, { ctrlKey: true }, false), 1) // Ctrl off the Mac
})

test('tabArrow: text keeps the caret; terminals and editors never switch', () => {
  for (const t of [composer('hi'), txt('hi'), field('x', 'input'), { ...(el('[contenteditable]') as object), textContent: 'a' } as unknown as EventTarget]) for (const k of [L, R]) assert.equal(ta(k, t, cmd), 0)
  for (const f of ['.xterm', '.cm-editor', '[data-md-editor]', '.screen-frame']) for (const empty of [true, false]) assert.equal(ta(L, { ...(el(f, 'textarea') as object), value: empty ? '' : 'x' } as unknown as EventTarget, cmd), 0, f)
})

test('tabArrow: other chords and modals are not claimed', () => {
  assert.equal(ta(R, body, { metaKey: true, altKey: true }), 0) // Cmd+Opt: coding-session tabs
  assert.equal(ta(R, body, { metaKey: true, shiftKey: true }), 0) // selection
  assert.equal(ta(R, body), 0) // plain Right is a region move
  assert.equal(ta(R, body, { ctrlKey: true }, true), 0) // Mac Ctrl+Right is Mission Control
  assert.equal(ta(R, body, { metaKey: true }, false), 0) // Windows/Linux Meta
  assert.equal(ta(R, body, { metaKey: true, ctrlKey: true }), 0)
  assert.equal(ta(R, body, cmd, true, true), 0) // a dialog or menu is open
  assert.equal(ta('ArrowDown', body, cmd), 0)
  assert.equal(act(R, body, cmd), null) // never an app action either
})

test('isKeyLetter: the typed letter wins over the key place, a non-Latin layout falls back to the place', () => {
  assert.equal(isKeyLetter({ key: 'i', code: 'KeyI' }, 'i'), true) // QWERTY
  assert.equal(isKeyLetter({ key: 'I', code: 'KeyI' }, 'i'), true) // with Shift
  assert.equal(isKeyLetter({ key: 'i', code: 'KeyG' }, 'i'), true) // Dvorak: the key that types i
  assert.equal(isKeyLetter({ key: 'c', code: 'KeyI' }, 'i'), false) // Dvorak: the place of QWERTY I types c (Copy must stay Copy)
  assert.equal(isKeyLetter({ key: 'ш', code: 'KeyI' }, 'i'), true) // Russian: no Latin letter, so the place stands in
  assert.equal(isKeyLetter({ key: 'Tab', code: 'Tab' }, 't'), false)
  assert.equal(isKeyLetter({ key: 'ш' }, 'i'), false)
})
