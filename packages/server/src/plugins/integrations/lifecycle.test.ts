import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { AppRow, IntegrationsResponse } from '@boathouse/protocol'
import { Hono } from 'hono'
import { createApp } from '../../http.js'
import { log } from '../../log.js'
import { open } from '../../secrets.js'
import { HttpError } from '../../util.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { bearer, revokeAll, refreshDue } from '../mcp/oauth.js'
import { closeSession, netGuard, reachClass, servers, session } from '../mcp/servers.js'
import { net as pushNet, resetPushLimits, saveConfig } from '../notify/push.js'
import integrations, { disconnectIntegration, entries, integrationAccount, items, keepAlive, keepAliveRun, migrateWith, renderManifest } from './index.js'
import { loadCatalog, type Entry } from './schema.js'
import { fakeMcpServer, fakeOAuthServer, kitConnect, type FakeOAuthOpts, type KitTool } from './testkit.js'

const cleanups: (() => unknown)[] = []
const realFetch = pushNet.fetch
afterEach(async () => { netGuard.publicOnly = true; keepAlive.jitterMs = 2000; pushNet.fetch = realFetch; resetPushLimits(); for (const c of cleanups.splice(0)) await c() })

const H = { authorization: 'Bearer tok' }
const REDIRECT = 'http://127.0.0.1:48990/callback'
const entry = (id: string, url: string, extra: Partial<Entry> = {}): Entry => ({
  id, name: `Kit ${id}`, description: 'A kit service', category: 'dev', icon: 'plug', homepage: 'https://example.com', status: 'unverified',
  server: { url }, auth: { kind: 'oauth', client: 'dcr', scopes: ['a', 'b'] }, tools: { trustReadOnlyHints: false }, ...extra,
}) as Entry
const SEARCH: KitTool = { name: 'search', description: 'find things', annotations: { readOnlyHint: true } }

function mk() {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  const post = (p: string, body?: unknown) => app.request(p, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const rows = async () => (await (await app.request('/api/apps', { headers: H })).json()) as AppRow[]
  const row = async (id: string) => (await rows()).find((r) => r.id === id)!
  // The integrations routes alone, with a chosen principal (owner or a paired device).
  const who = new Hono()
  who.use('*', async (c, next) => { c.set('principal' as never, (c.req.header('x-who') === 'device' ? { kind: 'device', deviceId: 'phone' } : { kind: 'owner' }) as never); await next() })
  who.onError((e, c) => (e instanceof HttpError ? c.json({ error: e.message }, e.status as 400) : c.text('error', 500)))
  integrations.routes!(who, m.ctx)
  const as = (w: 'owner' | 'device', path: string, method = 'POST', body?: unknown) => who.request(path, { method, headers: { 'x-who': w, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { ...m, app, main, post, rows, row, as }
}
type S = ReturnType<typeof mk>

/** A signed-in world: fake authorization server, an OAuth-protected fake MCP server and one catalog entry, connected through the routes. */
async function world(o: { as?: FakeOAuthOpts; entry?: Partial<Entry>; tools?: KitTool[]; connect?: boolean; extra?: Record<string, unknown> } = {}) {
  netGuard.publicOnly = false
  const as = await fakeOAuthServer(o.as)
  cleanups.push(as.close)
  const mcp = await fakeMcpServer({ tools: o.tools ?? [SEARCH], oauth: { issuer: as.issuer, access: as.access } })
  cleanups.push(mcp.close)
  const s = mk()
  const e = entry('kit1', mcp.url, o.entry)
  migrateWith(s.ctx, [e])
  const first = o.connect === false ? undefined : await kitConnect(s.post, 'mcp:kit1', o.extra)
  if (first) assert.equal(first.status, 200, JSON.stringify(first.body))
  const rec = () => servers(s.ctx).get('kit1')!
  const sealed = () => JSON.parse(open(s.ctx.cfg.dataRoot, rec().oauth!.sealed)) as { client: Record<string, unknown>; tokens?: { access: string; refresh?: string } }
  return { s, as, mcp, e, first, rec, sealed }
}
const waitFor = async (f: () => unknown, ms = 3000): Promise<void> => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)) } }

