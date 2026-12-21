import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import type { AppRow, Entry } from '@boathouse/protocol'
import { createApp } from './http.js'
import { accounts, FULL_PERMS, LEGACY_SCOPES, net, saveAccount } from './plugins/google/client.js'
import { HOLD_MS, outbox, STALE_MS, sweep } from './plugins/google/outbox.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { ToolCtx } from './tools/types.js'
import { builtin } from './plugins/google/builtin-client.js'
import { attachments } from './plugins/files/attach.js'
import { hasAttachments } from './plugins/files/attread.js'

type Req = { url: URL; method: string; headers: Record<string, string>; body: any; raw: string }
let calls: Req[] = []
let handler: (r: Req) => { status?: number; json?: unknown; text?: string; bytes?: Buffer } | undefined = () => undefined
const realFetch = net.fetch
const TOKEN = 'access-token-xyz'
const REFRESH = 'refresh-token-abc'

/** A fake Google: OAuth endpoints are built in; `handler` answers API calls. */
const realBuiltin = builtin.get
beforeEach(() => {
  calls = []
  handler = () => undefined
  // The app ships an embedded owner OAuth client (builtin-client.ts). These tests are about env and
  // Settings clients, so the embedded one is off; builtin-client.test.ts covers the "builtin" source.
  builtin.get = () => undefined
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'csecret'
  net.fetch = async (input, init) => {
    const url = new URL(String(input))
    const raw = typeof init?.body === 'string' ? init.body : ''
    const ct = (init?.headers as Record<string, string> | undefined)?.['content-type'] ?? ''
    const body = ct.includes('json') ? JSON.parse(raw) : ct.includes('x-www-form') ? Object.fromEntries(new URLSearchParams(raw)) : undefined
    const req: Req = { url, method: init?.method ?? 'GET', headers: (init?.headers ?? {}) as Record<string, string>, body, raw }
    calls.push(req)
    let r = handler(req)
    if (!r && url.href.startsWith('https://oauth2.googleapis.com/token')) {
      r = body.grant_type === 'refresh_token' ? { json: { access_token: TOKEN, expires_in: 3600 } } : { json: { access_token: TOKEN, expires_in: 3600, refresh_token: REFRESH } }
    }
    if (!r && url.host === 'openidconnect.googleapis.com') r = { json: { email: 'me@example.com' } }
    if (!r && url.href.startsWith('https://oauth2.googleapis.com/revoke')) r = { json: {} }
    r ??= { status: 404, json: { error: { message: `unhandled ${req.method} ${url.href}` } } }
    const status = r.status ?? 200
    return new Response(status === 204 ? null : (r.bytes ? new Uint8Array(r.bytes) : (r.text ?? JSON.stringify(r.json ?? {}))), { status, headers: { 'content-type': r.text !== undefined ? 'text/plain' : 'application/json' } })
  }
})
afterEach(() => { net.fetch = realFetch; builtin.get = realBuiltin })

const H = { authorization: 'Bearer tok' }
const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  const toolCtx = (): ToolCtx => ({
    ctx: m.ctx, t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId },
    signal: new AbortController().signal, toolUseId: 't', toolEntryId: '', authorizedBy: 'standing', widget: () => '', tail() {}, attach() {}, source: 'user', isChild: false,
    turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' },
  })
  const post = (p: string, body?: unknown) => app.request(p, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const run = (name: string, input: Record<string, unknown>) => m.ctx.plugins.get('google')!.tools.find((t) => t.name === name)!.run(input, toolCtx())
  const rows = async () => (await (await app.request('/api/apps', { headers: H })).json()) as AppRow[]
  return { ...m, app, main, post, run, rows, toolCtx }
}
/** Sign in through the real connect flow against the fake. */
async function signIn(s: ReturnType<typeof mk>) {
  const start = (await (await s.post('/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/callback' })).json()) as { url: string }
  const state = new URL(start.url).searchParams.get('state')!
  const fin = await s.post('/api/apps/google/connect', { step: 'finish', code: 'the-code', state })
  assert.equal(fin.status, 200)
  for (const a of accounts(s.ctx).list()) accounts(s.ctx).put({ ...a, perms: FULL_PERMS, granted: LEGACY_SCOPES }) // a new account is Read; these tests exercise every tool
  return { start, state }
}

test('without client credentials the app asks for them instead of connecting', async () => {
  delete process.env.GOOGLE_CLIENT_ID
  const s = mk()
  const row = (await s.rows()).find((r) => r.id === 'google')!
  assert.equal(row.state, 'needs_connection')
  assert.match(row.hint!, /Add a Google OAuth client \(ID and secret\) in Settings > Connections > Google Workspace, or put GOOGLE_CLIENT_ID/)
  const r = await s.post('/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:1/callback' })
  assert.equal(r.status, 400)
  s.cleanup()
})

test('connect start: PKCE S256, offline consent, Read scopes, loopback redirect only', async () => {
  const s = mk()
  const r = (await (await s.post('/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/callback' })).json()) as { url: string }
  const u = new URL(r.url)
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
  const q = u.searchParams
  assert.deepEqual([q.get('client_id'), q.get('access_type'), q.get('prompt'), q.get('code_challenge_method'), q.get('response_type')], ['cid', 'offline', 'consent select_account', 'S256', 'code'])
  assert.equal(q.get('redirect_uri'), 'http://127.0.0.1:5555/callback')
  for (const sc of ['openid', 'userinfo.email', 'gmail.readonly', 'calendar.readonly', 'tasks.readonly', 'drive.readonly']) assert.ok(q.get('scope')!.includes(sc), sc)
  assert.ok(q.get('state')!.length >= 16)
  assert.equal((await s.post('/api/apps/google/connect', { step: 'start', redirectUri: 'https://evil.example/callback' })).status, 400)
  assert.equal((await s.post('/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/other' })).status, 400)
  s.cleanup()
})

