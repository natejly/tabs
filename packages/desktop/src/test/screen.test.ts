import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DisplayResponse } from '@boathouse/protocol'
import { bearerProtocol, botUsingScreen, BOX_RESET_FAIL, BOX_STOP_FAIL, consumeTakeover, controlBar, escapeTarget, coordFromDetail, displayWsUrl, INITIAL_CONTROL, markerPercent, paceQuality, requestTakeover, RESET_CONFIRM, retryDelay, grantScreen, screenShown, screenView, stepControl, viewOnly, winningView, type ControlEvent, type ControlState } from '../renderer/src/plugins/computer/screen'

const run = (events: ControlEvent[]) => {
  let s: ControlState = INITIAL_CONTROL
  const effects: (string | undefined)[] = []
  for (const e of events) { const r = stepControl(s, e); s = r.state; effects.push(r.effect) }
  return { s, effects }
}

test('control: view-only by default; on only after the owner confirms, once per session', () => {
  assert.equal(viewOnly(INITIAL_CONTROL), true)
  let r = run(['ask'])
  assert.deepEqual(r.effects, ['confirm-dialog'])
  assert.equal(viewOnly(r.s), true) // asking alone changes nothing
  r = run(['ask', 'cancel'])
  assert.equal(viewOnly(r.s), true)
  r = run(['ask', 'confirm'])
  assert.deepEqual(r.effects, ['confirm-dialog', 'post-on'])
  assert.equal(viewOnly(r.s), false)
  r = run(['ask', 'confirm', 'off', 'ask']) // second time: no dialog
  assert.deepEqual(r.effects, ['confirm-dialog', 'post-on', 'post-off', 'post-on'])
})

test('control: off, unmount, Bot switch and the 10-minute idle all hand the screen back; handing back twice posts once', () => {
  for (const e of ['off', 'unmount', 'switch', 'idle'] as const) {
    const r = run(['ask', 'confirm', e, e])
    assert.equal(viewOnly(r.s), true, e)
    assert.deepEqual(r.effects.slice(2), ['post-off', undefined], e)
  }
  assert.deepEqual(run(['unmount']).effects, [undefined]) // never took control: nothing to release
})

test('retry: 1 s doubling to 8 s, max 5 tries, then stop', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(retryDelay), [1000, 2000, 4000, 8000, 8000, null])
})

test('ws url: scheme follows http/https, token never in the URL', () => {
  assert.equal(displayWsUrl('http://localhost:4000', 'a b'), 'ws://localhost:4000/api/agents/a%20b/display/ws')
  assert.equal(displayWsUrl('https://h.ts.net/base', 'x'), 'wss://h.ts.net/api/agents/x/display/ws')
  assert.ok(!displayWsUrl('http://localhost:4000', 'x').includes('token'))
  assert.equal(bearerProtocol('t0k'), 'bearer.t0k')
})

const d = (display: DisplayResponse['display']): DisplayResponse => ({ state: 'running', display, width: 1280, height: 800, control: false })
test('badge and placeholder per state', () => {
  assert.equal(screenView(null, 'idle').badge!.text, 'Starting')
  assert.deepEqual(screenView(d('asleep'), 'idle'), { badge: { text: 'Off', tone: '' }, placeholder: 'Start computer', canWake: true, live: false })
  assert.equal(screenView(d('ready'), 'live').badge!.text, 'Live')
  assert.equal(screenView(d('ready'), 'live').live, true)
  assert.equal(screenView(d('ready'), 'connecting').badge!.text, 'Starting')
  // No picture yet: the frame says so once, in plain words, with no developer's command and no second badge.
  const none = screenView({ ...d('unavailable'), imageHint: 'Build it: pnpm box:build' }, 'idle', 'Maya')
  assert.deepEqual(none, { placeholder: 'The screen is not set up yet. Maya can still use the computer without it.', canWake: false, live: false })
  // No computer at all: the server's own reason stays.
  assert.equal(screenView({ ...d('unavailable'), state: 'unavailable', imageHint: 'Docker is not available' }, 'idle').placeholder, 'Docker is not available')
  assert.deepEqual([screenView(d('ready'), 'failed').placeholder, screenView(d('ready'), 'failed').canWake], ['Disconnected. Retry', true])
})

test('marker: coordinates from the approval detail, scaled to percentages of the screen', () => {
  assert.deepEqual(coordFromDetail('Click (640, 412)'), [640, 412])
  assert.deepEqual(coordFromDetail('Drag (1, 2) to (30, 40)'), [30, 40])
  assert.equal(coordFromDetail('Type "hello"'), undefined)
  assert.deepEqual(markerPercent([640, 400]), { left: '50.00%', top: '50.00%' })
  assert.deepEqual(markerPercent([5000, -3]), { left: '100.00%', top: '0.00%' })
})

test('pace: a thumbnail or a background window is the slow gear; the panel and fullscreen stay full', () => {
  assert.equal(paceQuality(['thumb'], false), 0)
  assert.equal(paceQuality(['panel'], true), 0)
  assert.equal(paceQuality(['thumb', 'panel'], false), 6)
  assert.equal(paceQuality(['full'], false), 6)
  assert.equal(winningView(['thumb', 'panel']), 'panel')
  assert.equal(winningView(['panel', 'full', 'thumb']), 'full')
})

test('thumbnail shows only while a computer action is running', () => {
  const call = (status: string) => ({ body: { kind: 'tool_call', name: 'computer', status } })
  assert.equal(botUsingScreen([call('running')]), true)
  assert.equal(botUsingScreen([call('done')]), false)
  assert.equal(botUsingScreen([call('running'), { body: { kind: 'user_message' } }]), false)
  assert.equal(botUsingScreen([{ body: { kind: 'tool_call', name: 'box_shell', status: 'running' } }]), false)
})

test('takeover request is consumed once', () => {
  requestTakeover('bot-1')
  assert.equal(consumeTakeover('bot-1'), true)
  assert.equal(consumeTakeover('bot-1'), false)
})

test('reset says files in the Files list stay', () => {
  assert.match(RESET_CONFIRM, /Files in the Files list stay/)
  assert.match(RESET_CONFIRM, /saved site logins/)
  assert.doesNotMatch(RESET_CONFIRM, /files and installed software will be erased/)
  assert.match(BOX_STOP_FAIL, /Try again/)
  assert.match(BOX_RESET_FAIL, /Try again/)
})

test('controlBar: says who has the screen; hidden when not live', () => {
  assert.deepEqual(controlBar(INITIAL_CONTROL, false, 'Ada'), { text: '', tone: '' })
  assert.deepEqual(controlBar({ on: true, confirmed: true }, true, 'Ada'), { text: "You're in control. Ada is paused.", tone: 'control' })
  assert.deepEqual(controlBar(INITIAL_CONTROL, true, 'Ada'), { text: "Ada is in control. You're watching.", tone: 'watch' })
})

test('Esc closes fullscreen first, then the pop-out, and ignores other keys', () => {
  assert.equal(escapeTarget('Escape', true, true), 'full')
  assert.equal(escapeTarget('Escape', false, true), 'pop')
  assert.equal(escapeTarget('Escape', false, false), null)
  assert.equal(escapeTarget('Enter', true, true), null)
})

test('the Screen card shows in any mode once the Bot has a computer; before that only Dev mode or a handoff grant', () => {
  assert.equal(screenShown(false, 'x-none'), false)
  assert.equal(screenShown(false, 'x-has', true), true)
  assert.equal(screenShown(true, 'x-none'), true)
  grantScreen('x-granted')
  assert.equal(screenShown(false, 'x-granted'), true)
})