// ---- 1. client strategies ----
test('dcr: registers once with the redirect URI and asks for the entry scopes', async () => {
  const w = await world()
  assert.equal(w.as.st.registered.length, 1)
  assert.deepEqual(w.as.st.registered[0]!.redirect_uris, [REDIRECT])
  assert.equal(w.as.st.authorizes[0]!.searchParams.get('scope'), 'a b') // the entry's scopes, not the server's scopes_supported
  assert.equal(w.rec().oauth!.scope, 'a b')
})

test('public: the entry client id is sent, nothing is registered, no secret is stored', async () => {
  const w = await world({ entry: { auth: { kind: 'oauth', client: { public: 'tabs-public-id' } } as never } })
  assert.equal(w.as.st.registered.length, 0)
  assert.equal(w.as.st.clientIds[0], 'tabs-public-id')
  assert.equal('client_secret' in w.sealed().client, false)
})

test('cimd: the owner setting is the client id when the server advertises it; else DCR', async () => {
  const URL_ = 'https://tabs.example/client.json'
  const set = (s: S) => s.ctx.settings.put({ plugins: { mcp: { clientMetadataUrl: URL_ } } } as never, 'owner')
  const ent = { auth: { kind: 'oauth', client: 'cimd' } as never }
  // supported and set
  netGuard.publicOnly = false
  const as = await fakeOAuthServer({ cimd: true }); cleanups.push(as.close)
  const mcp = await fakeMcpServer({ tools: [SEARCH], oauth: { issuer: as.issuer, access: as.access } }); cleanups.push(mcp.close)
  const s = mk(); set(s); migrateWith(s.ctx, [entry('kit1', mcp.url, ent)])
  assert.equal((await kitConnect(s.post, 'mcp:kit1')).status, 200)
  assert.equal(as.st.clientIds[0], URL_)
  assert.equal(as.st.registered.length, 0)
  // not advertised: falls back to DCR
  const a = await world({ entry: ent, connect: false }); a.s.ctx.settings.put({ plugins: { mcp: { clientMetadataUrl: URL_ } } } as never, 'owner')
  assert.equal((await kitConnect(a.s.post, 'mcp:kit1')).status, 200)
  assert.equal(a.as.st.registered.length, 1)
  // advertised but the setting is empty: DCR
  const b = await world({ as: { cimd: true }, entry: ent })
  assert.equal(b.as.st.registered.length, 1)
})

test('byo: without a client id nothing is sent; with one the typed id is used and the secret is sealed', async () => {
  const w = await world({ entry: { auth: { kind: 'oauth', client: 'byo' } as never }, connect: false })
  const hits = w.mcp.state.hits.length
  const no = await kitConnect(w.s.post, 'mcp:kit1')
  assert.equal(no.status, 400)
  assert.match(String(no.body.text), /needs_client/)
  assert.equal(w.mcp.state.hits.length, hits) // no request went out
  assert.equal(w.as.st.authorizes.length + w.as.st.registered.length, 0)
  assert.equal((await kitConnect(w.s.post, 'mcp:kit1', { clientId: 'typed-id' })).status, 400) // a secret is needed too
  const ok = await kitConnect(w.s.post, 'mcp:kit1', { clientId: 'typed-id', clientSecret: 'typed-secret-ZQ' })
  assert.equal(ok.status, 200)
  assert.equal(w.as.st.clientIds[0], 'typed-id')
  assert.equal(w.as.st.registered.length, 0)
  assert.equal(JSON.stringify(w.rec()).includes('typed-secret-ZQ'), false) // the record holds no plaintext
  assert.equal(w.sealed().client.client_secret, 'typed-secret-ZQ') // only the sealed blob opens to it
  assert.equal(ok.start?.ports, undefined)
})

test('a non-byo entry ignores the client id and secret in the request', async () => {
  const w = await world({ extra: { clientId: 'evil-id', clientSecret: 'evil-secret' } })
  assert.equal(w.as.st.registered.length, 1)
  assert.notEqual(w.as.st.clientIds[0], 'evil-id')
  assert.equal(JSON.stringify(w.sealed()).includes('evil-secret'), false)
})

