import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendToMenu, CLOSE_WINDOW_ACCEL, isPlainClose, moveCloseAccelerator, type MenuTpl } from './menuLogic'

test('Close Window moves to Cmd+Shift+W; nothing else keeps plain Cmd+W', () => {
  const out = moveCloseAccelerator<MenuTpl>([
    { role: 'fileMenu', submenu: [{ role: 'close' }, { role: 'quit' }] },
    { label: 'Window', submenu: [{ label: 'Close tab', accelerator: 'CmdOrCtrl+W' }, { role: 'minimize' }] },
    { label: 'Dev', accelerator: 'CmdOrCtrl+Shift+T' },
  ])
  assert.equal(out[0]!.submenu![0]!.accelerator, CLOSE_WINDOW_ACCEL)
  assert.equal(out[0]!.submenu![1]!.accelerator, undefined)
  assert.equal(out[1]!.submenu![0]!.accelerator, CLOSE_WINDOW_ACCEL)
  assert.equal(out[2]!.accelerator, 'CmdOrCtrl+Shift+T')
})

test('isPlainClose', () => {
  assert.equal(isPlainClose('CmdOrCtrl+W'), true)
  assert.equal(isPlainClose('Cmd+w'), true)
  assert.equal(isPlainClose('CmdOrCtrl+Shift+W'), false)
  assert.equal(isPlainClose('CmdOrCtrl+Alt+W'), false)
  assert.equal(isPlainClose(undefined), false)
})

test('appendToMenu adds Dev mode under View, matching Electron\'s lowercase role', () => {
  const view: string[] = []
  const menu = [{ role: 'filemenu', submenu: { append: () => {} } }, { role: 'viewmenu', submenu: { append: (i: string) => view.push(i) } }]
  assert.equal(appendToMenu(menu, 'viewMenu', () => 'separator', () => 'Dev mode'), true)
  assert.deepEqual(view, ['separator', 'Dev mode'])
  assert.equal(appendToMenu(menu, 'nope', () => 'x'), false)
})

test('localizeMenu: labels go through the translator, bookmarks (i18n: false) stay as the owner wrote them', async () => {
  const { localizeMenu } = await import('./menuLogic')
  const out = localizeMenu([{ label: 'Save', submenu: [{ label: 'Save', i18n: false }, { role: 'copy' }] }], (s) => s.toUpperCase())
  assert.deepEqual(out, [{ label: 'SAVE', submenu: [{ label: 'Save' }, { role: 'copy' }] }])
})
