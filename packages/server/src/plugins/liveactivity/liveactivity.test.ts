import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { seal } from '../../secrets.js'
import liveactivity, { apns, onAgent } from './index.js'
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

test('sec-5-14: hidden (the default) the push carries no Bot name and no phase detail; shown it carries both', () => {
  const state = (o: Parameters<typeof activityBody>[0]) => (activityBody({ ...o, nowS: 1 }).aps as { 'content-state': Record<string, unknown>; event: string })
  const hidden = state({ name: 'Tax Bot', phase: 'waiting_approval', headline: 'Needs your approval', hide: true })
  assert.deepEqual([hidden['content-state'].name, hidden['content-state'].phase, hidden['content-state'].headline, hidden.event], ['Tabs', 'running', 'Working', 'update'])
  const done = state({ name: 'Tax Bot', phase: 'failed', headline: 'Failed', hide: true })
  assert.deepEqual([done['content-state'].name, done['content-state'].phase, done['content-state'].headline, done.event], ['Tabs', 'completed', 'Done', 'end']) // a failure does not tell Apple it failed
  assert.ok(!JSON.stringify([hidden, done]).includes('Tax Bot'))
  const shown = state({ name: 'Tax Bot', phase: 'waiting_approval', headline: 'Needs your approval' })
  assert.deepEqual([shown['content-state'].name, shown['content-state'].phase], ['Tax Bot', 'waiting_approval'])
})

test('sec-5-14: the plugin setting decides what onAgent sends, (route gates: plugins/devices/qff1.test.ts)', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [liveactivity])
  try {
    const pem = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    ctx.store('liveactivity_config').put({ id: 'main', teamId: 'ABCDE12345', keyId: 'KEY1234567', bundleId: 'com.x.app', sandbox: true, keySealed: seal(root, pem) })
    const sent: string[] = []
    apns.transport = async (_h, _p, _hd, body) => { sent.push(body); return 200 }
    ctx.store('liveactivity_tokens').put({ id: 'a1', token: 'ab'.repeat(20), updatedAt: 1 })
    await onAgent(ctx, { id: 'a1', name: 'Tax Bot', status: 'working' })
    assert.equal(sent.length, 1)
    assert.ok(!sent[0]!.includes('Tax Bot'), 'default: no name')
    ctx.settings.put({ plugins: { liveactivity: { hideDetails: false } } }, 'owner')
    ctx.store('liveactivity_tokens').put({ id: 'a2', token: 'cd'.repeat(20), updatedAt: 1 })
    await onAgent(ctx, { id: 'a2', name: 'Tax Bot', status: 'working' })
    assert.ok(sent[1]!.includes('Tax Bot'), 'switched off: the name goes')
  } finally { apns.transport = undefined; cleanup() }
})
