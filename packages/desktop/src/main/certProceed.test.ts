import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CertTrust } from './certTrust'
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

// sec-2-01: Proceed trusts one host on one port with the certificate and error that were shown, only after such a failure, and never for another one.
test('cert exceptions are keyed on host, port, certificate fingerprint and error', () => {
  const t = new CertTrust(), H = 'self.example', E = 'net::ERR_CERT_AUTHORITY_INVALID'
  assert.equal(t.proceed(H, 443, 0), false, 'no failure seen: nothing to proceed past')
  t.failed(H, 'sha256/AAA', E, 0)
  assert.equal(t.proceed(H, 8443, 1), true)
  t.request(H, 8443, 2)
  assert.equal(t.trusts(H, 'sha256/AAA', E, 3), true)
  assert.equal(t.trusts(H, 'sha256/BBB', E, 3), false, 'another certificate')
  assert.equal(t.trusts(H, 'sha256/AAA', 'net::ERR_CERT_DATE_INVALID', 3), false, 'another error')
  assert.equal(t.trusts('other.example', 'sha256/AAA', E, 3), false, 'another host')
  t.request(H, 443, 4) // a connection for another port of the same host, 8443 not used lately
  assert.equal(t.trusts(H, 'sha256/AAA', E, 4 + 60_000), false, 'the chosen port was not requested just now')
  t.request(H, 443, 70_000)
  assert.equal(t.trusts(H, 'sha256/AAA', E, 70_001), false, 'only port 443 was requested: the exception is for 8443')
})

test('a Proceed answers a recent failure only, and clearing site data forgets the exception', () => {
  const t = new CertTrust()
  t.failed('a.example', 'sha256/AAA', 'net::ERR_CERT_COMMON_NAME_INVALID', 0)
  assert.equal(t.proceed('a.example', 443, 10 * 60_000), false, 'ten minutes later it is not what the tab showed')
  assert.equal(t.proceed('a.example', 443, 1000), true)
  t.request('a.example', 443, 1000)
  assert.equal(t.trusts('a.example', 'sha256/AAA', 'net::ERR_CERT_COMMON_NAME_INVALID', 1001), true)
  t.forget('a.example')
  assert.equal(t.trusts('a.example', 'sha256/AAA', 'net::ERR_CERT_COMMON_NAME_INVALID', 1002), false)
})

// sec-2-01: a revoked or pinned-key failure is not click-through, so Proceed never answers it; an exception also ends after a day.
test('Proceed ignores non-click-through errors and expires', () => {
  const t = new CertTrust()
  t.failed('r.example', 'sha256/AAA', 'net::ERR_CERT_REVOKED', 0)
  assert.equal(t.proceed('r.example', 443, 1), false)
  t.failed('p.example', 'sha256/AAA', 'net::ERR_CERT_PINNED_KEY_MISSING', 0)
  assert.equal(t.proceed('p.example', 443, 1), false)
  const E = 'net::ERR_CERT_AUTHORITY_INVALID'
  t.failed('a.example', 'sha256/AAA', E, 0); t.proceed('a.example', 443, 1)
  const day = 24 * 3600_000
  t.request('a.example', 443, day + 2)
  assert.equal(t.trusts('a.example', 'sha256/AAA', E, day + 2), false, 'a day later the exception is gone')
})
