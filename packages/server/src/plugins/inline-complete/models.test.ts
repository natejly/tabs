import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProviderInfo } from '@boathouse/protocol'
import { body, HOSTED_ROW, providersOf, rig } from './test/fakeComplete.js'

type Item = { id: string; speed: string; where: string; reason?: string; reasonKey?: string; auto?: boolean }
type Models = { items: Item[]; auto?: string; suggest?: string; usage: { calls: number; usd: number; capUsd: number; paused?: string } }
const models = async (r: ReturnType<typeof rig>): Promise<Models> => (await r.get('/api/complete/models')).json() as Promise<Models>

const PLAN: ProviderInfo = { id: 'claude-cli', name: 'Plan', connected: true, source: null, models: [{ id: 'claude-cli:m1', label: 'Plan one', pays: 'plan' }] }
const ATTENDED: ProviderInfo = { id: 'cursor', name: 'Attended', connected: true, source: null, models: [{ id: 'cursor:m2', label: 'Attended one' }] }
const OFFLINE: ProviderInfo = { id: 'grok', name: 'Offline', connected: false, source: null, models: [], unavailable: [{ id: 'grok:m3', label: 'Offline one', unavailable: 'Not signed in' }] }

test('the list marks plan, CLI and attended-only clients unsupported, each with a reasonKey', async () => {
  const r = rig({ providers: [...providersOf(), PLAN, ATTENDED, OFFLINE] })
  try {
    r.fake.speeds = { 'claude-cli:m1': 'no', 'cursor:m2': 'no' }
    const m = await models(r)
    const by = (id: string) => m.items.find((x) => x.id === id)!
    assert.equal(by('claude-cli:m1').speed, 'unsupported')
    assert.equal(by('claude-cli:m1').reasonKey, 'plan-cli')
    assert.equal(by('cursor:m2').reasonKey, 'attended-only')
    assert.equal(by('grok:m3').speed, 'unsupported')
    assert.equal(by('grok:m3').reasonKey, 'attended-only')
    for (const id of ['claude-cli:m1', 'cursor:m2', 'grok:m3']) assert.ok(by(id).reason, id)
    assert.equal(by('local:tiny').speed, 'fast')
    assert.equal(by('local:tiny').where, 'this computer')
    assert.equal(by(HOSTED_ROW.id).where, 'hosted')
    assert.equal(by(HOSTED_ROW.id).speed, 'slow')
  } finally { r.cleanup() }
})

test('a model whose client has no complete is unsupported with the no-client reason', async () => {
  const r = rig({ providers: [{ id: 'openai', name: 'Hosted', connected: true, source: null, models: [HOSTED_ROW] }] })
  try {
    r.fake.speeds[HOSTED_ROW.id] = 'no'
    const it = (await models(r)).items[0]!
    assert.equal(it.speed, 'unsupported')
    assert.equal(it.reasonKey, 'no-client')
    assert.match(it.reason!, /cannot be used for completions/)
  } finally { r.cleanup() }
})

test('Auto picks the local model and never a hosted one; a hosted model is used only when picked by id', async () => {
  const r = rig()
  try {
    r.fake.speeds[HOSTED_ROW.id] = 'fast' // even a fast hosted model is not Auto
    let m = await models(r)
    assert.equal(m.auto, 'local:tiny')
    assert.equal(m.items.find((x) => x.id === 'local:tiny')!.auto, true)
    assert.equal(m.items.find((x) => x.id === HOSTED_ROW.id)!.auto, undefined)
    await r.post('/api/complete', body())
    assert.equal(r.fake.seen[0]!.model, 'local:tiny')
    r.set({ model: HOSTED_ROW.id })
    r.engine.forgetModels()
    m = await models(r)
    assert.equal(m.auto, undefined)
    await r.post('/api/complete', body({ streamId: 's2', prefix: 'other(' }))
    assert.equal(r.fake.seen[1]!.model, HOSTED_ROW.id)
  } finally { r.cleanup() }
})

test('with only hosted models and an empty setting, Auto is none: 429 off and no provider call', async () => {
  const r = rig({ providers: providersOf({ local: false }) })
  try {
    r.fake.speeds[HOSTED_ROW.id] = 'fast'
    const res = await r.post('/api/complete', body())
    assert.equal(res.status, 429)
    assert.deepEqual(await res.json(), { paused: 'off' })
    assert.equal(r.fake.n, 0)
    const m = await models(r)
    assert.equal(m.auto, undefined)
    assert.equal(m.usage.paused, 'off')
  } finally { r.cleanup() }
})

test('suggest names the first fast hosted model but POST never uses it', async () => {
  const r = rig({ providers: [...providersOf({ local: false }), { id: 'cursor', name: 'Attended', connected: true, source: null, models: [{ id: 'cursor:f', label: 'F' }] }] })
  try {
    r.fake.speeds = { [HOSTED_ROW.id]: 'slow', 'cursor:f': 'fast' }
    assert.equal((await models(r)).suggest, 'cursor:f')
    r.fake.speeds = { [HOSTED_ROW.id]: 'fast', 'cursor:f': 'fast' }
    r.engine.forgetModels()
    assert.equal((await models(r)).suggest, HOSTED_ROW.id)
    assert.equal((await r.post('/api/complete', body())).status, 429)
    assert.equal(r.fake.n, 0)
  } finally { r.cleanup() }
})

test('a slow model the owner picked still gets requests; a listed model whose client cannot complete is refused', async () => {
  const r = rig()
  try {
    r.set({ model: HOSTED_ROW.id })
    assert.equal((await r.post('/api/complete', body())).status, 200)
    assert.equal(r.fake.seen[0]!.model, HOSTED_ROW.id)
    r.fake.speeds[HOSTED_ROW.id] = 'no'
    r.engine.forgetModels()
    const res = await r.post('/api/complete', body({ streamId: 's2', prefix: 'other(' }))
    assert.equal(res.status, 429)
    assert.equal(r.fake.n, 1)
  } finally { r.cleanup() }
})

test('an unknown model setting falls back to Auto', async () => {
  const r = rig()
  try {
    r.set({ model: 'openai:gone' })
    assert.equal((await r.post('/api/complete', body())).status, 200)
    assert.equal(r.fake.seen[0]!.model, 'local:tiny')
  } finally { r.cleanup() }
})

test('a custom provider on a private address is "your server"; a public one is hosted', async () => {
  const mk = (id: string, baseUrl: string): ProviderInfo => ({ id: id as never, name: id, custom: true, baseUrl, connected: true, source: null, models: [{ id: `${id}:m`, label: id }] })
  const r = rig({ providers: [mk('mine', 'http://192.168.1.5:8000/v1'), mk('cloud', 'https://api.example.com/v1')] })
  try {
    const m = await models(r)
    assert.equal(m.items.find((x) => x.id === 'mine:m')!.where, 'your server')
    assert.equal(m.items.find((x) => x.id === 'cloud:m')!.where, 'hosted')
  } finally { r.cleanup() }
})
