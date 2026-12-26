import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyBrowserShim } from './browsershim.js'

test('on Linux the marker becomes BROWSER and is removed', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'bs-'))
  const env: Record<string, string> = { TABS_BROWSER_SHIM: '1' }
  applyBrowserShim(env, 'linux', tmp, {})
  assert.equal(env.TABS_BROWSER_SHIM, undefined)
  assert.ok(env.BROWSER?.startsWith(tmp))
  assert.match(readFileSync(env.BROWSER!, 'utf8'), /7777;open;/)
  assert.ok(statSync(env.BROWSER!).mode & 0o100)
})
test('elsewhere, and without the marker, nothing is set', () => {
  const a: Record<string, string> = { TABS_BROWSER_SHIM: '1' }
  applyBrowserShim(a, 'darwin'); assert.deepEqual(a, {})
  const b: Record<string, string> = { X: '1' }
  applyBrowserShim(b, 'linux', undefined, {}); assert.deepEqual(b, { X: '1' })
})
test('a BROWSER the owner set, even empty, is kept', () => {
  const a: Record<string, string> = { TABS_BROWSER_SHIM: '1' }
  applyBrowserShim(a, 'linux', tmpdir(), { BROWSER: '' }); assert.deepEqual(a, {})
  const b: Record<string, string> = { TABS_BROWSER_SHIM: '1', BROWSER: '/usr/bin/firefox' }
  applyBrowserShim(b, 'linux', tmpdir(), {}); assert.deepEqual(b, { BROWSER: '/usr/bin/firefox' })
})