test('a catalog entry with a public client and a secret-looking id is dropped by the credential scan', () => {
  const bad = { id: 'x1', name: 'X', description: 'd', category: 'dev', icon: 'plug', homepage: 'https://example.com', status: 'unverified', server: { url: 'https://mcp.example.com/mcp' }, auth: { kind: 'oauth', client: { public: 'sk-live-AbCdEf1234567890' } } }
  const r = loadCatalog([bad])
  assert.equal(r.entries.length, 0)
  assert.match(r.dropped[0]!.reason, /credential/)
})

// ---- 2. scopes and step-up ----
test('step-up asks for the union, is capped at 3, and the granted scope is shown', async () => {
  const w = await world()
  assert.deepEqual(items(w.s.ctx, true, [w.e]).find((i) => i.id === 'kit1')!.grantedScopes, ['a', 'b'])
  await closeSession(w.s.ctx, 'kit1')
  w.mcp.state.forbid = 'c'
  await assert.rejects(session(w.s.ctx, 'kit1'))
  assert.equal(w.rec().oauth!.needs, 'scope')
  assert.equal(w.rec().oauth!.want, 'a b c')
  w.mcp.state.forbid = undefined
  const start = await w.s.post('/api/apps/mcp:kit1/connect', { step: 'start', redirectUri: REDIRECT })
  assert.equal(start.status, 200)
  assert.equal(new URL(((await start.json()) as { url: string }).url).searchParams.get('scope'), 'a b c') // the page the browser opens asks for the union
  const cur = w.rec()
  servers(w.s.ctx).put({ ...cur, oauth: { ...cur.oauth!, needs: 'scope', stepUps: 3 } })
  assert.notEqual((await w.s.post('/api/apps/mcp:kit1/connect', { step: 'start', redirectUri: REDIRECT })).status, 200) // the fourth is refused
})

// ---- 3. rotating refresh under concurrency ----
test('two simultaneous forced refreshes make one token request and store the rotated pair', async () => {
  const w = await world()
  const grants = () => w.as.st.tokens.filter((p) => p.get('grant_type') === 'refresh_token').length
  const [a, b] = await Promise.all([bearer(w.s.ctx, 'kit1', true), bearer(w.s.ctx, 'kit1', true)])
  assert.equal(a, b)
  assert.equal(grants(), 1)
  assert.equal(w.sealed().tokens!.access, a)
  assert.equal(await bearer(w.s.ctx, 'kit1', true) !== a, true) // the stored refresh token is the rotated one: a second refresh works
})

// ---- 4. lapse notice ----
test('a refused refresh lapses once: one notice, one push; a repeat adds none; signing in clears it', async () => {
  const w = await world()
  const pushes: string[] = []
  saveConfig(w.s.ctx, { topic: 'testtopic123', server: 'http://localhost:9' })
  pushNet.fetch = async (u) => { pushes.push(String(u)); return new Response('ok') }
  w.as.st.refreshFail = 400
  await assert.rejects(bearer(w.s.ctx, 'kit1', true))
  assert.equal(w.rec().oauth!.needs, 'signin')
  const n = w.s.ctx.inbox.get('integration-lapse:kit1')!
  assert.match(n.title, /Kit kit1 needs you to sign in again/)
  await waitFor(() => pushes.length === 1)
  await assert.rejects(bearer(w.s.ctx, 'kit1', true)) // already lapsed: refused early, nothing published
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(pushes.length, 1)
  assert.equal(w.s.ctx.inbox.list().filter((i) => i.id === 'integration-lapse:kit1').length, 1)
  // sign in again
  w.as.st.refreshFail = undefined
  const start = (await (await w.s.post('/api/apps/mcp:kit1/connect', { step: 'start', redirectUri: REDIRECT })).json()) as { url: string }
  const back = new URL((await fetch(start.url, { redirect: 'manual' })).headers.get('location')!)
  assert.equal((await w.s.post('/api/apps/mcp:kit1/connect', { step: 'finish', code: back.searchParams.get('code'), state: back.searchParams.get('state') })).status, 200)
  assert.equal(w.rec().oauth!.needs, undefined)
  assert.equal(w.s.ctx.inbox.get('integration-lapse:kit1'), undefined)
})