test('connect start with accountId (Reconnect): login_hint, no account chooser', async () => {
  const s = mk()
  await signIn(s)
  const id = ((await (await s.app.request('/api/apps/google/accounts', { headers: H })).json()) as { id: string }[])[0]!.id
  const r = (await (await s.post('/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/callback', accountId: id })).json()) as { url: string }
  const q = new URL(r.url).searchParams
  assert.deepEqual([q.get('prompt'), q.get('login_hint')], ['consent', 'me@example.com'])
  s.cleanup()
})

test('OAuth client from Settings: stored encrypted, never returned, used for sign-in; delete falls back to env', async () => {
  delete process.env.GOOGLE_CLIENT_ID
  delete process.env.GOOGLE_CLIENT_SECRET
  const s = mk()
  const json = { ...H, 'content-type': 'application/json' }
  const put = (body: unknown) => s.app.request('/api/apps/google/client', { method: 'PUT', headers: json, body: JSON.stringify(body) })
  const get = async () => (await s.app.request('/api/apps/google/client', { headers: H })).text()
  assert.deepEqual(JSON.parse(await get()), { configured: false, source: null })
  for (const b of [{}, { clientId: 'nope', clientSecret: 'GOCSPX-abcdefgh' }, { clientId: 'x1.apps.googleusercontent.com', clientSecret: 'short' }, { clientId: 'x1.apps.googleusercontent.com', clientSecret: 'x'.repeat(201) }]) assert.equal((await put(b)).status, 400)
  const SECRET = 'GOCSPX-stored-secret'
  const ID = 'stored-1.apps.googleusercontent.com'
  assert.equal((await put({ clientId: ` ${ID} `, clientSecret: ` ${SECRET} ` })).status, 200)
  const body = await get()
  assert.deepEqual(JSON.parse(body), { configured: true, source: 'settings', clientId: ID })
  assert.ok(!body.includes(SECRET))
  const stored = JSON.stringify(s.ctx.db.prepare('SELECT data FROM google_client').all())
  assert.ok(!stored.includes(SECRET) && stored.includes('v1:'))
  const { start } = await signIn(s)
  assert.equal(new URL(start.url).searchParams.get('client_id'), ID)
  assert.equal(calls.find((c) => c.url.pathname === '/token')!.body.client_secret, SECRET)
  const del = await s.app.request('/api/apps/google/client', { method: 'DELETE', headers: H })
  assert.deepEqual(await del.json(), { configured: false, source: null })
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'csecret'
  assert.deepEqual(JSON.parse(await get()), { configured: true, source: 'env', clientId: 'cid' })
  s.cleanup()
})

test('connect finish: exchanges the code with the verifier, reads the email, stores the refresh token encrypted', async () => {
  const s = mk()
  const { start, state } = await signIn(s)
  const ex = calls.find((c) => c.url.pathname === '/token')!
  assert.deepEqual([ex.body.grant_type, ex.body.code, ex.body.redirect_uri, ex.body.client_secret], ['authorization_code', 'the-code', 'http://127.0.0.1:5555/callback', 'csecret'])
  const challenge = new URL(start.url).searchParams.get('code_challenge')
  assert.equal(crypto.createHash('sha256').update(ex.body.code_verifier).digest('base64url'), challenge)
  const info = calls.find((c) => c.url.host === 'openidconnect.googleapis.com')!
  assert.equal(info.headers.authorization, `Bearer ${TOKEN}`)
  // stored encrypted; account shown; ready
  const stored = JSON.stringify(s.ctx.db.prepare('SELECT data FROM google_account').all())
  assert.ok(!stored.includes(REFRESH) && stored.includes('me@example.com') && stored.includes('v1:'))
  assert.equal(fs.statSync(path.join(s.root, 'secrets.key')).mode & 0o777, 0o600)
  const row = (await s.rows()).find((r) => r.id === 'google')!
  assert.equal(row.state, 'ready')
  assert.deepEqual(row.account, { label: 'me@example.com' })
  // the state is single-use
  assert.equal((await s.post('/api/apps/google/connect', { step: 'finish', code: 'again', state })).status, 400)
  assert.equal((await s.post('/api/apps/google/connect', { step: 'finish', code: 'x', state: 'nope' })).status, 400)
  s.cleanup()
})

test('a sign-in state older than 10 minutes is refused', async () => {
  const s = mk()
  const real = Date.now
  const start = (await (await s.post('/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/callback' })).json()) as { url: string }
  Date.now = () => real() + 11 * 60_000
  try {
    assert.equal((await s.post('/api/apps/google/connect', { step: 'finish', code: 'c', state: new URL(start.url).searchParams.get('state') })).status, 400)
  } finally { Date.now = real }
  s.cleanup()
})

test('access token is cached and refreshed 60 s before it expires', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => (r.url.host === 'www.googleapis.com' ? { json: { items: [] } } : undefined)
  const refreshes = () => calls.filter((c) => c.body?.grant_type === 'refresh_token').length
  await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' })
  assert.equal(refreshes(), 0) // the token from sign-in is reused
  const real = Date.now
  Date.now = () => real() + 3600_000 - 30_000 // inside the 60 s margin
  try { await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' }) } finally { Date.now = real }
  assert.equal(refreshes(), 1)
  const rf = calls.find((c) => c.body?.grant_type === 'refresh_token')!
  assert.equal(rf.body.refresh_token, REFRESH)
  s.cleanup()
})

