import assert from 'node:assert/strict'
import test from 'node:test'
import { filesState, micState, notifState } from './permsProbe'

const err = (code: string) => () => { throw Object.assign(new Error(code), { code }) }

test('files: readable TCC db = granted, EPERM = denied, missing = unknown, non-mac = granted', () => {
  let seen = ''
  assert.equal(filesState('darwin', '/Users/a', (p) => { seen = p }), 'granted')
  assert.equal(seen, '/Users/a/Library/Application Support/com.apple.TCC/TCC.db')
  assert.equal(filesState('darwin', '/h', err('EPERM')), 'denied')
  assert.equal(filesState('darwin', '/h', err('EACCES')), 'denied')
  assert.equal(filesState('darwin', '/h', err('ENOENT')), 'unknown')
  assert.equal(filesState('linux', '/h', err('EPERM')), 'granted')
})

test('mic and notification states', () => {
  assert.equal(micState('darwin', 'granted'), 'granted')
  assert.equal(micState('darwin', 'not-determined'), 'unknown')
  assert.equal(micState('darwin', 'denied'), 'denied')
  assert.equal(micState('darwin', 'restricted'), 'denied')
  assert.equal(micState('win32', 'denied'), 'granted')
  assert.equal(notifState(false, true), 'denied')
  assert.equal(notifState(true, false), 'unknown')
  assert.equal(notifState(true, true), 'granted')
})