test('a 503 from the token endpoint or an unreachable one marks nothing and notifies nothing', async () => {
  const w = await world()
  const pushes: string[] = []
  saveConfig(w.s.ctx, { topic: 'testtopic123', server: 'http://localhost:9' })
  pushNet.fetch = async (u) => { pushes.push(String(u)); return new Response('ok') }
  w.as.st.refreshFail = 503
  await assert.rejects(bearer(w.s.ctx, 'kit1', true))
  assert.equal(w.rec().oauth!.needs, undefined)
  w.as.st.refreshFail = undefined
  await w.as.close()
  await assert.rejects(bearer(w.s.ctx, 'kit1', true))
  assert.equal(w.rec().oauth!.needs, undefined)
  assert.equal(w.s.ctx.inbox.get('integration-lapse:kit1'), undefined)
  assert.equal(pushes.length, 0)
})

// ---- 5. keep-alive ----
test('keep-alive refreshes an aged idle token without calling a tool; a fresh one, an off one and an abort are left alone', async () => {
  keepAlive.jitterMs = 0
  const w = await world()
  const refreshes = () => w.as.st.tokens.filter((p) => p.get('grant_type') === 'refresh_token').length
  const age = () => { const c = w.rec(); servers(w.s.ctx).put({ ...c, oauth: { ...c.oauth!, signedInAt: Date.now() - 7_200_000, refreshedAt: undefined } }) }
  const callsBefore = w.mcp.state.calls
  assert.equal(integrations.jobs![0]!.id, 'integration-keepalive')
  assert.equal(integrations.jobs![0]!.every, 24 * 3_600_000)
  assert.equal(refreshDue(w.s.ctx, w.rec()), false) // fresh
  await keepAliveRun(w.s.ctx, new AbortController().signal)
  assert.equal(refreshes(), 0)
  age()
  const off = new AbortController(); off.abort()
  await keepAliveRun(w.s.ctx, off.signal)
  assert.equal(refreshes(), 0) // aborted
  w.s.ctx.settings.put({ disabledPlugins: ['mcp:kit1'] } as never, 'owner')
  await keepAliveRun(w.s.ctx, new AbortController().signal)
  assert.equal(refreshes(), 0) // turned off
  w.s.ctx.settings.put({ disabledPlugins: [] } as never, 'owner')
  await keepAliveRun(w.s.ctx, new AbortController().signal)
  assert.equal(refreshes(), 1)
  assert.ok(w.rec().oauth!.refreshedAt)
  await keepAliveRun(w.s.ctx, new AbortController().signal)
  assert.equal(refreshes(), 1) // now fresh
  assert.equal(w.mcp.state.calls, callsBefore) // never a tool call
})

// ---- 6. revoke result ----
test('revoke: 200 revoked (both tokens), 500 refused, no endpoint, unreachable; none throws and no token is in the result', async () => {
  const run = async (as: FakeOAuthOpts, close = false) => {
    const w = await world({ as })
    const tokens = [w.sealed().tokens!.access, w.sealed().tokens!.refresh!]
    if (close) await w.as.close()
    const r = await revokeAll(w.s.ctx, w.rec())
    for (const t of tokens) assert.equal(JSON.stringify(r).includes(t), false)
    return { r, w }
  }
  const ok = await run({})
  assert.deepEqual(ok.r, { revoked: true })
  assert.equal(ok.w.as.st.revoked.length, 2)
  assert.deepEqual((await run({ revoke: 500 })).r, { revoked: false, why: 'refused' })
  assert.deepEqual((await run({ revoke: 'none' })).r, { revoked: false, why: 'no-endpoint' })
  assert.deepEqual((await run({}, true)).r, { revoked: false, why: 'unreachable' })
})