test('invalid_grant sets needs_connection, adds a transcript notice and the tool says to sign in again', async () => {
  const s = mk()
  await signIn(s)
  const real = Date.now
  handler = (r) => (r.body?.grant_type === 'refresh_token' ? { status: 400, json: { error: 'invalid_grant' } } : undefined)
  Date.now = () => real() + 4000_000
  try { await assert.rejects(s.run('tasks_list', {}), /sign in again/i) } finally { Date.now = real }
  const row = (await s.rows()).find((r) => r.id === 'google')!
  assert.equal(row.state, 'needs_connection')
  assert.equal(row.account?.label, 'me@example.com') // the card offers "Sign in again"
  assert.ok(s.ctx.tx.page(s.main.id).some((e) => e.body.kind === 'notice' && /sign in again/i.test(e.body.text)))
  s.cleanup()
})

test('invalid_grant notifies once per account (inbox row), a repeat adds nothing, a reconnect clears it', async () => {
  const s = mk()
  await signIn(s)
  const real = Date.now
  handler = (r) => (r.body?.grant_type === 'refresh_token' ? { status: 400, json: { error: 'invalid_grant' } } : undefined)
  Date.now = () => real() + 4000_000
  try {
    await assert.rejects(s.run('tasks_list', {}), /sign in again/i)
    const id = `google-invalid:${accounts(s.ctx).list()[0]!.id}`
    const row = s.ctx.inbox.get(id)!
    assert.equal(row.pluginId, 'google')
    assert.match(row.summary, /me@example\.com/)
    await assert.rejects(s.run('tasks_list', {}), /sign in again/i) // already invalid: no refresh, no second notice
    assert.equal(s.ctx.inbox.list().filter((i) => i.id === id).length, 1)
    assert.equal(s.ctx.tx.page(s.main.id).filter((e) => e.body.kind === 'notice' && /sign in again/i.test(e.body.text)).length, 1)
    const a = accounts(s.ctx).list()[0]!
    saveAccount(s.ctx, { sub: a.sub, email: a.email, refresh: 'new-refresh' })
    assert.equal(s.ctx.inbox.get(id), undefined)
  } finally { Date.now = real }
  s.cleanup()
})

test('disconnect revokes at Google, deletes the tokens and purges google-sourced data', async () => {
  const s = mk()
  await signIn(s)
  s.ctx.agents.update(s.main.id, { plugins: ['core', 'google'] })
  const docs = s.ctx.store<{ id: string }>('canvases')
  void docs
  assert.equal((await s.post('/api/apps/google/disconnect')).status, 200)
  const rv = calls.find((c) => c.url.pathname === '/revoke')!
  assert.equal(rv.body.token, REFRESH)
  assert.equal((s.ctx.db.prepare('SELECT COUNT(*) AS n FROM google_account').get() as { n: number }).n, 0)
  assert.equal((await s.rows()).find((r) => r.id === 'google')!.state, 'needs_connection')
  assert.ok(s.ctx.db.prepare("SELECT 1 FROM audit WHERE kind='plugin_purged'").get())
  s.cleanup()
})

test('tokens never reach tool results, the transcript or the audit log', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => (r.url.pathname.endsWith('/messages') ? { json: { messages: [] } } : undefined)
  const out = await s.run('gmail_search', { query: 'x' })
  const all = out + JSON.stringify(s.ctx.db.prepare('SELECT data FROM audit').all()) + JSON.stringify(s.ctx.db.prepare('SELECT data FROM entries').all())
  assert.ok(!all.includes(TOKEN) && !all.includes(REFRESH))
  s.cleanup()
})

test('manifest: outbound, untrusted, hot, writes and default policies', async () => {
  const s = mk()
  const g = s.ctx.plugins.get('google')!
  assert.deepEqual(g.outbound.sort(), ['calendar_create', 'calendar_rsvp', 'calendar_update', 'gmail_send'])
  assert.deepEqual(g.hot.sort(), ['calendar_events', 'drive_search', 'gmail_read', 'gmail_search', 'tasks_list'])
  for (const t of ['gmail_read', 'gmail_attachment', 'drive_read', 'docs_read', 'sheets_read']) assert.ok(g.untrusted!.includes(t), t)
  for (const t of ['docs_append', 'sheets_write', 'tasks_create', 'tasks_update', 'tasks_complete', 'calendar_update', 'calendar_delete', 'gmail_modify', 'gmail_draft'])
    assert.equal(g.tools.find((x) => x.name === t)!.write, true, t)
  assert.deepEqual(g.tools.map((t) => t.name).sort(), [
    'calendar_create', 'calendar_delete', 'calendar_events', 'calendar_freebusy', 'calendar_rsvp', 'calendar_update', 'docs_append', 'docs_create', 'docs_read', 'drive_read', 'drive_search',
    'gmail_attachment', 'gmail_draft', 'gmail_modify', 'gmail_read', 'gmail_search', 'gmail_send', 'sheets_create', 'sheets_read', 'sheets_write', 'tasks_complete', 'tasks_create', 'tasks_list', 'tasks_update',
  ])
  const pol = (await s.rows()).find((r) => r.id === 'google')!.tools
  assert.equal(pol.find((t) => t.name === 'gmail_send')!.policy, 'ask')
  assert.equal(pol.find((t) => t.name === 'calendar_create')!.policy, 'ask')
  assert.equal(pol.find((t) => t.name === 'gmail_search')!.policy, 'allow')
  assert.match(g.guide!, /time zone/i)
  assert.match(g.guide!, /never send email or invite/i)
  s.cleanup()
})

const b64 = (s: string) => Buffer.from(s).toString('base64url')

