import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

/** The menu bar pill (notch) was cut. An app that updates over one with the pill saved still has `notch` in its local settings.json. */
test('a saved notch setting loads cleanly, other keys survive, and the next write drops it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cutnotch-'))
  const prev = process.env.BOATHOUSE_DATA_ROOT
  process.env.BOATHOUSE_DATA_ROOT = root
  try {
    const file = path.join(root, 'settings.json')
    fs.writeFileSync(file, JSON.stringify({ localToolPermission: 'always', halted: true, notch: { on: true, hideFullscreen: false, fallback: true, display: '3' } }))
    const ls = await import('../main/local-settings')
    assert.equal(ls.getLocalToolPermission(), 'always') // reads ignore the stale key
    assert.equal(ls.getHalted(), true)
    ls.setDevMode(true) // any write goes through the same path
    const after = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
    assert.ok(!('notch' in after), 'notch pref is gone')
    assert.deepEqual([after.localToolPermission, after.halted, after.devMode], ['always', true, true])
    ls.setDevMode(false) // idempotent: a second write changes nothing else
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).localToolPermission, 'always')
  } finally {
    if (prev === undefined) delete process.env.BOATHOUSE_DATA_ROOT; else process.env.BOATHOUSE_DATA_ROOT = prev
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('nothing in the app launches, signals or connects to the notch helper', () => {
  const main = path.join(import.meta.dirname, '../main')
  for (const f of fs.readdirSync(main)) {
    if (!/\.ts$/.test(f) || /\.test\.ts$/.test(f) || f === 'local-settings.ts') continue // local-settings drops the stale key
    assert.ok(!/notch/i.test(fs.readFileSync(path.join(main, f), 'utf8')), `${f} still mentions the notch`)
  }
  assert.ok(!/notch/i.test(fs.readFileSync(path.join(import.meta.dirname, '../preload/index.ts'), 'utf8')))
})
