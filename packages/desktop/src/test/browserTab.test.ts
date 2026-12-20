import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addrParts, allowChip, typedUrl } from '../renderer/src/lib/browserTab'

test('allowlist chip', () => {
  assert.equal(allowChip({ url: 'https://a.b/', site: 'a.b', allowed: true }), 'Allowed site')
  assert.equal(allowChip({ url: 'https://a.b/', site: 'a.b', allowed: false }), 'Asks first')
  assert.equal(allowChip({ url: 'about:blank', site: '', allowed: false }), null)
})
test('address bar parsing', () => {
  assert.deepEqual(addrParts('https://www.millhall.example/venue/q?x=1'), { host: 'millhall.example', rest: '/venue/q?x=1', secure: true, scheme: 'https://', rawHost: 'www.millhall.example' })
  assert.equal(typedUrl('millhall.example/a'), 'https://millhall.example/a')
  assert.equal(typedUrl('javascript:alert(1)'), null)
  assert.equal(typedUrl('file:///etc/passwd'), null)
  assert.equal(typedUrl('two words'), null)
})
