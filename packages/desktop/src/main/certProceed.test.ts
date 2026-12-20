import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isCertCode, typedUnsafe } from '../shared/pageDialogs'

test('only click-through certificate errors offer Proceed', () => {
  assert.ok(isCertCode('ERR_CERT_AUTHORITY_INVALID') && isCertCode('ERR_CERT_DATE_INVALID'))
  assert.ok(!isCertCode('ERR_CERT_REVOKED') && !isCertCode('ERR_SSL_PROTOCOL_ERROR') && !isCertCode(''))
})

test('thisisunsafe typed on the warning is detected, other keys reset nothing but do not count', () => {
  let buf = '', hit = false
  for (const k of 'xxthisisunsafe') ({ buf, hit } = typedUnsafe(buf, k))
  assert.ok(hit)
  assert.equal(typedUnsafe('', 'Shift').hit, false)
})
