import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindable, chordOf, conflicts, effective, rebind, whenOk } from '../shared/keybindings'

const ev = (o: Partial<Parameters<typeof chordOf>[0]>) => ({ key: '', code: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o })

test('chordOf spells key presses the way appChords does', () => {
  assert.equal(chordOf(ev({ key: 'k', code: 'KeyK', metaKey: true }), true), 'Mod+K')
  assert.equal(chordOf(ev({ key: '|', code: 'Backslash', metaKey: true, altKey: true, shiftKey: true }), true), 'Mod+Alt+Shift+\\')
  assert.equal(chordOf(ev({ key: 'F6', code: 'F6', shiftKey: true }), true), 'Shift+F6')
  assert.equal(chordOf(ev({ key: 'Tab', code: 'Tab', ctrlKey: true }), true), 'Ctrl+Tab')
  assert.equal(chordOf(ev({ key: 'Meta', code: 'MetaLeft', metaKey: true }), true), null)
})
test('rebind, unbind, reset and conflicts', () => {
  assert.equal(effective([]).areanext!.key, 'F6')
  const r = rebind([], 'open', 'Mod+J')
  assert.equal(effective(r).open!.key, 'Mod+J')
  assert.deepEqual(conflicts(r), [], 'Mod+J is free in the app chords')
  const c = conflicts(rebind([], 'open', 'Mod+N'))
  assert.deepEqual(c[0]?.commands.sort(), ['new', 'open'])
  assert.equal(effective(rebind(r, 'open', null)).open, undefined)
  assert.deepEqual(rebind(r, 'open', undefined), [])
  assert.equal(conflicts(rebind(rebind([], 'open', 'Mod+J'), 'new', 'Mod+J').map((x, i) => ({ ...x, when: i ? 'terminal' : '!terminal' }))).length, 0, 'disjoint contexts do not share')
})
test('when and bindable', () => {
  assert.ok(whenOk('', {}) && whenOk('!typing && web', { web: true }) && !whenOk('terminal', {}))
  assert.ok(bindable('F2') && bindable('Shift+F10') && bindable('Mod+J') && !bindable('J'))
})
