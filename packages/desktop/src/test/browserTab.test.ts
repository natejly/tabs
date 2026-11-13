import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addrParts, allowChip, statusLine, statusWord, stepsTitle, typedUrl } from '../renderer/src/lib/browserTab'

test('plain status words', () => {
  assert.equal(statusWord('idle', { held: false, handoff: false }, false), 'Ready')
  assert.equal(statusWord('thinking', undefined, false), 'Thinking')
  assert.equal(statusWord('working', { held: false, handoff: false }, false), 'Working')
  assert.equal(statusWord('working', { held: false, handoff: false }, true), 'Needs you')
  assert.equal(statusWord('working', { held: false, handoff: true }, false), 'Needs you')
  assert.equal(statusWord('working', { held: true, handoff: false }, false), 'Ready')
  assert.equal(statusLine('Working', true), 'Paused while you drive')
  assert.equal(stepsTitle('Kite', true), 'WHERE KITE STOPPED')
  assert.equal(stepsTitle('Kite', false), 'WHAT KITE DID')
})
test('allowlist chip', () => {
  assert.equal(allowChip({ url: 'https://a.b/', site: 'a.b', allowed: true }), 'Allowed site')
  assert.equal(allowChip({ url: 'https://a.b/', site: 'a.b', allowed: false }), 'Asks first')
  assert.equal(allowChip({ url: 'about:blank', site: '', allowed: false }), null)
})
test('address bar parsing', () => {
  assert.deepEqual(addrParts('https://www.millhall.example/venue/q?x=1'), { host: 'millhall.example', rest: '/venue/q?x=1', secure: true })
  assert.equal(typedUrl('millhall.example/a'), 'https://millhall.example/a')
  assert.equal(typedUrl('javascript:alert(1)'), null)
  assert.equal(typedUrl('file:///etc/passwd'), null)
  assert.equal(typedUrl('two words'), null)
})
