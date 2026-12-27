import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { BrowserWindow } from 'electron'
import { watchWindowShown } from './windowShown'

function fakeWindow() {
  const sent: unknown[] = [], w = { visible: false, minimized: false, dead: false }
  const page = Object.assign(new EventEmitter(), { isDestroyed: () => w.dead, send: (ch: string, on: unknown) => { assert.equal(ch, 'desktop:windowShown'); sent.push(on) } })
  const win = Object.assign(new EventEmitter(), { webContents: page, isDestroyed: () => w.dead, isVisible: () => w.visible, isMinimized: () => w.minimized })
  watchWindowShown(win as unknown as BrowserWindow)
  return { win, page, w, sent }
}

test('the page hears when its window leaves the screen and when it is back', () => {
  const { win, sent } = fakeWindow()
  for (const e of ['show', 'minimize', 'restore', 'hide', 'focus']) win.emit(e)
  assert.deepEqual(sent, [true, false, true, false, true])
})

test('a page that loads hears where its window is now, and a closed window is left alone', () => {
  const { win, page, w, sent } = fakeWindow()
  page.emit('did-finish-load')
  Object.assign(w, { visible: true }); page.emit('did-finish-load')
  Object.assign(w, { minimized: true }); page.emit('did-finish-load') // Windows calls a minimized window visible
  assert.deepEqual(sent, [false, true, false])
  Object.assign(w, { dead: true }); win.emit('hide')
  assert.equal(sent.length, 3)
})
