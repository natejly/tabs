import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanTheme, cssColorToHex, hideWindow, makeQuitGate, reloadDelay, restorableBounds, splashText, startupFailureDetail, themeSourceOf, windowBgOf } from './windowLifecycleLogic'

const screen = { x: 0, y: 0, width: 1920, height: 1080 }
test('restore keeps visible bounds, drops off-screen or tiny ones', () => {
  assert.deepEqual(restorableBounds({ x: 10, y: 20, width: 1000, height: 700, maximized: true }, [screen]), { x: 10, y: 20, width: 1000, height: 700, maximized: true, fullScreen: false })
  assert.equal(restorableBounds({ x: 10, y: 20, width: 1000, height: 700, fullScreen: true }, [screen])?.fullScreen, true, 'full screen is restored with the bounds (NM-019)')
  assert.equal(restorableBounds({ x: 5000, y: 0, width: 1000, height: 700 }, [screen]), null) // the second display was unplugged
  assert.equal(restorableBounds({ x: 0, y: 0, width: 300, height: 700 }, [screen]), null)
  assert.equal(restorableBounds({}, [screen]), null)
})
test('reload backs off then gives up', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(reloadDelay), [1000, 2000, 4000, 8000, 16000, null])
})
test('hold-to-quit: single press shows the hint, double press or a held key quits', () => {
  const press = (times: number[]) => { const g = makeQuitGate(); return times.map((t) => g(t + 1000)) }
  assert.deepEqual(press([0]), ['show'])
  assert.deepEqual(press([0, 250]), ['show', 'quit'])
  assert.deepEqual(press([0, 600]), ['show', 'show']) // too slow for a double tap
  assert.deepEqual(press([0, 375, 465, 555, 645, 735, 825, 915, 1005]).pop(), 'quit') // key repeat for a second
  assert.deepEqual(press([0, 2000]), ['show', 'show']) // the hint has gone: start over
})
test('quit shortcut "double": a held key never quits, two quick presses do', () => {
  const press = (times: number[]) => { const g = makeQuitGate(() => 'double'); return times.map((t) => g(t + 1000)) }
  assert.equal(press([0, 375, 465, 555, 645, 735, 825, 915, 1005]).includes('quit'), false)
  assert.deepEqual(press([0, 250]), ['show', 'quit'])
})
test('splash and failure text', () => {
  assert.equal(splashText(null), 'Starting Tabs…')
  assert.equal(splashText({ step: 2, of: 4 }), 'Finishing update · step 2 of 4')
  assert.equal(startupFailureDetail('boom', ''), 'boom')
  assert.ok(startupFailureDetail('boom', 'a\nb\nc').endsWith('c'))
})

test('theme: only built-in ids and system reach main; the window colour is the theme\'s own background (NM-019)', () => {
  assert.equal(cleanTheme('light'), 'light')
  assert.equal(cleanTheme('system'), 'system')
  assert.equal(cleanTheme('custom-sunset'), 'system')
  assert.equal(cleanTheme(undefined), 'system')
  assert.equal(themeSourceOf('light'), 'light')
  assert.equal(themeSourceOf('midnight'), 'dark')
  assert.equal(themeSourceOf('system'), 'system')
  assert.equal(windowBgOf('light', true), '#ffffff', 'a Light theme on a dark Mac opens light')
  assert.equal(windowBgOf('dark', false), '#1e1e1e')
  assert.equal(windowBgOf('system', true), '#1e1e1e')
  assert.equal(windowBgOf('system', false), '#ffffff')
})

test('hideWindow: a full screen window leaves full screen first, then hides (NM-019)', () => {
  const log: string[] = []
  let after: (() => void) | undefined
  const w = (fs: boolean) => ({ isFullScreen: () => fs, setFullScreen: (on: boolean) => log.push(`fs:${on}`), once: (_e: 'leave-full-screen', fn: () => void) => { after = fn }, hide: () => log.push('hide') })
  hideWindow(w(false))
  assert.deepEqual(log, ['hide'])
  log.length = 0
  hideWindow(w(true))
  assert.deepEqual(log, ['fs:false'], 'not hidden while the Space is still there')
  after?.()
  assert.deepEqual(log, ['fs:false', 'hide'])
})

test('cssColorToHex reads only opaque rgb(a) text (a popup page\'s own background, NM-021)', () => {
  assert.equal(cssColorToHex('rgb(30, 30, 30)'), '#1e1e1e')
  assert.equal(cssColorToHex('rgba(255, 255, 255, 1)'), '#ffffff')
  assert.equal(cssColorToHex('rgb(0 0 0 / 100%)'), '#000000')
  assert.equal(cssColorToHex('rgba(0, 0, 0, 0)'), null, 'transparent')
  assert.equal(cssColorToHex('rgba(0, 0, 0, 0.5)'), null)
  assert.equal(cssColorToHex('rgb(300, 0, 0)'), null)
  assert.equal(cssColorToHex('red; } body { display:none'), null)
  assert.equal(cssColorToHex(undefined), null)
})
