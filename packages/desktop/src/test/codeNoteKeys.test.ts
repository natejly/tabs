import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deliveryHere, parseCodeTarget, viewingCodeIds } from '../renderer/src/lib/codeNote'
import { stageInit, stageReducer } from '../renderer/src/lib/stage'
import { codeKey, stepSession, CODE_KEYS } from '../renderer/src/plugins/claude-code/tab/keys'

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

test('no clash with the app: ⌘T ⌘W ⌘B ⌘I ⌘L ⌘N ⌘D ⌘J ⌘F ⌘. ⌘[ ⌘] ⌘\\ ⌘⇧T ⌘⇧E ⌘⇧N ⌘⇧M ⌘⇧P ⌘⇧B ⌘⇧\\ ⌘⌥B ⌘⌥↑ ⌘⌥↓ Ctrl+Tab are not tab keys', () => {
  const plain: [string, string][] = [['t', 'KeyT'], ['w', 'KeyW'], ['b', 'KeyB'], ['i', 'KeyI'], ['l', 'KeyL'], ['n', 'KeyN'], ['d', 'KeyD'], ['f', 'KeyF'], ['.', 'Period'], ['[', 'BracketLeft'], [']', 'BracketRight'], ['\\', 'Backslash']]
  for (const [key, code] of plain) assert.equal(codeKey(k({ metaKey: true, key, code }), true), null, `⌘${key}`)
  for (const [key, code] of [['T', 'KeyT'], ['E', 'KeyE'], ['N', 'KeyN'], ['M', 'KeyM'], ['P', 'KeyP'], ['B', 'KeyB'], ['|', 'Backslash']]) assert.equal(codeKey(k({ metaKey: true, shiftKey: true, key, code }), true), null, `⌘⇧${key}`)
  for (const [key, code] of [['b', 'KeyB'], ['ArrowUp', 'ArrowUp'], ['ArrowDown', 'ArrowDown']]) assert.equal(codeKey(k({ metaKey: true, altKey: true, key, code }), true), null, `⌘⌥${key}`)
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

test('the renderer toasts only when the owner is in the window and not on that tab', () => {
  let s = stageReducer(stageInit, { t: 'open', item: { kind: 'code', ref: 's1', botId: 'b', title: 'one' } })
  const at = (o: Partial<Parameters<typeof deliveryHere>[1]>) => deliveryHere({ sessionId: 's1' }, { focused: true, visible: true, stage: s, view: 'chat', ...o })
  assert.equal(at({}), 'none')
  assert.equal(at({ view: 'settings' }), 'toast')
  assert.equal(at({ focused: false }), 'native')
  assert.equal(at({ visible: false }), 'native')
  s = stageReducer(s, { t: 'open', item: { kind: 'code', ref: 's2', botId: 'b', title: 'two' } })
  assert.equal(at({}), 'toast')
})

test('a click target from the main process parses; anything else does not', () => {
  assert.deepEqual(parseCodeTarget('code:a1/s1'), { agentId: 'a1', sessionId: 's1' })
  for (const bad of ['code:a1', 'code:/s1', 'code:a1/s1/x', 'chat:a1', 'code:a b/s1']) assert.equal(parseCodeTarget(bad), null, bad)
})
