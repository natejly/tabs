import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { CLIENT_SECRETS, clientSecretBody } from './session.js'

const KEY = 'sk-test-SECRETKEY1234'

test('realtime session: short-lived ek token, key stays on the server, mock skips OpenAI', async () => {
  const m = makeCtx(new FakeClaude([]))
  storeKey(m.ctx, 'openai', KEY)
  const calls: { url: string; auth: string; body: string }[] = []
  const prev = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), auth: String((init?.headers as Record<string, string>).authorization), body: String(init?.body) })
    return Response.json({ value: 'ek_phone', expires_at: 1_700_000_000 })
  }) as typeof fetch
  const app = createApp(m.ctx, 'tok')
  const post = (headers: Record<string, string>, body: unknown) =>
    app.request('/api/voice/realtime/session', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  try {
    assert.equal((await post({}, { voice: 'alloy' })).status, 401)
    const no = await post({ authorization: 'Bearer tok' }, { voice: 'nope' })
    assert.equal(no.status, 400)
    const ok = await post({ authorization: 'Bearer tok' }, { voice: 'coral' })
    assert.equal(ok.status, 200)
    const j = await ok.json() as { token: string; expiresAt: number; url: string; voice: string }
    assert.equal(j.token, 'ek_phone')
    assert.equal(j.expiresAt, 1_700_000_000)
    assert.equal(j.voice, 'coral')
    assert.match(j.url, /^wss:\/\/api\.openai\.com\/v1\/realtime/)
    assert.ok(!JSON.stringify(j).includes(KEY))
    assert.equal(calls.length, 1)
    assert.equal(calls[0]!.url, CLIENT_SECRETS)
    assert.equal(calls[0]!.auth, `Bearer ${KEY}`)
    const sent = JSON.parse(calls[0]!.body)
    assert.equal(sent.expires_after.seconds, 600)
    assert.equal(sent.session.audio.input.turn_detection.create_response, false)
    assert.equal(sent.session.audio.input.turn_detection.interrupt_response, true)
    assert.equal(sent.session.audio.output.voice, 'coral')
    assert.deepEqual(sent, clientSecretBody('coral'))
    const row = m.ctx.audit.list().find((e) => e.kind === 'voice.realtime_session')!
    assert.ok(!JSON.stringify(row).includes(KEY))
    assert.ok(!JSON.stringify(row).includes('ek_phone'))
    process.env.BOATHOUSE_VOICE_MOCK = '1'
    const mock = await post({ authorization: 'Bearer tok' }, {})
    assert.equal((await mock.json() as { token: string }).token, 'ek_mock')
    assert.equal(calls.length, 1, 'mock does not call OpenAI')
  } finally {
    globalThis.fetch = prev
    delete process.env.BOATHOUSE_VOICE_MOCK
    m.cleanup()
  }
})

test('realtime session: no key is 503 and the eleventh mint in a minute is refused', async () => {
  const m = makeCtx(new FakeClaude([]))
  const prev = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ value: 'ek_x', expires_at: 1 })) as typeof fetch
  const app = createApp(m.ctx, 'tok')
  const post = () => app.request('/api/voice/realtime/session', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: '{}' })
  try {
    const no = await post()
    assert.equal(no.status, 503)
    assert.ok(!JSON.stringify(await no.json()).includes('sk-'))
    storeKey(m.ctx, 'openai', KEY)
    for (let i = 0; i < 10; i++) assert.equal((await post()).status, 200)
    assert.equal((await post()).status, 429)
  } finally { globalThis.fetch = prev; m.cleanup() }
})
