import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { credentialStoreContract } from './slots.contract.js'
import { fileStore, open, seal } from './secrets.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'secrets-'))

test('seal/open round-trips; ciphertext is not the plaintext and differs per call', () => {
  const root = tmp()
  const a = seal(root, 'refresh-token-123')
  assert.ok(!a.includes('refresh-token-123'))
  assert.notEqual(a, seal(root, 'refresh-token-123'))
  assert.equal(open(root, a), 'refresh-token-123')
  fs.rmSync(root, { recursive: true })
})

test('secrets.key is 32 bytes at mode 0600, created once and reused', () => {
  const root = tmp()
  const sealed = seal(root, 'x')
  const f = path.join(root, 'secrets.key')
  assert.equal(fs.statSync(f).mode & 0o777, 0o600)
  assert.equal(fs.readFileSync(f).length, 32)
  const before = fs.readFileSync(f)
  assert.equal(open(root, sealed), 'x')
  assert.deepEqual(fs.readFileSync(f), before)
  fs.rmSync(root, { recursive: true })
})

test('a tampered or foreign-key ciphertext does not open', () => {
  const root = tmp(), other = tmp()
  const s = seal(root, 'secret')
  const bytes = Buffer.from(s.slice(3), 'base64')
  bytes[bytes.length - 1]! ^= 1
  assert.throws(() => open(root, `v1:${bytes.toString('base64')}`))
  assert.throws(() => open(other, s))
  assert.throws(() => open(root, 'garbage'))
  fs.rmSync(root, { recursive: true }); fs.rmSync(other, { recursive: true })
})

test('a damaged key file is refused, not replaced', () => {
  const root = tmp()
  fs.writeFileSync(path.join(root, 'secrets.key'), Buffer.alloc(5), { mode: 0o600 })
  assert.throws(() => seal(root, 'x'), /secrets\.key/)
  fs.rmSync(root, { recursive: true })
})

// ---- credential-store: file ----
credentialStoreContract('file', () => {
  const logs: string[] = []
  const { log, error, warn } = console
  const grab = (...a: unknown[]) => void logs.push(a.join(' '))
  console.log = console.error = console.warn = grab
  process.once('beforeExit', () => Object.assign(console, { log, error, warn }))
  return { impl: fileStore(tmp()), logs: () => logs }
})

test('file credential-store: boathouse.master is the key file; names are validated; files are 0600', async () => {
  const root = tmp()
  const s = fileStore(root)
  assert.equal(await s.get('boathouse.master'), (seal(root, 'x'), fs.readFileSync(path.join(root, 'secrets.key')).toString('base64')))
  await s.set('tok', 'v')
  assert.equal(fs.statSync(path.join(root, 'credentials', 'tok')).mode & 0o777, 0o600)
  await assert.rejects(s.set('../evil', 'v'))
  await assert.rejects(s.set('boathouse.master', 'x'), /not writable/) // a second copy of the key would diverge from secrets.key
  await assert.rejects(s.del('boathouse.master'), /not deletable/)
  assert.equal(open(root, seal(root, 'still opens')), 'still opens')
  await assert.rejects(s.get('a/b'))
  fs.rmSync(root, { recursive: true })
})