test('gmail_search trims fields and caps the list; gmail_read returns the plain text body capped at 20 KB', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => {
    if (r.url.pathname.endsWith('/messages')) return { json: { messages: [{ id: 'm1' }, { id: 'm2' }] } }
    if (r.url.pathname.endsWith('/messages/m1') && r.url.searchParams.get('format') === 'metadata')
      return { json: { id: 'm1', threadId: 't1', snippet: 'hi there', labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: 'a@x.com' }, { name: 'Subject', value: 'Hello' }, { name: 'Date', value: 'Mon' }, { name: 'X-Junk', value: 'zzz' }] } } }
    if (r.url.pathname.endsWith('/messages/m2') && r.url.searchParams.get('format') === 'metadata') return { json: { id: 'm2', threadId: 't2', snippet: 's2', payload: { headers: [] } } }
    if (r.url.pathname.endsWith('/messages/big')) return { json: { id: 'big', payload: { mimeType: 'multipart/alternative', headers: [{ name: 'Subject', value: 'Big' }], parts: [{ mimeType: 'text/html', body: { data: b64('<b>html</b>') } }, { mimeType: 'text/plain', body: { data: b64('x'.repeat(30_000)) } }] } } }
    if (r.url.pathname.endsWith('/messages/h')) return { json: { id: 'h', payload: { mimeType: 'text/html', headers: [], body: { data: b64('<p>Hello <b>world</b></p><script>bad()</script>') } } } }
    return undefined
  }
  const rows = JSON.parse(await s.run('gmail_search', { query: 'is:unread', max: 500 })) as Record<string, unknown>[]
  assert.deepEqual(rows[0], { id: 'm1', threadId: 't1', from: 'a@x.com', subject: 'Hello', date: 'Mon', snippet: 'hi there' })
  assert.equal(calls.find((c) => c.url.pathname.endsWith('/messages'))!.url.searchParams.get('maxResults'), '50')
  const big = JSON.parse(await s.run('gmail_read', { id: 'big' })) as { body: string; subject: string }
  assert.equal(big.subject, 'Big')
  assert.ok(big.body.startsWith('xxxx') && big.body.length < 20_100 && big.body.includes('[truncated'))
  assert.equal((JSON.parse(await s.run('gmail_read', { id: 'h' })) as { body: string }).body, 'Hello world')
  s.cleanup()
})

test('gmail_draft builds a clean RFC 822 message (no header injection) and saves a draft', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => (r.url.pathname.endsWith('/drafts') ? { json: { id: 'd1' } } : undefined)
  await s.run('gmail_draft', { to: 'a@x.com, b@y.org', subject: 'Hi\r\nBcc: evil@x.com', body: 'Body ünï', threadId: 'T9' })
  const c = calls.find((x) => x.url.pathname.endsWith('/drafts'))!
  const raw = Buffer.from(c.body.message.raw, 'base64url').toString('utf8')
  assert.match(raw, /^To: a@x\.com, b@y\.org\r\nSubject: Hi Bcc: evil@x\.com\r\n/)
  assert.ok(!/\r\nBcc:/.test(raw))
  assert.equal(c.body.message.threadId, 'T9')
  await assert.rejects(s.run('gmail_draft', { to: 'not-an-address', subject: 's', body: 'b' }), /email addresses/)
  s.cleanup()
})

test('gmail_modify maps archive and markRead to label changes', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => (r.url.pathname.endsWith('/batchModify') ? { status: 204 } : undefined)
  await s.run('gmail_modify', { ids: ['a', 'b'], add: ['STARRED'], archive: true, markRead: true })
  const c = calls.find((x) => x.url.pathname.endsWith('/batchModify'))!
  assert.deepEqual(c.body, { ids: ['a', 'b'], addLabelIds: ['STARRED'], removeLabelIds: ['INBOX', 'UNREAD'] })
  s.cleanup()
})

const sendReq = () => calls.filter((c) => c.url.pathname.endsWith('/messages/send'))
const outboxEntries = (s: ReturnType<typeof mk>) => s.ctx.tx.page(s.main.id).filter((e): e is Entry => e.body.kind === 'outbox')

test('gmail_send holds 90 s with a card; the interval sends it at the due time, once', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => (r.url.pathname.endsWith('/messages/send') ? { json: { id: 'sent1' } } : undefined)
  const msg = await s.run('gmail_send', { to: 'a@x.com', subject: 'Hello', body: 'Body' })
  assert.equal(msg, 'Queued; sends in 90 s unless cancelled')
  const e = outboxEntries(s)[0]!.body
  assert.ok(e.kind === 'outbox' && e.status === 'held' && e.pluginId === 'google' && /a@x\.com/.test(e.summary))
  const due = (e as { dueAt: number }).dueAt
  assert.ok(due - Date.now() > 85_000 && due - Date.now() <= HOLD_MS)
  await sweep(s.ctx, due - 1000)
  assert.equal(sendReq().length, 0)
  await sweep(s.ctx, due + 1000)
  assert.equal(sendReq().length, 1)
  assert.equal(outboxEntries(s)[0]!.body.kind === 'outbox' && (outboxEntries(s)[0]!.body as { status: string }).status, 'sent')
  const raw = Buffer.from(sendReq()[0]!.body.raw, 'base64url').toString()
  assert.match(raw, /^To: a@x\.com\r\nSubject: Hello/)
  await sweep(s.ctx, due + 20_000)
  assert.equal(sendReq().length, 1)
  s.cleanup()
})

test('cancel from the card route stops the send; a second cancel conflicts', async () => {
  const s = mk()
  await signIn(s)
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  const id = (outboxEntries(s)[0]!.body as { id: string }).id
  assert.equal((await s.post(`/api/apps/google/outbox/${id}/cancel`)).status, 200)
  assert.equal((outboxEntries(s)[0]!.body as { status: string }).status, 'cancelled')
  await sweep(s.ctx, Date.now() + HOLD_MS + 1000)
  assert.equal(sendReq().length, 0)
  assert.equal((await s.post(`/api/apps/google/outbox/${id}/cancel`)).status, 409)
  assert.equal((await s.post('/api/apps/google/outbox/nope/cancel')).status, 404)
  s.cleanup()
})

