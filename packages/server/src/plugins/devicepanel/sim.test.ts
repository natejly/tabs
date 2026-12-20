import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSims, tap, screenshot, udidOf, runTool, parseAx, ToolBody, type Run } from './sim.js'

const U = '11111111-2222-3333-4444-555555555555'
test('devicepanel parses simctl output and skips unavailable runtimes', () => {
    const j = JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-18-2': [{ udid: U, name: 'iPhone 16', state: 'Booted', isAvailable: true }, { udid: 'x', name: 'Old', state: 'Shutdown', isAvailable: false }] } })
    assert.deepEqual(parseSims(j), [{ udid: U, name: 'iPhone 16', os: 'iOS 18.2', state: 'Booted', booted: true }])
  })
test('devicepanel rejects ids that are not simulator udids', () => { assert.throws(() => udidOf('--help')) })
test('devicepanel turns screenshot fractions into points for idb', async () => {
    const calls: string[][] = []
    const run: Run = async (_c, a) => { calls.push(a); return Buffer.from(a[0] === 'describe' ? JSON.stringify({ screen_dimensions: { width_points: 400, height_points: 800 } }) : '') }
    await tap(U, 0.5, 0.25, run)
    assert.deepEqual(calls[1], ['ui', 'tap', '200', '200', '--udid', U])
    await assert.rejects(tap(U, 2, 0, run), /fractions/)
    assert.equal((await screenshot(U, async () => Buffer.from('png'))).toString(), 'png')
  })

test('devicepanel Tools drawer builds fixed simctl lines and rejects odd input', async () => {
  const calls: string[][] = []
  const run: Run = async (c, a) => { calls.push([c, ...a]); return Buffer.from('') }
  await runTool(U, ToolBody.parse({ t: 'appearance', mode: 'dark' }), run)
  await runTool(U, ToolBody.parse({ t: 'location', lat: 37.3, lon: -122 }), run)
  await runTool(U, ToolBody.parse({ t: 'permission', action: 'grant', service: 'photos', bundle: 'com.x.App' }), run)
  assert.deepEqual(calls[0], ['xcrun', 'simctl', 'ui', U, 'appearance', 'dark'])
  assert.deepEqual(calls[1], ['xcrun', 'simctl', 'location', U, 'set', '37.3,-122'])
  assert.deepEqual(calls[2], ['xcrun', 'simctl', 'privacy', U, 'grant', 'photos', 'com.x.App'])
  assert.throws(() => ToolBody.parse({ t: 'permission', action: 'grant', service: 'photos', bundle: '--help; rm' }))
  assert.throws(() => ToolBody.parse({ t: 'location', lat: 91, lon: 0 }))
})
test('devicepanel turns idb accessibility frames into fractions of the screen', () => {
  const j = JSON.stringify([{ AXLabel: 'Go', type: 'Button', frame: { x: 100, y: 200, width: 50, height: 40 } }, { AXLabel: 'x', frame: { x: 0, y: 0, width: 0, height: 0 } }])
  assert.deepEqual(parseAx(j, { w: 400, h: 800 }), [{ label: 'Go', type: 'Button', x: 0.25, y: 0.25, w: 0.125, h: 0.05 }])
})
