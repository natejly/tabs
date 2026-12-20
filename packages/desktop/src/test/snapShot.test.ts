import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SNAPSHOT_SETTINGS } from '@boathouse/protocol'
import { capText, createCaptureQueue, fitSize, helperAction, helperBounds, pickWindow, snapShotWithDefaults, validateSnapShotPatch } from '../main/snapShotLogic'
import { privacyPaneUrl } from '../main/privacy'

const w = (id: number, pid: number) => ({ id, pid, app: 'A', title: '', bundlePath: '', x: 0, y: 0, w: 100, h: 100 })

test('pickWindow skips our own windows and takes the frontmost other one', () => {
  assert.equal(pickWindow([w(1, 10), w(2, 20), w(3, 30)], new Set([10]))?.id, 2)
  assert.equal(pickWindow([w(1, 10)], new Set([10])), undefined)
})

test('fitSize caps at 2560x1600, keeps the ratio and never scales up', () => {
  assert.deepEqual(fitSize(5120, 3200), { width: 2560, height: 1600 })
  assert.deepEqual(fitSize(1000, 500), { width: 1000, height: 500 })
  assert.deepEqual(fitSize(2560, 3200), { width: 1280, height: 1600 })
})

test('settings default to off and bad stored values fall back per key', () => {
  assert.deepEqual(snapShotWithDefaults(undefined), DEFAULT_SNAPSHOT_SETTINGS)
  assert.equal(DEFAULT_SNAPSHOT_SETTINGS.enabled, false)
  const s = snapShotWithDefaults({ enabled: true, shortcut: 'x', sound: 'bang', flash: 'yes', includeText: true })
  assert.deepEqual([s.enabled, s.shortcut, s.sound, s.flash, s.includeText], [true, DEFAULT_SNAPSHOT_SETTINGS.shortcut, 'pop', true, true])
})

test('patch validation rejects unknown keys, bad sounds and shortcuts without a modifier', () => {
  assert.deepEqual(validateSnapShotPatch({ sound: 'shutter', flash: false }), { patch: { sound: 'shutter', flash: false } })
  for (const bad of [{ sound: 'x' }, { shortcut: 'S' }, { enabled: 1 }, { nope: true }, null]) assert.ok('error' in validateSnapShotPatch(bad), JSON.stringify(bad))
})

test('queue runs one capture at a time, drains what arrived meanwhile, and drops past the cap', async () => {
  let runs = 0, release!: () => void
  const q = createCaptureQueue(() => new Promise<void>((r) => { runs++; release = r }), 2)
  q.trigger(); q.trigger(); q.trigger(); q.trigger() // 1 running + 2 waiting; the 4th is dropped
  for (let i = 0; i < 3; i++) { await new Promise((r) => setImmediate(r)); release() }
  await new Promise((r) => setImmediate(r))
  assert.equal(runs, 3)
  assert.equal(q.busy, false)
})

test('capText trims and caps; helper actions are only drag and reveal', () => {
  assert.equal(capText('  hi \n'), 'hi')
  assert.equal(capText('x'.repeat(40_000)).length, 32_000)
  assert.equal(helperAction('tabs-helper://drag'), 'drag')
  assert.equal(helperAction('https://evil.test'), null)
})

test('helper window sits under Settings, flush to the screen bottom when there is no room', () => {
  const work = { x: 0, y: 25, width: 1440, height: 875 }
  assert.deepEqual(helperBounds({ x: 100, y: 100, width: 700, height: 500 }, work), { x: 280, y: 608, width: 340, height: 92 })
  assert.equal(helperBounds({ x: 100, y: 100, width: 700, height: 790 }, work).y, 25 + 875 - 92 - 8)
  assert.equal(helperBounds(null, work).x, 550)
})

test('privacy panes: SnapShots panes map to fixed Settings URLs, unknown names to null', () => {
  assert.match(privacyPaneUrl('screen')!, /Privacy_ScreenCapture$/)
  assert.match(privacyPaneUrl('accessibility')!, /Privacy_Accessibility$/)
  assert.equal(privacyPaneUrl('https://x'), null)
})