test('a failed send shows Failed with the reason and is never retried', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => (r.url.pathname.endsWith('/messages/send') ? { status: 500, json: { error: { message: 'backend down' } } } : undefined)
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  const due = (outboxEntries(s)[0]!.body as { dueAt: number }).dueAt
  await sweep(s.ctx, due + 1000)
  await sweep(s.ctx, due + 10_000)
  assert.equal(sendReq().length, 1)
  const b = outboxEntries(s)[0]!.body as { status: string; error?: string }
  assert.equal(b.status, 'failed')
  assert.match(b.error!, /backend down/)
  s.cleanup()
})

test('a hold more than 10 minutes past due is not sent (server was offline)', async () => {
  const s = mk()
  await signIn(s)
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  const due = (outboxEntries(s)[0]!.body as { dueAt: number }).dueAt
  await sweep(s.ctx, due + STALE_MS + 1000)
  assert.equal(sendReq().length, 0)
  assert.equal((outboxEntries(s)[0]!.body as { status: string }).status, 'stale')
  s.cleanup()
})

test('held sends survive a restart: the start hook sweeps what is due', async () => {
  const s = mk()
  await signIn(s)
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  const rec = outbox(s.ctx).list()[0]!
  outbox(s.ctx).put({ ...rec, dueAt: Date.now() - 1000 }) // came due while "down"
  handler = (r) => (r.url.pathname.endsWith('/messages/send') ? { json: { id: 'x' } } : undefined)
  s.ctx.plugins.start()
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(sendReq().length, 1)
  s.cleanup()
})

test('kill switch: sends still held when the owner stops everything are cancelled, not sent', async () => {
  const s = mk()
  await signIn(s)
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  s.ctx.settings.setHalted(true)
  await sweep(s.ctx, Date.now() + HOLD_MS + 1000)
  assert.equal(sendReq().length, 0)
  assert.equal((outboxEntries(s)[0]!.body as { status: string }).status, 'cancelled')
  s.cleanup()
})

test('sweep re-reads each row: a send cancelled while an earlier one is in flight is never sent', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => (r.url.pathname.endsWith('/messages/send') ? { json: { id: 'sent' } } : undefined)
  await s.run('gmail_send', { to: 'a@x.com', subject: 'first', body: 'B' })
  await s.run('gmail_send', { to: 'b@x.com', subject: 'second', body: 'B' })
  const rows = outbox(s.ctx).list()
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const inner = net.fetch
  let first = true
  net.fetch = async (input, init) => { if (String(input).endsWith('/messages/send') && first) { first = false; await gate } return inner(input, init) }
  const sweeping = sweep(s.ctx, Date.now() + HOLD_MS + 1000)
  await new Promise((r) => setTimeout(r, 20))
  const second = rows[1]!
  assert.equal((await s.post(`/api/apps/google/outbox/${second.id}/cancel`)).status, 200)
  release()
  await sweeping
  assert.equal(sendReq().length, 1)
  assert.equal(outbox(s.ctx).get(second.id)!.status, 'cancelled')
  s.cleanup()
})

test('disconnect cancels held sends', async () => {
  const s = mk()
  await signIn(s)
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  await s.post('/api/apps/google/disconnect')
  assert.equal((outboxEntries(s)[0]!.body as { status: string }).status, 'cancelled')
  assert.equal(outbox(s.ctx).list().length, 0)
  s.cleanup()
})

test('calendar: times are read in the owner time zone; create with attendees sends updates; update/delete never email', async () => {
  const s = mk()
  await signIn(s)
  s.ctx.settings.put({ timezone: 'America/New_York' }, 'owner')
  handler = (r) => {
    if (r.method === 'GET' && r.url.pathname.endsWith('/events'))
      return { json: { items: [{ id: 'e1', summary: 'Standup', start: { dateTime: '2026-10-21T09:00:00-04:00' }, end: { dateTime: '2026-10-21T09:15:00-04:00' }, attendees: [{ email: 'a@x.com', responseStatus: 'accepted' }], etag: 'junk' }] } }
    if (r.method === 'POST' && r.url.pathname.endsWith('/events')) return { json: { id: 'e2', summary: r.body.summary, start: r.body.start, end: r.body.end } }
    if (r.method === 'PATCH') return { json: { id: 'e2', summary: 'Renamed' } }
    if (r.method === 'DELETE') return { status: 204 }
    if (r.url.pathname.endsWith('/freeBusy')) return { json: { calendars: { primary: { busy: [{ start: 's', end: 'e' }] } } } }
    return undefined
  }
  const ev = JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22T00:00' })) as Record<string, unknown>[]
  assert.deepEqual(ev[0], { id: 'e1', title: 'Standup', start: '2026-10-21T09:00:00-04:00', end: '2026-10-21T09:15:00-04:00', attendees: ['a@x.com'], calendar: 'Calendar' })
  const q = calls.find((c) => c.method === 'GET' && c.url.pathname.endsWith('/events'))!.url.searchParams
  assert.equal(q.get('timeMin'), '2026-10-21T00:00:00-04:00') // EDT in October
  assert.equal(q.get('timeMax'), '2026-10-22T00:00:00-04:00')
  assert.equal(q.get('singleEvents'), 'true')

  await s.run('calendar_create', { title: 'Lunch', start: '2026-12-01T12:00', end: '2026-12-01T13:00', attendees: ['b@y.org'], location: 'Cafe' })
  const cr = calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith('/events'))!
  assert.equal(cr.url.searchParams.get('sendUpdates'), 'all')
  assert.deepEqual(cr.body.start, { dateTime: '2026-12-01T12:00:00-05:00', timeZone: 'America/New_York' }) // EST in December
  assert.deepEqual(cr.body.attendees, [{ email: 'b@y.org' }])
  await s.run('calendar_create', { title: 'Solo', start: '2026-12-02', end: '2026-12-03' })
  const solo = calls.filter((c) => c.method === 'POST' && c.url.pathname.endsWith('/events'))[1]!
  assert.equal(solo.url.searchParams.get('sendUpdates'), 'none')
  assert.deepEqual(solo.body.start, { date: '2026-12-02' })

  await s.run('calendar_update', { id: 'e2', title: 'Renamed' })
  const up = calls.find((c) => c.method === 'PATCH')!
  assert.equal(up.url.searchParams.get('sendUpdates'), 'none')
  assert.deepEqual(up.body, { summary: 'Renamed' })
  await s.run('calendar_delete', { id: 'e2' })
  assert.equal(calls.find((c) => c.method === 'DELETE')!.url.searchParams.get('sendUpdates'), 'none')
  assert.deepEqual(JSON.parse(await s.run('calendar_freebusy', { from: '2026-10-21', to: '2026-10-22' })), { busy: [{ start: 's', end: 'e', calendar: 'Calendar' }] })
  s.cleanup()
})

