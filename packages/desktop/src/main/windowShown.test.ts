import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { BrowserWindow } from 'electron'
import { reportShown } from './windowShown'

test('a window tells its page when it is hidden, minimised and back, and again after a reload; a closed one is left alone', () => {
  const said: unknown[] = []
  const is = { visible: false, minimized: false, destroyed: false }
  const webContents = Object.assign(new EventEmitter(), { isDestroyed: () => is.destroyed, send: (ch: string, v: unknown) => said.push([ch, v]) })
  const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => is.destroyed, isVisible: () => is.visible, isMinimized: () => is.minimized })
  reportShown(win as unknown as BrowserWindow)
  const after = (patch: Partial<typeof is>, ev: string, from: EventEmitter = win) => { Object.assign(is, patch); said.length = 0; from.emit(ev); return said.map((x) => (x as unknown[])[1]) }
  assert.deepEqual(after({}, 'did-finish-load', webContents), [false], 'loaded before the window is shown')
  assert.deepEqual(after({ visible: true }, 'show'), [true])
  assert.deepEqual(said, [['desktop:windowShown', true]])
  assert.deepEqual(after({ minimized: true }, 'minimize'), [false], 'a minimised window can still report itself visible')
  assert.deepEqual(after({ minimized: false }, 'restore'), [true])
  assert.deepEqual(after({ visible: false }, 'hide'), [false])
  assert.deepEqual(after({}, 'did-finish-load', webContents), [false], 'reloaded while hidden')
  assert.deepEqual(after({ visible: true }, 'focus'), [true], 'a missed show')
  // macOS: `hide` for a window that is fully covered, which still reports itself visible.
  assert.deepEqual(after({}, 'hide'), [false], 'covered')
  assert.deepEqual(after({}, 'did-finish-load', webContents), [false], 'reloaded while covered')
  assert.deepEqual(after({}, 'show'), [true], 'uncovered')
  for (const back of ['focus', 'restore']) { after({}, 'hide'); assert.deepEqual(after({}, back), [true], `${back} after a missed show`) }
  assert.deepEqual(after({ destroyed: true }, 'hide'), [])
})
