import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCodeTarget, viewingCodeIds } from '../renderer/src/lib/codeNote'
import { stageInit, stageReducer } from '../renderer/src/lib/stage'
import { codeKey, keyReaches, stepSession, CODE_KEYS } from '../renderer/src/plugins/claude-code/tab/keys'

const k = (o: Partial<Parameters<typeof codeKey>[0]> & { target?: EventTarget | null }) => ({ key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null as EventTarget | null, ...o })
const typing = { closest: (s: string) => (/textarea/.test(s) ? {} : null) } as unknown as EventTarget

test('every tab key is a chord with Shift or Alt on top of Mod (or a bare slash outside fields); none is a key the app already binds', () => {
  const m = { metaKey: true }
  assert.equal(codeKey(k({ ...m, shiftKey: true, key: 'A', code: 'KeyA' }), true), 'ask')
  assert.equal(codeKey(k({ ...m, shiftKey: true, key: '>', code: 'Period' }), true), 'stop')
  assert.equal(codeKey(k({ ...m, shiftKey: true, key: 'D', code: 'KeyD' }), true), 'diff')
  assert.equal(codeKey(k({ ...m, shiftKey: true, key: 'J', code: 'KeyJ' }), true), 'terminal')
  assert.equal(codeKey(k({ ...m, shiftKey: true, key: 'O', code: 'KeyO' }), true), 'files')
  assert.equal(codeKey(k({ ...m, shiftKey: true, key: 'H', code: 'KeyH' }), true), null, 'the tool-call toggle is gone')
  assert.equal(codeKey(k({ ...m, altKey: true, key: 'ArrowRight', code: 'ArrowRight' }), true), 'next')
  assert.equal(codeKey(k({ ...m, altKey: true, key: 'ArrowLeft', code: 'ArrowLeft' }), true), 'prev')
  assert.equal(codeKey(k({ ...m, key: '/', code: 'Slash' }), true), null, 'the shortcuts sheet is gone: /help lists commands')
  assert.equal(codeKey(k({ key: '/', code: 'Slash' }), true), 'composer')
  // ⌘↵ is not a tab key: approving is the focused card's own handler
  assert.equal(codeKey(k({ ...m, key: 'Enter', code: 'Enter' }), true), null)
  assert.equal(codeKey(k({ key: 'Enter', code: 'Enter' }), true), null)
})

test('no clash with the app: ⌘T ⌘W ⌘B ⌘I ⌘L ⌘N ⌘D ⌘J ⌘F ⌘. ⌘[ ⌘] ⌘\\ ⌘⇧T ⌘⇧E ⌘⇧N ⌘⇧M ⌘⇧P ⌘⇧B ⌘⇧\\ ⌘⌥↑ ⌘⌥↓ Ctrl+Tab are not tab keys', () => {
  const plain: [string, string][] = [['t', 'KeyT'], ['w', 'KeyW'], ['b', 'KeyB'], ['i', 'KeyI'], ['l', 'KeyL'], ['n', 'KeyN'], ['d', 'KeyD'], ['f', 'KeyF'], ['.', 'Period'], ['[', 'BracketLeft'], [']', 'BracketRight'], ['\\', 'Backslash']]
  for (const [key, code] of plain) assert.equal(codeKey(k({ metaKey: true, key, code }), true), null, `⌘${key}`)
  for (const [key, code] of [['T', 'KeyT'], ['E', 'KeyE'], ['N', 'KeyN'], ['M', 'KeyM'], ['P', 'KeyP'], ['B', 'KeyB'], ['|', 'Backslash']]) assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key, code }), true), null, `⌘⇧${key}`)
  for (const [key, code] of [['ArrowUp', 'ArrowUp'], ['ArrowDown', 'ArrowDown']]) assert.equal(codeKey(k({ metaKey: true, altKey: true, key, code }), true), null, `⌘⌥${key}`)
  assert.equal(codeKey(k({ metaKey: true, altKey: true, key: 'b', code: 'KeyB' }), true), 'branch', '⌘⌥B left the app (webGuard) and is the session tab\'s branch picker (P10)')
  assert.equal(codeKey(k({ ctrlKey: true, key: 'Tab', code: 'Tab' }), true), null)
  assert.equal(codeKey(k({ metaKey: true, altKey: true, shiftKey: true, key: '.', code: 'Period' }), true), null, 'stop all')
  const labels = CODE_KEYS.map((c) => c.keys(true))
  assert.equal(new Set(labels).size, labels.length)
})

test('⌘J (Ctrl+J off the Mac) toggles the terminal dock; with Shift it is still the terminal view; with Alt or the other modifier it is nothing', () => {
  assert.equal(codeKey(k({ metaKey: true, key: 'j', code: 'KeyJ' }), true), 'dock')
  assert.equal(codeKey(k({ ctrlKey: true, key: 'j', code: 'KeyJ' }), false), 'dock')
  assert.equal(codeKey(k({ ctrlKey: true, key: 'j', code: 'KeyJ' }), true), null)
  assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key: 'J', code: 'KeyJ' }), true), 'terminal')
  assert.equal(codeKey(k({ metaKey: true, altKey: true, key: 'j', code: 'KeyJ' }), true), null)
  assert.equal(codeKey(k({ key: 'j', code: 'KeyJ' }), true), null)
})

