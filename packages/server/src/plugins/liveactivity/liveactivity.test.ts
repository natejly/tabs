import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import { activityBody, nextPhase, providerToken, sendActivity } from './apns.js'

test('phases follow the Bot status, and a finished run is completed or failed once', () => {
  assert.equal(nextPhase(undefined, 'thinking', false), 'starting')
  assert.equal(nextPhase('starting', 'working', false), 'running')
  assert.equal(nextPhase('running', 'waiting', false), 'waiting_approval')
  assert.equal(nextPhase('waiting_approval', 'thinking', false), 'running')
  assert.equal(nextPhase('running', 'idle', false), 'completed')
  assert.equal(nextPhase('running', 'idle', true), 'failed')
  assert.equal(nextPhase(undefined, 'idle', false), undefined)
})

test('a finished run ends the activity and stays 15 minutes', () => {
  const b = activityBody({ name: 'A', phase: 'completed', headline: 'Done', nowS: 1000 }).aps as Record<string, unknown>
  assert.equal(b.event, 'end'); assert.equal(b['dismissal-date'], 1900); assert.equal(b['stale-date'], 1600)
  assert.equal((activityBody({ name: 'A', phase: 'running', headline: 'x', nowS: 1 }).aps as Record<string, unknown>).event, 'update')
})

test('the provider token is a verifiable ES256 JWT and the push goes to the right host and topic', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
  const cfg = { teamId: 'ABCDE12345', keyId: 'KEY1234567', bundleId: 'com.x.app', sandbox: true }
  const [h, p, s] = providerToken(cfg, pem, 5).split('.')
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s!, 'base64url')))
  let seen: { host: string; path: string; topic: string } | undefined
  const st = await sendActivity(cfg, pem, 'ab12', { aps: {} }, async (host, path, hd) => { seen = { host, path, topic: hd['apns-topic']! }; return 200 })
  assert.equal(st, 200); assert.deepEqual(seen, { host: 'api.sandbox.push.apple.com', path: '/3/device/ab12', topic: 'com.x.app.push-type.liveactivity' })
})
