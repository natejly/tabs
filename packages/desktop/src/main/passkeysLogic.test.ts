import assert from 'node:assert/strict'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { test } from 'node:test'
import { addPasskey, canCreate, checkPin, createPasskey, matching, newPin, passkeyHost, pinProblem, readCreate, readGet, rpIdFor, signIn } from './passkeysLogic'

const b = (s: string) => Buffer.from(s, 'base64url')
const CH = Buffer.alloc(32, 7).toString('base64url')
const req = (o: object = {}) => readCreate({ rpName: 'Site', userId: Buffer.from('u1').toString('base64url'), userName: 'ann', displayName: 'Ann', challenge: CH, algs: [-7], exclude: [], uv: 'required', credProps: true, ...o })!
const at = { origin: 'https://login.example.com', rpId: 'example.com', profile: 'default', verified: true, now: 1 }

test('only secure hosts, never an IP address or another scheme', () => {
  assert.equal(passkeyHost('https://example.com'), 'example.com')
  assert.equal(passkeyHost('http://localhost:3000'), 'localhost')
  for (const o of ['http://example.com', 'https://127.0.0.1', 'https://[::1]', 'file://', 'null', '', 'http://localhost.evil.com']) assert.equal(passkeyHost(o), null, o)
})

test('a page may name its own host or a real parent domain, nothing else', () => {
  assert.equal(rpIdFor('https://login.example.com'), 'login.example.com')
  assert.equal(rpIdFor('https://login.example.com', 'example.com'), 'example.com')
  assert.equal(rpIdFor('https://login.example.com', 'EXAMPLE.com'), 'example.com')
  for (const [o, id] of [['https://evil.com', 'example.com'], ['https://notexample.com', 'example.com'], ['https://example.com', 'login.example.com'], ['https://a.github.io', 'github.io'], ['https://a.co.uk', 'co.uk'], ['https://example.com', 'com'],
    ['https://example.com.evil.net', 'example.com'], ['https://login.example.com', 'example.com/x'], ['https://login.example.com', 'x@example.com'], ['https://login.example.com', 'example.com:443'], ['https://login.example.com', ''], ['http://a.localhost', 'localhost'], ['http://login.example.com', 'example.com']] as const) assert.equal(rpIdFor(o, id), null, `${o} ${id}`)
})

test('a new passkey verifies: the site hash, flags, key and origin are right, and a sign-in checks out with the public key', () => {
  const { key, answer } = createPasskey(req(), at)
  assert.ok(answer.t === 'created')
  const ad = b(answer.authData)
  assert.deepEqual(ad.subarray(0, 32), createHash('sha256').update('example.com').digest())
  assert.equal(ad[32], 0x45) // present, verified, key attached
  assert.equal(ad.readUInt16BE(53), 32); assert.equal(ad.subarray(55, 87).toString('base64url'), answer.id)
  assert.ok(b(answer.attestation).includes(ad))
  assert.deepEqual(JSON.parse(b(answer.clientData).toString()), { type: 'webauthn.create', challenge: CH, origin: at.origin, crossOrigin: false })
  assert.ok(!JSON.stringify(answer).includes(key.key), 'the private key never goes to the page')
  const s = signIn(key, readGet({ challenge: CH, allow: [], uv: 'required' })!, { origin: at.origin, verified: true })
  assert.ok(s.t === 'signed')
  assert.equal(b(s.authData)[32], 0x05)
  const pub = createPublicKey({ key: b(answer.publicKey), format: 'der', type: 'spki' })
  const signed = Buffer.concat([b(s.authData), createHash('sha256').update(b(s.clientData)).digest()])
  assert.equal(verify('sha256', signed, pub, b(s.signature)), true)
  assert.equal(verify('sha256', Buffer.concat([signed, Buffer.from('x')]), pub, b(s.signature)), false)
})

test('a key is offered only to its own site and profile, and to the accounts the site named', () => {
  const a = createPasskey(req(), at).key, other = createPasskey(req({ userId: Buffer.from('u2').toString('base64url') }), at).key
  const keys = addPasskey(addPasskey([], a), other)
  assert.equal(matching(keys, 'example.com', 'default', []).length, 2)
  assert.deepEqual(matching(keys, 'example.com', 'default', [a.id]).map((k) => k.id), [a.id])
  assert.equal(matching(keys, 'example.com', 'work', []).length, 0)
  assert.equal(matching(keys, 'login.example.com', 'default', []).length, 0)
  assert.equal(addPasskey(keys, createPasskey(req(), at).key).length, 2, 'a second one for the same account replaces the first')
})

test('requests are read field by field; what Tabs cannot make is left to the browser', () => {
  for (const bad of [null, 'x', {}, { challenge: CH }, { ...req(), challenge: 'short' }, { ...req(), userId: '' }, { ...req(), exclude: [5] }]) assert.equal(readCreate(bad), null)
  assert.equal(readGet({ challenge: CH, allow: 'x' }), null)
  assert.equal(req({ userName: 'a\u202Eb\u0000c' }).userName, 'a b c')
  assert.equal(canCreate(req({ algs: [-257] })), false)
  assert.equal(canCreate(req({ attachment: 'cross-platform' })), false)
  assert.equal(canCreate(req({ algs: [-257, -7] })), true)
})

test('the PIN: weak ones are refused, five wrong tries lock it, the right one clears the count', () => {
  for (const p of ['1234', '111111', '123456', '', 5]) assert.ok(pinProblem(p), String(p))
  assert.equal(pinProblem('839275'), null)
  let pin = newPin('839275')
  assert.ok(!JSON.stringify(pin).includes('839275'))
  assert.equal(checkPin(pin, '839275', 0).ok, true)
  for (let i = 0; i < 5; i++) { const r = checkPin(pin, 'nope99', 1000); assert.equal(r.ok, false); pin = r.pin }
  assert.equal(checkPin(pin, '839275', 1001).ok, false, 'locked')
  assert.equal(checkPin(pin, '839275', 1000 + 5 * 60_000).ok, true)
})