// ---- 7. disconnect ----
test('disconnect: revoked, record and sealed blob gone, card back, Bot toggle kept, Allow dropped; reconnect restores the toggle', async () => {
  const w = await world()
  const ctx = w.s.ctx
  ctx.agents.update(w.s.main.id, { plugins: [...(w.s.main.plugins ?? []), 'mcp:kit1'] })
  ctx.settings.put({ toolPolicy: { mcp_kit1_search: 'allow' } } as never, 'owner')
  assert.equal((await w.s.as('device', '/api/integrations/kit1/disconnect', 'POST', { confirm: true })).status, 403)
  assert.equal((await w.s.as('owner', '/api/integrations/kit1/disconnect', 'POST', {})).status, 400) // no confirm
  assert.ok(servers(ctx).get('kit1'))
  const sealedBlob = w.rec().oauth!.sealed
  const res = await w.s.as('owner', '/api/integrations/kit1/disconnect', 'POST', { confirm: true })
  assert.equal(res.status, 200)
  const body = (await res.json()) as { ok: boolean; revoked: boolean; wording: string }
  assert.deepEqual({ ok: body.ok, revoked: body.revoked, wording: body.wording }, { ok: true, revoked: true, wording: 'revoked' })
  assert.ok(w.as.st.revoked.length >= 1)
  assert.equal(servers(ctx).get('kit1'), undefined)
  assert.equal(JSON.stringify(servers(ctx).list()).includes(sealedBlob), false)
  const card = ctx.plugins.get('mcp:kit1')!
  assert.equal(card.integration, 'kit1')
  assert.equal(ctx.plugins.status(card).state, 'needs_connection')
  assert.ok(ctx.agents.get(w.s.main.id)!.plugins!.includes('mcp:kit1')) // the toggle stays
  assert.equal(ctx.settings.get().toolPolicy.mcp_kit1_search, undefined) // the Allow does not come back
  const audit = ctx.audit.list({ limit: 100, kinds: ['integration_disconnected'] })
  assert.equal(audit.length, 1)
  assert.equal(JSON.stringify(audit[0]).includes('at-'), false)
  assert.equal((audit[0]!.data as { revoked: boolean }).revoked, true)
  assert.equal((await kitConnect(w.s.post, 'mcp:kit1')).status, 200)
  assert.ok(ctx.agents.get(w.s.main.id)!.plugins!.includes('mcp:kit1')) // reconnect: the toggle is still there
})

test('disconnect says "removed" when the vendor refused the revoke; a generic server is 404', async () => {
  const w = await world({ as: { revoke: 500 } })
  const body = (await (await w.s.as('owner', '/api/integrations/kit1/disconnect', 'POST', { confirm: true })).json()) as { revoked: boolean; why: string; wording: string }
  assert.deepEqual({ revoked: body.revoked, why: body.why, wording: body.wording }, { revoked: false, why: 'refused', wording: 'removed' })
  servers(w.s.ctx).put({ id: 'plain', name: 'Plain', url: 'http://127.0.0.1:1/x', hash: 'h', tools: [] } as never)
  assert.equal((await w.s.as('owner', '/api/integrations/plain/disconnect', 'POST', { confirm: true })).status, 404)
  await assert.rejects(disconnectIntegration(w.s.ctx, 'plain'))
})

test('the generic Remove still takes the Bot toggle away (forget default is unchanged)', async () => {
  const w = await world()
  w.s.ctx.agents.update(w.s.main.id, { plugins: [...(w.s.main.plugins ?? []), 'mcp:kit1'] })
  const { forget } = await import('../mcp/servers.js')
  await forget(w.s.ctx, 'kit1')
  assert.equal(w.s.ctx.agents.get(w.s.main.id)!.plugins!.includes('mcp:kit1'), false)
})

// ---- 8. account label ----
const jwt = (claims: Record<string, unknown>) => `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`
const label = (w: Awaited<ReturnType<typeof world>>) => w.rec().oauth!.account?.label

test('account label: team, then id_token name or email; precedence holds', async () => {
  assert.equal(label(await world({ as: { tokenExtra: { team: { name: 'Acme Inc' } } } })), 'Acme Inc')
  assert.equal(label(await world({ as: { tokenExtra: { id_token: jwt({ name: 'Pat Doe', email: 'pat@example.com' }) } } })), 'Pat Doe')
  assert.equal(label(await world({ as: { tokenExtra: { id_token: jwt({ email: 'pat@example.com' }) } } })), 'pat@example.com')
  assert.equal(label(await world({ as: { tokenExtra: { team: { name: 'Acme' }, id_token: jwt({ name: 'Pat' }) } } })), 'Acme')
  const w = await world({ as: { tokenExtra: { team: { name: 'Acme' } } } })
  assert.equal((await w.s.row('mcp:kit1')).account?.label, 'Acme')
})

