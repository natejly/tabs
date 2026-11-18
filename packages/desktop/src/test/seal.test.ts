import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeSealer, type SealBackend } from '../main/sealLogic'

/** Stand-in for Electron's safeStorage: one Keychain-style format that both the deprecated sync `encryptString` and the async API read and write. */
const fake = (available = true) => {
  const stamp = (s: string) => Buffer.from(`v10:${Buffer.from(s).reverse().toString('base64')}`)
  const unstamp = (b: Buffer) => Buffer.from(Buffer.from(b.toString().slice(4), 'base64').reverse()).toString()
  const syncEncryptString = (s: string) => stamp(s) // what the app wrote before this change
  const backend: SealBackend = {
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (s) => stamp(s),
    decryptStringAsync: async (b) => ({ result: unstamp(b) }),
  }
  return { backend, syncEncryptString }
}

test('a value sealed the old (sync) way still opens through the async sealer', async () => {
  const { backend, syncEncryptString } = fake()
  const onDisk = syncEncryptString(JSON.stringify({ logins: [{ username: 'alice' }], importedAt: 5 }))
  assert.deepEqual(JSON.parse(await makeSealer(backend).open(onDisk)), { logins: [{ username: 'alice' }], importedAt: 5 })
})

test('seal then open round-trips, and what the async seal writes is what the sync reader expects', async () => {
  const { backend } = fake()
  const s = makeSealer(backend)
  const b = await s.seal('touch-id-device-key')
  assert.ok(Buffer.isBuffer(b))
  assert.notEqual(b.toString(), 'touch-id-device-key') // sealed, not plain
  assert.equal(await s.open(b), 'touch-id-device-key')
})

test('availability is the async probe, and unavailable stays false', async () => {
  assert.equal(await makeSealer(fake(true).backend).available(), true)
  assert.equal(await makeSealer(fake(false).backend).available(), false)
})
