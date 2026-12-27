import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanTheme, cssColorToHex, hideWindow, KEEPS_EXITING, logTail, makeQuitGate, redactLog, reloadDelay, restorableBounds, splashText, startupFailureDetail, startupFailureText, themeSourceOf, windowBgOf } from './windowLifecycleLogic'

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

// The lines the server's log.ts writes, as they are in server.log.
const T0 = Date.parse('2026-12-27T08:00:00Z')
const line = (msg: string, over: { at?: number; level?: string; fields?: Record<string, unknown> } = {}) => JSON.stringify({ ts: new Date(over.at ?? T0 + 1000).toISOString(), level: over.level ?? 'error', scope: 'process', msg, fields: over.fields ?? { source: 'uncaughtException', level: 'loud', stack: `Error: ${msg}\n    at restoreFromBackup (db.ts:91:11)` } })
const DAMAGED = 'Tabs did not start: its database is damaged and there is no usable copy to restore. The damaged file is kept at ~/data/server.db.corrupt-1.'

const shown = (log: string, message = KEEPS_EXITING) => startupFailureText(message, log, T0)

test('server would not start: the dialog says the message the server ended on, not its JSON line', () => {
  const info = line('[server] loading', { level: 'info', fields: {} })
  assert.equal(shown(`${info}\n${line(DAMAGED)}\n${line(DAMAGED)}\n`), DAMAGED)
  assert.equal(shown(`${line(DAMAGED)}\n(node:1) a late warning\n`), DAMAGED, 'plain output after it does not hide it')
  const busy = 'Port 4000 is already in use, so this server did not start.'
  assert.equal(shown(`${line(DAMAGED)}\n${line(busy, { fields: { fatal: true } })}`), busy, 'the last one counts')
})

test('server would not start: with no such message it shows the error and the words of the log', () => {
  const both = (words: string) => `${KEEPS_EXITING}\n\n${words}`
  assert.equal(shown(''), KEEPS_EXITING)
  assert.equal(shown('FATAL ERROR: JavaScript heap out of memory\n'), both('FATAL ERROR: JavaScript heap out of memory'))
  assert.equal(shown(line('[db] could not copy', { fields: {} })), both('[db] could not copy'), 'an error the server lived through is not why it ended')
  assert.equal(shown(line(DAMAGED, { at: T0 - 86_400_000 })), both(DAMAGED), 'a line from an earlier run is only part of the log')
  assert.equal(shown(`${line(DAMAGED)}\n${'x\n'.repeat(12)}`), both('x\n'.repeat(12).trim()), 'only the last lines')
  assert.equal(shown('null\n[1]\n{"msg":"x","fields":null}\n{"fields":{"fatal":true}}'), both('null\n[1]\nx\n{"fields":{"fatal":true}}'))
  const other = 'Another Tabs server (process 7, port 4001) is already using this data folder. Quit it, then open Tabs again.'
  assert.equal(shown(line(DAMAGED), other), `${other}\n\n${DAMAGED}`, 'an error that says what is wrong stays first')
  assert.ok(shown(`${line('y'.repeat(9000), { fields: {} })}`).length < 4200, 'a huge line still fits a dialog')
})

test('server would not start: no key or token from the log is shown or copied', () => {
  const key = `sk-${'a1B2c3D4e5F6g7H8i9J0k1L2'}`, token = 'f00dfeed'.repeat(8)
  const log = `${line(`bad key ${key}`, { fields: { fatal: true, body: `{"token":"${token}"}`, token } })}\nraw ${key} ?token=${token}`
  for (const out of [shown(log), shown(log, 'boom'), startupFailureDetail('boom', redactLog(log))]) assert.ok(!out.includes(key) && !out.includes(token), out)
  assert.equal(shown(log), 'bad key [secret hidden]')
  // The tail starts on a whole line: half a key would not be recognized.
  const long = `first ${key}\nsecond\nthird`
  for (let max = 12; max < long.length; max++) assert.equal(logTail(long, max), 'second\nthird', String(max))
  assert.equal(logTail(long, 8), 'third')
  assert.equal(logTail(long), long)
  assert.equal(logTail(key, 5), '')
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