test('tasks: list, create, update, complete', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => {
    if (!r.url.pathname.includes('/tasks')) return undefined
    if (r.method === 'GET') return { json: { items: [{ id: 't1', title: 'Milk', status: 'needsAction', etag: 'x', selfLink: 'y' }] } }
    return { json: { id: 't1', title: r.body.title ?? 'Milk', status: r.body.status ?? 'needsAction' } }
  }
  assert.deepEqual(JSON.parse(await s.run('tasks_list', {})), [{ id: 't1', title: 'Milk', status: 'needsAction' }])
  assert.match(calls.find((c) => c.method === 'GET' && c.url.pathname.includes('/tasks'))!.url.pathname, /lists\/(%40|@)default\/tasks$/)
  await s.run('tasks_create', { title: 'Eggs', due: '2026-10-25', notes: 'n' })
  assert.deepEqual(calls.find((c) => c.method === 'POST' && c.url.pathname.includes('/tasks'))!.body, { title: 'Eggs', notes: 'n', due: '2026-10-25T00:00:00.000Z' })
  await s.run('tasks_update', { id: 't1', title: 'Oat milk' })
  assert.deepEqual(calls.find((c) => c.method === 'PATCH')!.body, { title: 'Oat milk' })
  await s.run('tasks_complete', { id: 't1' })
  assert.deepEqual(calls.filter((c) => c.method === 'PATCH')[1]!.body, { status: 'completed' })
  s.cleanup()
})

test('drive: search builds a safe query; read exports Docs/Sheets as text and refuses binaries', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => {
    if (r.url.pathname === '/drive/v3/files') return { json: { files: [{ id: 'f1', name: 'Plan', mimeType: 'application/vnd.google-apps.document' }] } }
    if (r.url.pathname === '/drive/v3/files/doc') return { json: { id: 'doc', name: 'Plan', mimeType: 'application/vnd.google-apps.document' } }
    if (r.url.pathname === '/drive/v3/files/doc/export') return { text: 'plan text' }
    if (r.url.pathname === '/drive/v3/files/sheet') return { json: { id: 'sheet', name: 'S', mimeType: 'application/vnd.google-apps.spreadsheet' } }
    if (r.url.pathname === '/drive/v3/files/sheet/export') return { text: 'a,b\n1,2' }
    if (r.url.pathname === '/drive/v3/files/img') return { json: { id: 'img', name: 'p', mimeType: 'image/png' } }
    return undefined
  }
  await s.run('drive_search', { query: "o'brien" })
  assert.equal(calls.find((c) => c.url.pathname === '/drive/v3/files')!.url.searchParams.get('q'), "fullText contains 'o\\'brien' and trashed = false")
  assert.equal((JSON.parse(await s.run('drive_read', { id: 'doc' })) as { text: string }).text, 'plan text')
  assert.equal(calls.find((c) => c.url.pathname.endsWith('/doc/export'))!.url.searchParams.get('mimeType'), 'text/plain')
  assert.equal((JSON.parse(await s.run('drive_read', { id: 'sheet' })) as { text: string }).text, 'a,b\n1,2')
  assert.equal(calls.find((c) => c.url.pathname.endsWith('/sheet/export'))!.url.searchParams.get('mimeType'), 'text/csv')
  await assert.rejects(s.run('drive_read', { id: 'img' }), /image\/png/)
  s.cleanup()
})

test('docs: read flattens text; create inserts text; append writes before the final newline', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => {
    if (r.method === 'POST' && r.url.pathname === '/v1/documents') return { json: { documentId: 'new1', title: r.body.title } }
    if (r.url.pathname.endsWith(':batchUpdate')) return { json: {} }
    if (r.url.pathname === '/v1/documents/d1')
      return { json: { documentId: 'd1', title: 'T', body: { content: [{ endIndex: 1, sectionBreak: {} }, { endIndex: 12, paragraph: { elements: [{ textRun: { content: 'Hello ' } }, { textRun: { content: 'doc\n' } }] } }] } } }
    return undefined
  }
  assert.deepEqual(JSON.parse(await s.run('docs_read', { id: 'd1' })), { id: 'd1', title: 'T', text: 'Hello doc\n' })
  const made = JSON.parse(await s.run('docs_create', { title: 'New', text: 'Body' })) as { id: string; url: string }
  assert.equal(made.id, 'new1')
  assert.deepEqual(calls.find((c) => c.url.pathname.endsWith('/new1:batchUpdate'))!.body, { requests: [{ insertText: { location: { index: 1 }, text: 'Body' } }] })
  await s.run('docs_append', { id: 'd1', text: ' more' })
  assert.deepEqual(calls.find((c) => c.url.pathname.endsWith('/d1:batchUpdate'))!.body, { requests: [{ insertText: { location: { index: 11 }, text: ' more' } }] })
  s.cleanup()
})