test('account label: a re-sign-in whose token response has no label does not keep the old account name', async () => {
  const w = await world({ as: { tokenExtra: { team: { name: 'Alpha' } } } })
  assert.equal(label(w), 'Alpha')
  w.as.st.refreshFail = 400
  await assert.rejects(bearer(w.s.ctx, 'kit1', true))
  w.as.st.refreshFail = undefined
  w.as.st.extra = undefined
  const start = (await (await w.s.post('/api/apps/mcp:kit1/connect', { step: 'start', redirectUri: REDIRECT })).json()) as { url: string }
  const back = new URL((await fetch(start.url, { redirect: 'manual' })).headers.get('location')!)
  assert.equal((await w.s.post('/api/apps/mcp:kit1/connect', { step: 'finish', code: back.searchParams.get('code'), state: back.searchParams.get('state') })).status, 200)
  assert.notEqual(label(w), 'Alpha')
  assert.match((await w.s.row('mcp:kit1')).account!.label, /^Connected \d{4}-\d\d-\d\d$/)
})

test('disconnect retracts the sign-in-again notice', async () => {
  const w = await world()
  w.as.st.refreshFail = 400
  await assert.rejects(bearer(w.s.ctx, 'kit1', true))
  assert.ok(w.s.ctx.inbox.get('integration-lapse:kit1'))
  assert.equal((await w.s.as('owner', '/api/integrations/kit1/disconnect', 'POST', { confirm: true })).status, 200)
  assert.equal(w.s.ctx.inbox.get('integration-lapse:kit1'), undefined)
})

test('account label: control and bidi characters are removed and the label is capped at 80', async () => {
  const w = await world({ as: { tokenExtra: { workspace_name: `Evil‮co\u0000de ${'x'.repeat(200)}` } } })
  const l = label(w)!
  assert.equal(l.length <= 80, true)
  assert.doesNotMatch(l, /[‮\u0000]/)
  assert.match(l, /^Evil/)
})

test('account label: with neither, the account tool is read once with fixed input, audited without the text, and never reaches the Bot', async () => {
  const w = await world({ entry: { tools: { reads: ['whoami'], trustReadOnlyHints: false }, account: { tool: 'whoami' } }, tools: [SEARCH, { name: 'whoami', description: 'who', annotations: { readOnlyHint: true }, run: () => `Sam‮ Q <b>Public</b> ${'y'.repeat(200)}` }] })
  await waitFor(() => label(w))
  const l = label(w)!
  assert.equal(l.length <= 80, true)
  assert.doesNotMatch(l, /‮/)
  assert.equal(w.mcp.state.calls, 1)
  await integrationAccount(w.s.ctx, 'kit1') // already has a label: no second call
  assert.equal(w.mcp.state.calls, 1)
  const audit = w.s.ctx.audit.list({ limit: 100, kinds: ['integration_account_read'] })
  assert.equal(audit.length, 1)
  assert.deepEqual(audit[0]!.data, { id: 'kit1', tool: 'whoami', ok: true })
  assert.equal(w.s.ctx.inbox.list().length, 0) // no card
  const m = w.s.ctx.plugins.get('mcp:kit1')!
  assert.equal(m.guide?.includes('Sam'), false)
  assert.equal(JSON.stringify(m.tools.map((t) => t.description)).includes('Sam'), false)
})

test('account label: nothing to read gives "Connected <date>"; an account tool outside tools.reads drops the entry', async () => {
  const w = await world()
  assert.match((await w.s.row('mcp:kit1')).account!.label, /^Connected \d{4}-\d\d-\d\d$/)
  const e = { id: 'k2', name: 'K', description: 'd', category: 'dev', icon: 'plug', homepage: 'https://example.com', status: 'unverified', server: { url: 'https://mcp.example.com/mcp' }, auth: { kind: 'none' }, tools: { reads: ['a'] }, account: { tool: 'b' } }
  const r = loadCatalog([e, { ...e, id: 'k3', account: { tool: 'a' } }])
  assert.deepEqual(r.entries.map((x) => x.id), ['k3'])
  assert.match(r.dropped[0]!.reason, /account\.tool/)
})

