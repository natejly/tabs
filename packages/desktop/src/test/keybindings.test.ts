import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindable, chordOf, chordsForMain, conflicts, effective, rebind, whenError, whenOk } from '../shared/keybindings'
import { isAppChord, setActiveChords } from '../shared/appChords'
import { remapAccelerators, toAccelerator } from '../main/menuLogic'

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
  assert.deepEqual(rebind(rebind([], 'citeselection', 'Mod+Shift+Q'), 'citeselection', null), [], 'a command with no key of its own leaves no rule: the server refuses one with an empty key')
  assert.deepEqual(rebind(r, 'open', undefined), [])
  assert.equal(conflicts(rebind(rebind([], 'open', 'Mod+J'), 'new', 'Mod+J').map((x, i) => ({ ...x, when: i ? 'terminal' : '!terminal' }))).length, 0, 'disjoint contexts do not share')
})
test('when and bindable', () => {
  assert.ok(whenOk('', {}) && whenOk('!typing && web', { web: true }) && !whenOk('terminal', {}))
  assert.ok(bindable('F2') && bindable('Shift+F10') && bindable('Mod+J') && !bindable('J'))
})
test('when has not, and, or and parentheses', () => {
  const c = { web: true, typing: false, terminal: false }
  assert.ok(whenOk('web || terminal', c) && !whenOk('terminal || typing', c) && whenOk('!typing && (web || terminal)', c) && !whenOk('!(web) || typing', c))
  assert.ok(!whenOk('web &&', c) && !whenOk('(web', c), 'malformed is false')
  assert.equal(whenError('!typing && (web || terminal)'), null)
  assert.match(whenError('nope') ?? '', /Unknown/)
  assert.match(whenError('(web') ?? '', /closing/)
})
test('rebound keys reach main: pages forward the new key and the menu shows it', () => {
  const eff = chordsForMain(rebind([], 'open', 'Mod+J'))
  assert.equal(eff.open, 'Mod+J')
  assert.ok(!('rename' in eff))
  setActiveChords(Object.values(eff))
  const press = (key: string) => ({ key, code: '', shift: false, meta: true, control: false, alt: false })
  assert.ok(isAppChord(press('j'), true) && !isAppChord(press('k'), true))
  assert.ok(isAppChord({ key: 'F6', code: 'F6', shift: false, meta: false, control: false, alt: false }, true), 'F6 comes from a page too')
  assert.equal(toAccelerator('Mod+Alt+ArrowUp'), 'CmdOrCtrl+Alt+Up')
  const m = remapAccelerators([{ label: 'x', submenu: [{ accelerator: 'CmdOrCtrl+Y' }, { accelerator: 'CmdOrCtrl+B' }] }], { 'CmdOrCtrl+Y': 'CmdOrCtrl+J', 'CmdOrCtrl+B': null })
  assert.deepEqual(m[0]!.submenu!.map((i) => i.accelerator), ['CmdOrCtrl+J', undefined])
})

test('cite selection has no default key, can be bound, and stays out of main', () => {
  assert.equal(effective([])['citeselection'], undefined)
  const r = rebind([], 'citeselection', 'Mod+Shift+Q')
  assert.equal(effective(r)['citeselection']?.key, 'Mod+Shift+Q')
  assert.equal(chordsForMain(r)['citeselection'], undefined)
})

test('the recent-tab and message-jump chords are rebindable defaults, and the jump keys stay inside the window', async () => {
  const { DEFAULT_CHORDS, REBINDABLE } = await import('../shared/keybindings')
  for (const id of ['recentnext', 'recentprev', 'turnprev', 'turnnext']) assert.ok(DEFAULT_CHORDS[id] && REBINDABLE.includes(id), id)
  const main = chordsForMain([])
  assert.ok(main.recentnext && !main.turnprev && !main.turnnext)
})