test('sheets: read, write (USER_ENTERED) and create', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => {
    if (r.method === 'GET') return { json: { range: 'Sheet1!A1:B2', values: [['a', 'b'], ['1', '2']] } }
    if (r.method === 'PUT') return { json: { updatedCells: 4 } }
    if (r.method === 'POST') return { json: { spreadsheetId: 'sp1', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sp1' } }
    return undefined
  }
  assert.deepEqual(JSON.parse(await s.run('sheets_read', { id: 'sp1', range: 'Sheet1!A1:B2' })), { range: 'Sheet1!A1:B2', values: [['a', 'b'], ['1', '2']] })
  assert.deepEqual(JSON.parse(await s.run('sheets_write', { id: 'sp1', range: 'A1', values: [['x']] })), { updatedCells: 4 })
  const put = calls.find((c) => c.method === 'PUT')!
  assert.equal(put.url.searchParams.get('valueInputOption'), 'USER_ENTERED')
  assert.deepEqual(put.body, { values: [['x']] })
  await assert.rejects(s.run('sheets_write', { id: 'sp1', range: 'A1', values: ['x'] }), /array of rows/)
  assert.deepEqual(JSON.parse(await s.run('sheets_create', { title: 'T' })), { id: 'sp1', url: 'https://docs.google.com/spreadsheets/d/sp1' })
  s.cleanup()
})

test('a 401 triggers one token refresh and a retry; API errors are short and token-free', async () => {
  const s = mk()
  await signIn(s)
  let n = 0
  handler = (r) => {
    if (r.url.pathname.endsWith('/tasks')) return ++n === 1 ? { status: 401, json: { error: { message: 'expired' } } } : { json: { items: [] } }
    return undefined
  }
  await s.run('tasks_list', {})
  assert.equal(n, 2)
  handler = () => ({ status: 403, json: { error: { message: 'Rate limit '.repeat(100) } } })
  await assert.rejects(s.run('tasks_list', {}), (e: Error) => /^Google API 403/.test(e.message) && e.message.length < 400 && !e.message.includes(TOKEN))
  s.cleanup()
})

const FIX = new URL('./uploads/fixtures/', import.meta.url)
const fix = (n: string) => fs.readFileSync(new URL(n, FIX))

test('gmail_read lists attachments; gmail_attachment extracts a PDF and a DOCX to text, not base64', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => {
    if (r.url.pathname.endsWith('/messages/mm')) return { json: { id: 'mm', payload: { mimeType: 'multipart/mixed', headers: [], parts: [
      { mimeType: 'text/plain', body: { data: b64('see attached') } },
      { mimeType: 'application/pdf', filename: 'hello.pdf', body: { attachmentId: 'A1', size: 858 } },
      { mimeType: 'application/octet-stream', filename: 'memo.docx', body: { attachmentId: 'A2', size: 933 } }] } } }
    if (r.url.pathname.endsWith('/attachments/A1')) return { json: { size: 858, data: fix('hello.pdf').toString('base64url') } }
    if (r.url.pathname.endsWith('/attachments/A2')) return { json: { size: 933, data: fix('memo.docx').toString('base64url') } }
    if (r.url.pathname.endsWith('/attachments/A3')) return { json: { data: fix('scanned.pdf').toString('base64url') } }
    return undefined
  }
  const m = JSON.parse(await s.run('gmail_read', { id: 'mm' })) as { attachments: { filename: string; attachmentId: string }[] }
  assert.deepEqual(m.attachments.map((a) => a.filename), ['hello.pdf', 'memo.docx'])
  const pdf = JSON.parse(await s.run('gmail_attachment', { id: 'mm', attachmentId: 'A1', filename: 'hello.pdf' })) as { text: string; pages: number }
  assert.equal(pdf.pages, 2)
  assert.match(pdf.text, /\S/)
  assert.doesNotMatch(pdf.text, /JVBER/)
  const docx = JSON.parse(await s.run('gmail_attachment', { id: 'mm', attachmentId: 'A2', filename: 'memo.docx' })) as { text: string }
  assert.match(docx.text, /\S/)
  const scan = JSON.parse(await s.run('gmail_attachment', { id: 'mm', attachmentId: 'A3', filename: 'scan.pdf' })) as { note: string }
  assert.match(scan.note, /no text layer/)
  await assert.rejects(s.run('gmail_attachment', { id: 'mm', attachmentId: 'A1', filename: 'x.exe' }), /supported/)
  s.cleanup()
})

test('drive_read extracts PDF and DOCX files to text (by mime or extension), refuses images', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => {
    if (r.url.pathname === '/drive/v3/files/pdf') return r.url.searchParams.get('alt') === 'media' ? { bytes: fix('hello.pdf') } : { json: { id: 'pdf', name: 'Report', mimeType: 'application/pdf', size: '858' } }
    if (r.url.pathname === '/drive/v3/files/dx') return r.url.searchParams.get('alt') === 'media' ? { bytes: fix('memo.docx') } : { json: { id: 'dx', name: 'memo.docx', mimeType: 'application/octet-stream' } }
    return undefined
  }
  const pdf = JSON.parse(await s.run('drive_read', { id: 'pdf' })) as { text: string; kind: string }
  assert.equal(pdf.kind, 'pdf')
  assert.match(pdf.text, /\S/)
  assert.match((JSON.parse(await s.run('drive_read', { id: 'dx' })) as { text: string }).text, /\S/)
  s.cleanup()
})