test('the other platform\'s modifier never mixes in; Ctrl is the modifier off the Mac; a slash typed in a field stays a slash; composing text is left alone', () => {
  assert.equal(codeKey(k({ ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA' }), true), null)
  assert.equal(codeKey(k({ ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA' }), false), 'ask')
  assert.equal(codeKey(k({ metaKey: true, ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA' }), false), null)
  assert.equal(codeKey(k({ key: '/', code: 'Slash', target: typing }), true), null)
  assert.equal(codeKey({ ...k({ key: '/', code: 'Slash' }), isComposing: true }, true), null)
  assert.equal(codeKey(k({ shiftKey: true, key: '?', code: 'Slash' }), true), null)
})

test('next and previous step among session tabs only, wrapping; terminal tabs and other kinds are skipped', () => {
  const items = [{ id: 'c1', kind: 'code', ref: 's1' }, { id: 'f', kind: 'file', ref: 'x' }, { id: 't', kind: 'code', ref: 'term:9' }, { id: 'c2', kind: 'code', ref: 's2' }, { id: 'c3', kind: 'code', ref: 's3' }]
  assert.equal(stepSession(items, 'c1', 1), 'c2')
  assert.equal(stepSession(items, 'c3', 1), 'c1')
  assert.equal(stepSession(items, 'c1', -1), 'c3')
  assert.equal(stepSession(items.slice(0, 2), 'c1', 1), null, 'one session tab: nowhere to go')
  assert.equal(stepSession(items, 'f', 1), null)
})

test('viewing: the session tab or one of its views, on screen, with the chat view up; not behind another tab or in another view', () => {
  let s = stageReducer(stageInit, { t: 'open', item: { kind: 'code', ref: 's1', botId: 'b', title: 'one' } })
  s = stageReducer(s, { t: 'open', item: { kind: 'code', ref: 's2', botId: 'b', title: 'two' } })
  assert.deepEqual(viewingCodeIds(s, 'chat'), ['s2'])
  assert.deepEqual(viewingCodeIds(s, 'settings'), [])
  assert.deepEqual(viewingCodeIds(stageReducer(s, { t: 'hide' }), 'chat'), [])
  const v = stageReducer(s, { t: 'open', item: { kind: 'codeview', ref: 'diff:s1', botId: 'b', title: 'Diff' } })
  assert.deepEqual(viewingCodeIds(v, 'chat'), ['s1'])
  assert.deepEqual(viewingCodeIds(stageReducer(s, { t: 'open', item: { kind: 'code', ref: 'term:7', botId: 'b', title: 't' } }), 'chat'), [])
})

test('a click target from the main process parses; anything else does not', () => {
  assert.deepEqual(parseCodeTarget('code:a1/s1'), { agentId: 'a1', sessionId: 's1' })
  for (const bad of ['code:a1', 'code:/s1', 'code:a1/s1/x', 'chat:a1', 'code:a b/s1']) assert.equal(parseCodeTarget(bad), null, bad)
})

test('⌘J (the dock) reaches the front tab from a strip button, but a field of another surface and a background tab keep it; the bare slash stays inside fields', () => {
  const button = { closest: () => null } as unknown as HTMLElement
  const field = typing as unknown as HTMLElement
  const o = { inside: false, front: true, sibling: false, body: false }
  assert.equal(codeKey(k({ metaKey: true, key: 'j', code: 'KeyJ' }), true), 'dock')
  assert.equal(codeKey(k({ ctrlKey: true, key: 'j', code: 'KeyJ' }), false), 'dock', 'Ctrl+J off the Mac')
  assert.equal(codeKey(k({ ctrlKey: true, metaKey: true, key: 'j', code: 'KeyJ' }), false), null)
  assert.equal(keyReaches('dock', button, o), true, 'focus on a strip button after a click')
  assert.equal(keyReaches('dock', field, o), false, 'the chat composer beside it')
  assert.equal(keyReaches('dock', button, { ...o, front: false }), false, 'a tab that is shown but not in front')
  assert.equal(keyReaches('dock', field, { ...o, inside: true }), true, 'its own message box or terminal')
  const addressBar = { closest: (q: string) => (/textarea|top-rail/.test(q) ? {} : null) } as unknown as HTMLElement
  assert.equal(keyReaches('dock', addressBar, o), true, 'focus left in the strip address bar after Ctrl+Tab')
  assert.equal(keyReaches('dock', addressBar, { ...o, front: false }), false)
  assert.equal(keyReaches('composer', addressBar, o), false)
  assert.equal(keyReaches('dock', null, o), false)
  assert.equal(keyReaches('dock', button, { ...o, front: false, body: true }), false)
  assert.equal(keyReaches('dock', button, { ...o, body: true }), true)
  assert.equal(keyReaches('composer', button, o), false, '/ is not a chord: only from inside, the body or its own view')
  assert.equal(keyReaches('composer', button, { ...o, sibling: true }), true)
  assert.equal(keyReaches('diff', field, { ...o, sibling: true }), false)
})

test('the letter chords follow the typed letter, not the key place (Dvorak: the "j" is at KeyC)', () => {
  assert.equal(codeKey(k({ metaKey: true, key: 'j', code: 'KeyC' }), true), 'dock')
  assert.equal(codeKey(k({ metaKey: true, key: 'c', code: 'KeyJ' }), true), null, 'the key at the J place that types "c" is not the dock key')
  assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key: 'J', code: 'KeyC' }), true), 'terminal')
  assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key: 'A', code: 'KeyQ' }), true), 'ask')
  assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key: 'D', code: 'KeyE' }), true), 'diff')
  assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key: 'O', code: 'KeyS' }), true), 'files')
  assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key: 'e', code: 'KeyD' }), true), null)
  // a layout with no Latin letters (Russian): the place stands in
  assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key: 'в', code: 'KeyD' }), true), 'diff')
  // stop stays on the Period place: Shift changes the typed key ('>' on US) and the key moves between layouts
  assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key: '>', code: 'Period' }), true), 'stop')
  assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key: 'ю', code: 'Period' }), true), 'stop')
})
