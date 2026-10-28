import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cycleIndex, isNavMessage, isTypingTarget, keyAction, listIndex, msgStep, paneSwitchOk, pushMru, sectionIndex, stepId, turnIndex } from '../renderer/src/lib/keynav'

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

test('Cmd combos map; Ctrl is not Cmd on the Mac', () => {
  assert.equal(act('f', body, { metaKey: true }), 'search')
  assert.equal(act('l', body, { metaKey: true }), 'focus-composer')
  assert.equal(act('b', body, { metaKey: true }), 'toggle-sidebar')
  assert.equal(act('E', body, { metaKey: true, shiftKey: true }), 'files')
  assert.equal(act('N', body, { metaKey: true, shiftKey: true }), 'new-note')
  assert.equal(act('ArrowUp', body, { metaKey: true, altKey: true }), 'agent-prev')
  assert.equal(act('ArrowDown', body, { metaKey: true, altKey: true }), 'agent-next')
  assert.equal(act('f', body, { ctrlKey: true }), null)
  assert.equal(act('f', body, { ctrlKey: true }, false), 'search') // Ctrl is the app key off the Mac
  assert.equal(act('p', body, { metaKey: true }), null) // no ⌘P
  assert.equal(act('k', body, { metaKey: true }), null) // ⌘K stays with context.tsx
})

test('Cmd-F, B, L and the rest are not taken inside editors (their find, bold, italic)', () => {
  for (const k of ['f', 'l', 'b']) assert.equal(act(k, el('.cm-editor'), { metaKey: true }), null, k)
  assert.equal(act('f', el('[data-md-editor]'), { metaKey: true }), null)
  assert.equal(act('E', el('.cm-editor'), { metaKey: true, shiftKey: true }), null)
})

test('Ctrl-digits are sections on the Mac only', () => {
  assert.equal(act('1', body, { ctrlKey: true }), 'section:1')
  assert.equal(sectionIndex(act('4', body, { ctrlKey: true })), 3)
  assert.equal(sectionIndex(act('j')), null)
  assert.equal(act('1', body, { ctrlKey: true }, false), null) // Ctrl-1 picks an agent there
  assert.equal(act('1', body, { metaKey: true }), null) // Cmd-digit is the agent switch
  assert.equal(act('0', body, { ctrlKey: true }), null)
})

test('Ctrl-Tab cycles recent agents, even from the composer', () => {
  assert.equal(act('Tab', el('textarea'), { ctrlKey: true }), 'mru-next')
  assert.equal(act('Tab', body, { ctrlKey: true, shiftKey: true }), 'mru-prev')
  assert.equal(act('Tab', body, { ctrlKey: true }, false), 'mru-next')
  assert.equal(act('Tab'), null)
})

test('MRU: newest first, no duplicates, capped; Ctrl-Tab walks the frozen snapshot and wraps', () => {
  let m: string[] = []
  for (const id of ['a', 'b', 'c', 'a']) m = pushMru(m, id)
  assert.deepEqual(m, ['a', 'c', 'b'])
  assert.equal(pushMru(['a', 'b', 'c'], 'd', 3).length, 3)
  let i = 0
  i = cycleIndex(i, 3, 1); assert.equal(m[i], 'c')
  i = cycleIndex(i, 3, 1); assert.equal(m[i], 'b')
  i = cycleIndex(i, 3, 1); assert.equal(m[i], 'a')
  assert.equal(cycleIndex(0, 3, -1), 2)
  assert.equal(cycleIndex(0, 0, 1), 0)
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