// ---- 9. reachable ----
test('unreachable: a dropped connection and a 503 say "Cannot reach", touch no token, and keep reachable true for a sign-in problem; retry clears it', async () => {
  const w = await world()
  const before = JSON.stringify(w.rec())
  await closeSession(w.s.ctx, 'kit1')
  w.mcp.state.reachFail = 'drop'
  await session(w.s.ctx, 'kit1').catch(() => {})
  await waitFor(async () => (await w.s.row('mcp:kit1')).reachable === false)
  let row = await w.s.row('mcp:kit1')
  assert.equal(row.state, 'error')
  assert.match(row.error!, /^Cannot reach Kit kit1 \(network\)/)
  assert.equal(row.reachClass, 'network')
  assert.equal(JSON.stringify(w.rec()), before) // the record is byte-equal: no token changed
  w.mcp.state.reachFail = 503
  await closeSession(w.s.ctx, 'kit1')
  await session(w.s.ctx, 'kit1').catch(() => {})
  await new Promise((r) => setTimeout(r, 30))
  row = await w.s.row('mcp:kit1')
  assert.equal(row.reachClass, '5xx')
  assert.equal(JSON.stringify(w.rec()), before)
  w.mcp.state.reachFail = undefined
  assert.equal((await w.s.as('device', '/api/integrations/kit1/retry')).status, 403)
  const r = (await (await w.s.as('owner', '/api/integrations/kit1/retry')).json()) as { reachable: boolean; state: string }
  assert.deepEqual({ reachable: r.reachable, state: r.state }, { reachable: true, state: 'ready' })
  assert.equal((await w.s.row('mcp:kit1')).reachable, true)
})

test('a refused refresh is a sign-in problem, not unreachable; an unknown reach counts as reachable', async () => {
  const w = await world()
  assert.equal((await w.s.row('mcp:kit1')).reachable, true) // unknown / ok
  await closeSession(w.s.ctx, 'kit1')
  w.as.access.clear()
  w.as.st.refreshFail = 400
  await session(w.s.ctx, 'kit1').catch(() => {})
  await new Promise((r) => setTimeout(r, 30))
  const row = await w.s.row('mcp:kit1')
  assert.equal(row.state, 'needs_connection')
  assert.equal(row.reachable, true)
})

test('reachClass: network, timeout and 5xx are unreachable; 401, an MCP answer and unknown errors are not', async () => {
  const { StreamableHTTPError } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const { McpError } = await import('@modelcontextprotocol/sdk/types.js')
  assert.equal(reachClass(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })), 'network')
  assert.equal(reachClass(Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } })), 'network')
  assert.equal(reachClass(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), 'timeout')
  assert.equal(reachClass(new Error('Connecting timed out after 10 s')), 'timeout')
  assert.equal(reachClass(new StreamableHTTPError(503, 'down')), '5xx')
  assert.equal(reachClass(new StreamableHTTPError(401, 'no')), undefined)
  assert.equal(reachClass(new StreamableHTTPError(403, 'no')), undefined)
  assert.equal(reachClass(new McpError(-32000, 'bad')), undefined)
  assert.equal(reachClass(new Error('Kit changed its tools since you approved them')), undefined)
  assert.equal(reachClass(new Error('Kit needs you to sign in again')), undefined)
})

