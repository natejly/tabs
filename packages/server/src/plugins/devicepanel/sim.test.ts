import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSims, tap, screenshot, udidOf, type Run } from './sim.js'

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
