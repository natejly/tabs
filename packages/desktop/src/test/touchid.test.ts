import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { confirmTouchId, createTouchId, macTouchId, UNAVAILABLE, type TouchIdProvider } from '../main/touchid'

function setup(provider: TouchIdProvider, local = true) {
  const posts: { path: string; body: any }[] = []
  let key: string | undefined
  const t = createTouchId({
    provider, local: () => local,
    key: { get: () => key, set: (k) => { key = k } },
    post: async (path, body) => {
      posts.push({ path, body })
      if (path.endsWith('/reveal-challenge')) return { ok: true, status: 200, json: { nonce: 'n1' } }
      if (path.endsWith('/reveal')) return { ok: true, status: 200, json: { value: 'v' } }
      return { ok: true, status: 200, json: { ok: true } }
    },
  })
  return { t, posts, key: () => key }
}
const ok: TouchIdProvider = { available: () => true, prompt: async () => {} }

test('approve: enrolls once, prompts, posts an HMAC proof of the nonce', async () => {
  const s = setup(ok)
  await s.t.approve('a1', 'nonce1', 'Use gh', 'h1')
  await s.t.approve('a2', 'nonce2', 'Use gh', 'h2')
  assert.equal(s.posts.filter((p) => p.path.endsWith('/enroll')).length, 1)
  const r = s.posts.find((p) => p.path === '/api/approvals/a1/resolve')!
  assert.equal(r.body.resolution, 'allow-once')
  assert.equal(r.body.actionHash, 'h1') // the server re-verifies the card it was shown
  assert.equal(r.body.proof, createHmac('sha256', Buffer.from(s.key()!, 'base64')).update('nonce1').digest('hex'))
})

test('unavailable (no sensor or remote server) fails closed with the Mac message, posting nothing', async () => {
  for (const s of [setup({ available: () => false, prompt: async () => {} }), setup(ok, false)]) {
    await assert.rejects(s.t.approve('a', 'n', 'r', 'h'), new RegExp(UNAVAILABLE))
    assert.equal(await s.t.available(), false)
    assert.deepEqual(s.posts, [])
  }
})

test('cancelled prompt posts no proof', async () => {
  const s = setup({ available: () => true, prompt: async () => { throw new Error('Cancelled') } })
  await assert.rejects(s.t.approve('a', 'n', 'r', 'h'), /Cancelled/)
  assert.ok(!s.posts.some((p) => p.path.endsWith('/resolve')))
})

test('reveal fetches a challenge then posts its proof', async () => {
  const s = setup(ok)
  assert.equal(await s.t.reveal('s1', 'Reveal gh'), 'v')
  assert.equal(s.posts.at(-1)!.body.nonce, 'n1')
})

test('authorize returns the nonce and proof without revealing', async () => {
  const s = setup(ok)
  const a = await s.t.authorize('s1', 'Lower gh')
  assert.equal(a.nonce, 'n1')
  assert.match(a.proof, /^[0-9a-f]{64}$/)
  assert.ok(!s.posts.some((p) => p.path.endsWith('/reveal')))
})

test('providers: mac wraps systemPreferences; fallback is a confirm dialog', async () => {
  let asked = ''
  const mac = macTouchId({ canPromptTouchID: () => false, promptTouchID: async (r) => { asked = r } })
  assert.equal(mac.available(), false)
  await macTouchId({ canPromptTouchID: () => true, promptTouchID: async (r) => { asked = r } }).prompt('why')
  assert.equal(asked, 'why')
  await assert.rejects(confirmTouchId(async () => false).prompt('x'), /Cancelled/)
  await confirmTouchId(async () => true).prompt('x')
})