// ---- 12. Slack bring your own app ----
test('slack: the manifest route returns the fixed manifest with three loopback redirect URLs, owner only, no secret', async () => {
  const s = mk()
  const owner = await s.as('owner', '/api/integrations/slack/manifest', 'GET')
  assert.equal(owner.status, 200)
  const b = (await owner.json()) as { manifest: { oauth_config: { redirect_urls: string[]; scopes: { user: string[] } } }; consoleUrl: string; redirectUrls: string[] }
  assert.deepEqual(b.redirectUrls, ['48721', '48722', '48723'].map((p) => `http://127.0.0.1:${p}/callback`))
  assert.deepEqual(b.manifest.oauth_config.redirect_urls, b.redirectUrls)
  assert.ok(b.manifest.oauth_config.scopes.user.includes('search:read'))
  assert.match(b.consoleUrl, /^https:\/\/api\.slack\.com\//)
  assert.doesNotMatch(JSON.stringify(b), /secret|token/i)
  assert.equal((await s.as('device', '/api/integrations/slack/manifest', 'GET')).status, 403)
  assert.equal((await s.as('owner', '/api/integrations/notion/manifest', 'GET')).status, 404)
  assert.equal(renderManifest(entries(s.ctx).find((e) => e.id === 'notion')!), undefined)
})

test('slack: connectable, but connect without an id and secret is refused before any request; the entry reports its ports', async () => {
  const s = mk()
  migrateWith(s.ctx, entries(s.ctx))
  const card = s.ctx.plugins.get('mcp:slack')!
  assert.equal(card.integration, 'slack')
  const r = await s.post('/api/apps/mcp:slack/connect', { step: 'start', redirectUri: REDIRECT })
  assert.equal(r.status, 400)
  assert.match(await r.text(), /client ID and client secret/)
  const slack = items(s.ctx, true, entries(s.ctx)).find((i) => i.id === 'slack')!
  assert.deepEqual(slack.redirectPorts, [48721, 48722, 48723])
  assert.equal(slack.byo, true)
  assert.equal(slack.state, 'needs')
})

test('slack: with a kit server the connect start answers the entry ports', async () => {
  const w = await world({ entry: { auth: { kind: 'oauth', client: 'byo', redirectPorts: [48721, 48722] } as never } , extra: { clientId: 'cid', clientSecret: 'csecret-QQ' } })
  assert.deepEqual(w.first!.start!.ports, [48721, 48722])
})

test('a needs: vendor-app entry without auth.byo has no card', () => {
  const s = mk()
  migrateWith(s.ctx, [entry('nobyo', 'https://mcp.example.com/mcp', { needs: 'vendor-app', blocker: 'b', auth: { kind: 'oauth', client: 'dcr' } } as never)])
  assert.equal(s.ctx.plugins.get('mcp:nobyo'), undefined)
})

test('the catalog schema: byo needs auth.byo with only the redirect placeholder and at most 6 KB', () => {
  const base = { id: 'by1', name: 'B', description: 'd', category: 'comms', icon: 'chat', homepage: 'https://example.com', status: 'unverified', server: { url: 'https://mcp.example.com/mcp' } }
  const byo = (manifest: unknown) => ({ ...base, auth: { kind: 'oauth', client: 'byo', byo: { consoleUrl: 'https://example.com/apps', manifest } } })
  assert.equal(loadCatalog([{ ...base, auth: { kind: 'oauth', client: 'byo' } }]).entries.length, 0)
  assert.equal(loadCatalog([byo({ r: ['{{redirect_urls}}'] })]).entries.length, 1)
  assert.equal(loadCatalog([byo({ r: '{{client_secret}}' })]).entries.length, 0)
  assert.equal(loadCatalog([byo({ d: 'z'.repeat(7000) })]).entries.length, 0)
})

// ---- 13. no secret leaks ----
test('sweep: tokens and the client secret appear nowhere but the sealed blob', async () => {
  const lines: string[] = []
  const orig = { debug: log.debug, info: log.info, warn: log.warn }
  for (const k of ['debug', 'info', 'warn'] as const) (log as Record<string, unknown>)[k] = (scope: string, msg: string, f?: unknown) => { lines.push(`${scope} ${msg} ${JSON.stringify(f ?? {})}`) }
  cleanups.push(() => Object.assign(log, orig))
  const SECRET = 'client-secret-RECOGNISE-9Zq'
  const w = await world({ entry: { auth: { kind: 'oauth', client: 'byo' } as never }, as: { tokenExtra: { team: { name: 'Acme' } } }, extra: { clientId: 'cid-sweep', clientSecret: SECRET } })
  const marks = [SECRET, ...w.as.access, ...w.as.refresh.keys()]
  assert.ok(marks.length >= 3)
  const rec = { ...w.rec(), oauth: { ...w.rec().oauth!, sealed: '' } } // every stored field except the sealed blob
  const discon = await (await w.s.as('owner', '/api/integrations/kit1/disconnect', 'POST', { confirm: true })).text()
  const dumps = [
    JSON.stringify(await w.s.rows()), await (await w.s.app.request('/api/integrations', { headers: H })).text(), JSON.stringify(w.s.ctx.audit.list({ limit: 1000 })),
    JSON.stringify(rec), lines.join('\n'), discon,
  ]
  for (const d of dumps) for (const m of marks) assert.equal(d.includes(m), false, `leaked ${m.slice(0, 8)}`)
  assert.ok((JSON.parse(dumps[1]!) as IntegrationsResponse).items.length > 0)
})
