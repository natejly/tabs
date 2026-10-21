import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { secrets } from './secrets.js'

test('encrypt/decrypt round trip; key file 0600 and reused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-'))
  const a = secrets(dir)
  const enc = a.encrypt('sk-secret-123')
  assert.doesNotMatch(enc, /secret/)
  assert.notEqual(a.encrypt('sk-secret-123'), enc) // random iv
  assert.equal(secrets(dir).decrypt(enc), 'sk-secret-123') // same key from disk
  assert.equal(fs.statSync(path.join(dir, 'secrets.key')).mode & 0o777, 0o600)
  assert.throws(() => a.decrypt(enc.slice(0, -4) + 'AAAA'))
  assert.throws(() => secrets(fs.mkdtempSync(path.join(os.tmpdir(), 'sec-'))).decrypt(enc))
  fs.rmSync(dir, { recursive: true, force: true })
})
