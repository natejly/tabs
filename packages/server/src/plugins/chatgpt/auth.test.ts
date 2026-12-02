import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import { test } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { redactSecrets } from '../../redact.js'
import { browser, clientFor, planModels, readFlag, signIn, signOut } from './session.js'
import { forgetPlan, planHooks } from './session.js'

const ISSUER = 'https://auth.openai.com'
const CLIENT = 'boathouse-test-client'
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'
const ACCESS = 'access-token-value-one'
const REFRESH = 'refresh-token-value-one'
const ACCESS2 = 'access-token-value-two'
const REFRESH2 = 'refresh-token-value-two'

test('sign-in is PKCE on 127.0.0.1, tokens stay encrypted, refresh fails once', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey) as JWK
  jwk.alg = 'RS256'
  jwk.kid = 'test'
  jwk.use = 'sig'
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const posts: URLSearchParams[] = []
  let auth: URL | undefined
  let refreshMode: 'ok' | 'dead' = 'ok'
  const real = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url.endsWith('/.well-known/openid-configuration')) return json({
      issuer: ISSUER, authorization_endpoint: `${ISSUER}/oauth/authorize`, token_endpoint: `${ISSUER}/oauth/token`,
      jwks_uri: `${ISSUER}/oauth/jwks`, revocation_endpoint: `${ISSUER}/oauth/revoke`,
    })
    if (url.endsWith('/oauth/jwks')) return json({ keys: [jwk] })
    if (url.endsWith('/oauth/revoke')) return new Response(null, { status: 200 })
    if (url.endsWith('/v1/models')) return json({ models: [
      { slug: 'gpt-5', display_name: 'GPT-5', visibility: 'list' },
      { slug: 'whisper-1', display_name: 'Whisper', visibility: 'list' },
      { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide' },
    ] })
    if (url.endsWith('/oauth/token')) {
      const body = new URLSearchParams(String(init?.body ?? ''))
      posts.push(body)
      assert.equal(body.get('client_secret'), null)
      assert.equal(body.has('client_secret'), false)
      if (body.get('grant_type') === 'refresh_token') {
        if (refreshMode === 'dead') return json({ error: 'invalid_grant' }, 400)
        return json({ access_token: ACCESS2, token_type: 'Bearer', expires_in: 3600, refresh_token: REFRESH2, scope: SCOPES })
      }
      const verifier = body.get('code_verifier') ?? ''
      assert.equal(createHash('sha256').update(verifier).digest('base64url'), auth?.searchParams.get('code_challenge'))
      assert.equal(body.get('grant_type'), 'authorization_code')
      const idToken = await new SignJWT({ nonce: auth?.searchParams.get('nonce'), email: 'owner@example.com', name: 'Owner' })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' }).setIssuer(ISSUER).setAudience(CLIENT).setSubject('user-1').setIssuedAt().setExpirationTime('10m').sign(privateKey)
      return json({ access_token: ACCESS, token_type: 'Bearer', expires_in: 3600, refresh_token: REFRESH, id_token: idToken, scope: SCOPES })
    }
    return real(input, init)
  }) as typeof fetch
  browser.open = async (url) => {
    auth = new URL(url)
    assert.equal(auth.origin, ISSUER)
    assert.equal(auth.searchParams.get('response_type'), 'code')
    assert.equal(auth.searchParams.get('code_challenge_method'), 'S256')
    assert.match(auth.searchParams.get('redirect_uri') ?? '', /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/)
    assert.equal(auth.searchParams.get('client_secret'), null)
    const redirect = new URL(auth.searchParams.get('redirect_uri')!)
    const state = auth.searchParams.get('state')!
    await new Promise<void>((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${redirect.port}/auth/callback?code=one-time-code&state=${encodeURIComponent(state)}&client_id=${CLIENT}`, (res) => {
        res.resume()
        res.on('end', () => resolve())
      })
      req.on('error', reject)
    })
  }
  try {
    const session = await signIn(ctx)
    assert.equal(session.status, 'connected')
    assert.equal(session.identity?.email, 'owner@example.com')
    assert.equal(posts.length, 1)
    const stored = fs.readFileSync(`${root}/chatgpt/chatgpt-auth.json`, 'utf8')
    assert.equal(stored.includes(ACCESS), false)
    assert.equal(stored.includes(REFRESH), false)
    assert.match(stored, /"ciphertext":/)
    const flag = fs.readFileSync(`${root}/chatgpt/status.json`, 'utf8')
    assert.equal(flag.includes(ACCESS), false)
    const got = await planHooks(ctx).token(false)
    assert.equal(got.token, ACCESS)
    assert.equal(posts.length, 1)
    assert.equal(redactSecrets(`bearer ${got.token}`).includes(ACCESS), false)
    ctx.audit.log('probe', undefined, { accessToken: got.token, note: `saw ${got.token}` })
    const ev = ctx.audit.list({ limit: 1 })[0]!
    assert.equal(JSON.stringify(ev).includes(ACCESS), false)
    const models = await planModels(ctx)
    assert.deepEqual(models.map((m) => m.id), ['openai:gpt-5'])
    assert.equal(models[0]?.pays, 'plan')
    assert.equal(await planHooks(ctx).serves('whisper-1'), false)
    const refreshed = await clientFor(ctx).accessToken({ force: true })
    assert.equal(refreshed, ACCESS2)
    assert.equal(posts.filter((p) => p.get('grant_type') === 'refresh_token').length, 1)
    assert.equal(posts.at(-1)?.get('client_secret'), null)
    await signOut(ctx)
    assert.equal(readFlag(ctx).status, 'disconnected')
    assert.equal(fs.readFileSync(`${root}/chatgpt/chatgpt-auth.json`, 'utf8').includes(ACCESS2), false)
    await signIn(ctx)
    refreshMode = 'dead'
    const before = posts.filter((p) => p.get('grant_type') === 'refresh_token').length
    await assert.rejects(clientFor(ctx).accessToken({ force: true }))
    assert.equal(readFlag(ctx).status === 'reauth_required' || (await clientFor(ctx).getSession()).status === 'reauth_required', true)
    await assert.rejects(clientFor(ctx).accessToken({ force: true }))
    assert.equal(posts.filter((p) => p.get('grant_type') === 'refresh_token').length, before + 1)
    const again = await planHooks(ctx).token(false)
    assert.equal(again.failed, true)
    assert.equal(again.token, undefined)
  } finally {
    browser.open = undefined
    globalThis.fetch = real
    cleanup()
  }
})

test('a failed model-list check is unknown, not "not on the plan"; a good list that omits the model still is', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const c = clientFor(ctx) as unknown as { getSession: () => Promise<unknown>; listModels: () => Promise<unknown> }
  const real = { getSession: c.getSession, listModels: c.listModels }
  try {
    c.getSession = async () => ({ status: 'connected', sharing: true })
    c.listModels = async () => { throw new Error('network down') }
    assert.equal(await planHooks(ctx).serves('gpt-5'), true)
    forgetPlan(ctx)
    c.listModels = async () => [{ slug: 'gpt-5', displayName: 'GPT-5' }]
    assert.equal(await planHooks(ctx).serves('gpt-5'), true)
    assert.equal(await planHooks(ctx).serves('gpt-other'), false)
    // later failure keeps the last good list (stale-if-error), and still says no to an unlisted model
    forgetPlan(ctx)
    await planModels(ctx)
    c.listModels = async () => { throw new Error('network down') }
    const realNow = Date.now
    Date.now = () => realNow() + 700_000
    try {
      assert.deepEqual((await planModels(ctx)).map((m) => m.id), ['openai:gpt-5'])
      assert.equal(await planHooks(ctx).serves('gpt-other'), false)
    } finally { Date.now = realNow }
  } finally {
    Object.assign(c, real)
    cleanup()
  }
})
