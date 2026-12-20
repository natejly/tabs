import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { certInfoOf } from '../shared/certInfo'

test('certInfoOf reads issuer, dates and a hex SHA-256 from a PEM, and refuses junk', () => {
  const d = mkdtempSync(join(tmpdir(), 'cert-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(d, 'k.pem'), '-out', join(d, 'c.pem'), '-days', '30', '-subj', '/CN=fake.test/O=Fake CA'], { stdio: 'ignore' })
  const i = certInfoOf(readFileSync(join(d, 'c.pem'), 'utf8'))
  assert.ok(i && i.issuer.includes('fake.test') && /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(i.sha256))
  assert.ok(Date.parse(i.validTo) > Date.parse(i.validFrom))
  assert.equal(certInfoOf('not a cert'), null)
  assert.equal(certInfoOf(undefined), null)
  assert.equal(certInfoOf('x'.repeat(30000)), null)
})
