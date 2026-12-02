import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeSealer, openSealedJson, type SealBackend } from '../main/sealLogic'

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

const empty = () => ({ logins: [] as string[], importedAt: 0 })

test('an existing store that cannot be opened is never writable (no fresh store sealed over the owner data)', async () => {
  const { backend, syncEncryptString } = fake()
  const onDisk = syncEncryptString(JSON.stringify({ logins: ['alice'], importedAt: 5 }))
  const failing: SealBackend = { ...backend, decryptStringAsync: async () => { throw new Error('safeStorage.decryptStringAsync is temporarily unavailable.') } }
  assert.deepEqual(await openSealedJson(makeSealer(failing), () => onDisk, empty), { value: empty(), writable: false })
  assert.deepEqual(await openSealedJson(makeSealer(backend), () => Buffer.from('not sealed'), empty), { value: empty(), writable: false }) // garbage
  assert.deepEqual(await openSealedJson(makeSealer(backend), () => { throw new Error('EACCES') }, empty), { value: empty(), writable: false })
})

test('a readable or missing store is writable only while the seal is available', async () => {
  const { backend, syncEncryptString } = fake()
  const onDisk = syncEncryptString(JSON.stringify({ logins: ['alice'] }))
  assert.deepEqual(await openSealedJson(makeSealer(backend), () => onDisk, empty), { value: { logins: ['alice'], importedAt: 0 }, writable: true })
  assert.deepEqual(await openSealedJson(makeSealer(backend), () => undefined, empty), { value: empty(), writable: true })
  assert.equal((await openSealedJson(makeSealer(fake(false).backend), () => undefined, empty)).writable, false)
  assert.equal((await openSealedJson(makeSealer({ ...backend, isAsyncEncryptionAvailable: async () => { throw new Error('x') } }), () => undefined, empty)).writable, false)
})
