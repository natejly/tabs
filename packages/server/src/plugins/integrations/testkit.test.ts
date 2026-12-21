import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { afterEach, test } from 'node:test'
import { connectClient, endClient, listTools } from '../mcp/servers.js'
import { fakeMcpServer, fakeOAuthServer } from './testkit.js'

const closers: (() => unknown)[] = []
afterEach(async () => { for (const c of closers.splice(0)) await c() })

test('fakeMcpServer lists annotations, follows a mutable tool list and logs hits', async () => {
  const f = await fakeMcpServer({ tools: [{ name: 'a', description: 'A', annotations: { readOnlyHint: true, title: 'x' } }, { name: 'b', description: 'B' }] })
  closers.push(f.close)
  const c = await connectClient(f.url)
  const tools = await listTools(c)
  assert.deepEqual(tools.find((t) => t.name === 'a')?.annotations, { readOnlyHint: true }) // only the four booleans survive
  assert.equal(tools.find((t) => t.name === 'b')?.annotations, undefined)
  f.state.tools = [{ name: 'c', description: 'C' }]
  assert.deepEqual((await listTools(c)).map((t) => t.name), ['c'])
  assert.ok(f.state.hits.some((h) => h.method === 'tools/list'))
  await endClient(c)
})

test('fakeMcpServer answers 401 with a WWW-Authenticate header naming the resource metadata URL', async () => {
  const f = await fakeMcpServer({ tools: [], auth: 'good', resourceMetadata: 'http://127.0.0.1:1/.well-known/oauth-protected-resource/mcp' })
  closers.push(f.close)
  const r = await fetch(f.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal(r.status, 401)
  assert.match(r.headers.get('www-authenticate') ?? '', /resource_metadata="http:\/\/127\.0\.0\.1:1\/\.well-known\/oauth-protected-resource\/mcp"/)
})

async function authorize(o: Awaited<ReturnType<typeof fakeOAuthServer>>) {
  const verifier = 'v'.repeat(50)
  const redirect = 'http://127.0.0.1:5555/cb'
  const u = new URL(`${o.issuer}/authorize`)
  u.searchParams.set('client_id', 'c'); u.searchParams.set('redirect_uri', redirect); u.searchParams.set('state', 's'); u.searchParams.set('scope', 'mcp:tools')
  u.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'))
  const r = await fetch(u, { redirect: 'manual' })
  const back = new URL(r.headers.get('location')!)
  const tok = (p: Record<string, string>) => fetch(`${o.issuer}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(p) })
  return { back, redirect, verifier, tok }
}

test('fakeOAuthServer: the refresh token rotates once, and revoke is recorded', async () => {
  const o = await fakeOAuthServer()
  closers.push(o.close)
  const { back, redirect, verifier, tok } = await authorize(o)
  const first = (await (await tok({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: redirect, code_verifier: verifier })).json()) as { refresh_token: string; access_token: string }
  assert.ok(o.access.has(first.access_token))
  const second = await tok({ grant_type: 'refresh_token', refresh_token: first.refresh_token })
  assert.equal(second.status, 200)
  assert.equal((await tok({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).status, 400) // already used
  const rt = ((await second.json()) as { refresh_token: string }).refresh_token
  await fetch(`${o.issuer}/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: rt }) })
  assert.deepEqual(o.st.revoked, [rt])
})

test('fakeOAuthServer: iss appears only when asked', async () => {
  const plain = await fakeOAuthServer()
  const withIss = await fakeOAuthServer({ iss: true })
  closers.push(plain.close, withIss.close)
  assert.equal((await authorize(plain)).back.searchParams.has('iss'), false)
  assert.equal((await authorize(withIss)).back.searchParams.get('iss'), withIss.issuer)
  const meta = (await (await fetch(`${plain.issuer}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>
  assert.ok(!('authorization_response_iss_parameter_supported' in meta))
})