test('attachment and Drive downloads have no size gate (a 33 MB file reaches type detection); a hostile attachmentId is refused', async () => {
  const s = mk()
  await signIn(s)
  const big = Buffer.alloc(33 * 1_048_576, 65) // over the old 32 MB PDF cap
  handler = (r) => {
    if (r.url.pathname.endsWith('/attachments/BIG')) return { json: { data: big.toString('base64url') } }
    if (r.url.pathname === '/drive/v3/files/nosize') return r.url.searchParams.get('alt') === 'media' ? { bytes: big } : { json: { id: 'nosize', name: 'x.pdf', mimeType: 'application/pdf' } }
    return undefined
  }
  await assert.rejects(s.run('gmail_attachment', { id: 'mm', attachmentId: 'BIG', filename: 'a.pdf' }), /isn't a real pdf/)
  await assert.rejects(s.run('drive_read', { id: 'nosize' }), /isn't a real pdf/)
  await assert.rejects(s.run('gmail_attachment', { id: 'mm', attachmentId: 'a b\n', filename: 'a.pdf' }), /not valid/)
  s.cleanup()
})

test('gmail_attachment stores the file as a gmail-sourced attachment: id returned, attachment_read taints, images allowed', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => {
    if (r.url.pathname.endsWith('/attachments/A1')) return { json: { data: fix('hello.pdf').toString('base64url') } }
    if (r.url.pathname.endsWith('/attachments/IMG')) return { json: { data: fix('receipt.png').toString('base64url') } }
    if (r.url.pathname.endsWith('/attachments/SC')) return { json: { data: fix('scanned.pdf').toString('base64url') } }
    return undefined
  }
  const agent = s.main
  assert.equal(hasAttachments(s.ctx, agent), false)
  const pdf = JSON.parse(await s.run('gmail_attachment', { id: 'mm', attachmentId: 'A1', filename: 'hello.pdf' })) as { id: string; text: string; pages: number }
  assert.equal(pdf.pages, 2)
  assert.match(pdf.text, /\S/)
  assert.equal(attachments(s.ctx).get(pdf.id)?.source, 'gmail')
  assert.equal(attachments(s.ctx).get(pdf.id)?.agentId, agent.id)
  assert.equal(hasAttachments(s.ctx, agent), true)
  const tc = s.toolCtx()
  await s.ctx.plugins.get('files')!.tools.find((t) => t.name === 'attachment_read')!.run({ id: pdf.id, page: 1 }, tc)
  assert.equal(tc.turn.tainted, true)
  assert.ok(tc.turn.sources.has('gmail'))
  const img = JSON.parse(await s.run('gmail_attachment', { id: 'mm', attachmentId: 'IMG', filename: 'receipt.png' })) as { id: string; kind: string; note: string }
  assert.equal(img.kind, 'image')
  assert.match(img.note, new RegExp(`attachment_read \\{id: "${img.id}", image: true\\}`))
  const scan = JSON.parse(await s.run('gmail_attachment', { id: 'mm', attachmentId: 'SC', filename: 'scan.pdf' })) as { note: string }
  assert.match(scan.note, /pages: "1-4", image: true/)
  s.cleanup()
})

test('calendar_events says which calendars it could not read and when the list was cut', async () => {
  const s = mk()
  await signIn(s)
  const ev = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, summary: `E${i}`, start: { dateTime: `2026-10-21T${String(i % 24).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00Z` }, end: { dateTime: '2026-10-22T00:00:00Z' } }))
  const list = { items: [{ id: 'primary', primary: true, summary: 'Home', selected: true }, { id: 'work', summary: 'Work', selected: true }] }
  handler = (r) => {
    if (r.url.pathname.endsWith('/calendarList')) return { json: list }
    if (r.url.pathname.endsWith('/calendars/work/events')) return { status: 500, json: { error: { message: 'boom' } } }
    if (r.url.pathname.endsWith('/events')) return { json: { items: ev(3) } }
    return undefined
  }
  const a = JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' }))
  assert.deepEqual(a.unreadable, ['Work'])
  assert.equal(a.events.length, 3)
  handler = (r) => {
    if (r.url.pathname.endsWith('/calendarList')) return { json: list }
    if (r.url.pathname.endsWith('/events')) return { json: { items: ev(50), nextPageToken: 'more' } }
    return undefined
  }
  const b = JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' }))
  assert.equal(b.events.length, 50)
  assert.match(b.truncated, /more events exist/)
  handler = (r) => (r.url.pathname.endsWith('/calendarList') ? { json: list } : r.url.pathname.endsWith('/events') ? { json: { items: ev(2) } } : undefined)
  assert.ok(Array.isArray(JSON.parse(await s.run('calendar_events', { from: '2026-10-21', to: '2026-10-22' })))) // nothing to flag: the plain list as before
  s.cleanup()
})

test('tasks_list and gmail_search say when Google has more than they returned', async () => {
  const s = mk()
  await signIn(s)
  handler = (r) => (r.url.pathname.endsWith('/tasks') ? { json: { items: [{ id: 't1', title: 'one', status: 'needsAction' }], nextPageToken: 'x' } } : undefined)
  const t = JSON.parse(await s.run('tasks_list', {}))
  assert.equal(t.tasks.length, 1)
  assert.match(t.truncated, /more tasks exist/)
  handler = (r) => (r.url.pathname.endsWith('/messages') ? { json: { messages: [], nextPageToken: 'x' } } : undefined)
  assert.match(JSON.parse(await s.run('gmail_search', { query: 'a' })).truncated, /more messages match/)
  handler = (r) => (r.url.pathname.endsWith('/messages') ? { json: { messages: [] } } : undefined)
  assert.deepEqual(JSON.parse(await s.run('gmail_search', { query: 'a' })), [])
  s.cleanup()
})
