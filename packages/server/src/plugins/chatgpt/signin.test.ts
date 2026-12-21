import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose'
import { FakeClaude, makeCtx } from '../../testutil.js'
import chatgpt from './index.js'
import { beginSignIn, browser, cancelSignIn, finishSignIn, hasDisplay, signIn } from './session.js'

const ISSUER = 'https://auth.openai.com'
const CLIENT = 'headless-test-client'
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'

/** Fake OpenAI: discovery, keys and a token endpoint that records what the sign-in sent. */
async function fakeOpenAI() {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey) as JWK
  Object.assign(jwk, { alg: 'RS256', kid: 'test', use: 'sig' })
  const tokens: URLSearchParams[] = []
  let nonce = ''
  const real = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
    if (url.endsWith('/.well-known/openid-configuration')) return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/oauth/authorize`, token_endpoint: `${ISSUER}/oauth/token`, jwks_uri: `${ISSUER}/oauth/jwks`, revocation_endpoint: `${ISSUER}/oauth/revoke` })
    if (url.endsWith('/oauth/jwks')) return json({ keys: [jwk] })
    if (url.endsWith('/oauth/token')) {
      tokens.push(new URLSearchParams(String(init?.body ?? '')))
      const idToken = await new SignJWT({ nonce, email: 'owner@example.com' }).setProtectedHeader({ alg: 'RS256', kid: 'test' }).setIssuer(ISSUER).setAudience(CLIENT).setSubject('user-1').setIssuedAt().setExpirationTime('10m').sign(privateKey)
      return json({ access_token: 'a-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'r-token', id_token: idToken, scope: SCOPES })
    }
    return real(input, init)
  }) as typeof fetch
  return { tokens, setNonce: (n: string) => { nonce = n }, restore: () => { globalThis.fetch = real } }
}

test('headless: the URL is handed back, a wrong or junk paste is refused, and the pasted address finishes the sign-in on this server\'s own listener', async () => {
  const fake = await fakeOpenAI()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.isOff = (id) => id === 'codex-cli' // Exercise browser fallback even on a signed-in development machine.
  browser.open = async () => { throw new Error('no browser here') }
  try {
    const start = await chatgpt.connect!(ctx, { step: 'start' })
    assert.equal(start.step, 'open_url')
    const url = new URL(start.url as string)
    assert.equal(url.origin, ISSUER)
    const redirect = url.searchParams.get('redirect_uri')!
    assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/)
    fake.setNonce(url.searchParams.get('nonce')!)
    const state = url.searchParams.get('state')!
    assert.deepEqual(await chatgpt.connect!(ctx, { step: 'start' }), { step: 'open_url', url: start.url }) // asking again shows the same link, no second sign-in

    await assert.rejects(finishSignIn(ctx, 'not a url'), /whole address/)
    await assert.rejects(finishSignIn(ctx, 'http://127.0.0.1:5/other?code=x'), /not the address/)
    await assert.rejects(finishSignIn(ctx, `http://127.0.0.1:5/auth/callback?code=c&state=wrong&client_id=${CLIENT}`), /different sign-in attempt/)
    assert.equal(fake.tokens.length, 0) // a refused paste exchanged nothing and the sign-in is still waiting

    // The owner's other computer shows a dead page at its own localhost; only the query matters, the pasted port is never contacted.
    const out = await chatgpt.connect!(ctx, { step: 'paste', url: `http://localhost:55555/auth/callback?code=one-time&state=${encodeURIComponent(state)}&client_id=${CLIENT}` })
    assert.deepEqual(out, { step: 'done', email: 'owner@example.com' })
    assert.equal(fake.tokens.length, 1)
    assert.equal(fake.tokens[0]!.get('redirect_uri'), redirect)
    assert.equal(fake.tokens[0]!.get('code'), 'one-time')
    await assert.rejects(finishSignIn(ctx, `http://127.0.0.1:5/auth/callback?code=c&state=${state}`), /No sign-in is waiting/)
  } finally { browser.open = undefined; fake.restore(); cleanup() }
})

test('headless: cancel ends the waiting sign-in; a plain signIn with no browser still rejects as before', async () => {
  const fake = await fakeOpenAI()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.isOff = (id) => id === 'codex-cli' // Exercise browser fallback even on a signed-in development machine.
  browser.open = async () => { throw new Error('The browser could not be opened.') }
  try {
    await assert.rejects(signIn(ctx)) // the library words this one generically; what matters is that it fails
    const start = await beginSignIn(ctx)
    assert.ok('url' in start)
    cancelSignIn(ctx)
    await new Promise((r) => setTimeout(r, 20))
    // Under load the flight may not be cleared yet (listener already closed): both messages mean "cancelled, nothing to finish".
    await assert.rejects(finishSignIn(ctx, `http://127.0.0.1:5/auth/callback?code=c&state=s`), /No sign-in is waiting|no longer waiting/)
  } finally { browser.open = undefined; fake.restore(); cleanup() }
})

test('hasDisplay: a Linux box with no display never tries xdg-open', () => {
  assert.equal(hasDisplay('linux', {}), false)
  assert.equal(hasDisplay('linux', { DISPLAY: ':0' }), true)
  assert.equal(hasDisplay('linux', { WAYLAND_DISPLAY: 'wayland-0' }), true)
  assert.equal(hasDisplay('darwin', {}), true)
})
