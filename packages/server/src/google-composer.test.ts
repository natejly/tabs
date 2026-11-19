import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { createApp } from './http.js'
import { accounts, FULL_PERMS, LEGACY_SCOPES, net, sealRefresh } from './plugins/google/client.js'
import { drafts, safeUrl } from './plugins/google/widgets.js'
import { HOLD_MS, outbox, sweep } from './plugins/google/outbox.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import { widgetPoster } from './toolpipeline.js'
import type { ToolCtx } from './tools/types.js'

type Req = { url: URL; method: string; body: any; auth: string }
let calls: Req[] = []
let handler: (r: Req) => { status?: number; json?: unknown } | undefined = () => undefined
let sendDelay = 0
const realFetch = net.fetch
const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }

beforeEach(() => {
  calls = []; handler = () => undefined; sendDelay = 0
  process.env.GOOGLE_CLIENT_ID = 'cid'
  process.env.GOOGLE_CLIENT_SECRET = 'csecret'
  net.fetch = async (input, init) => {
    const url = new URL(String(input))
    const raw = typeof init?.body === 'string' ? init.body : ''
    const ct = (init?.headers as Record<string, string> | undefined)?.['content-type'] ?? ''
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization ?? ''
    const body = ct.includes('json') ? JSON.parse(raw) : ct.includes('x-www-form') ? Object.fromEntries(new URLSearchParams(raw)) : undefined
    const req: Req = { url, method: init?.method ?? 'GET', body, auth }
    calls.push(req)
    if (url.pathname.endsWith('/messages/send') && sendDelay) await new Promise((r) => setTimeout(r, sendDelay))
    let r = handler(req)
    if (!r && url.href.startsWith('https://oauth2.googleapis.com/token')) r = { json: { access_token: `tok-${body.refresh_token ?? 'x'}`, expires_in: 3600, refresh_token: 'r' } }
    if (!r && url.host === 'openidconnect.googleapis.com') r = { json: { email: 'me@example.com' } }
    if (!r && url.pathname.endsWith('/messages/send')) r = { json: { id: 'sent1', threadId: 'th1' } }
    r ??= { status: 404, json: { error: { message: `unhandled ${req.method} ${url.href}` } } }
    const status = r.status ?? 200
    return new Response(status === 204 ? null : JSON.stringify(r.json ?? {}), { status, headers: { 'content-type': 'application/json' } })
  }
})
afterEach(() => { net.fetch = realFetch })

async function mk() {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'google'] })
  const req = (method: string, p: string, body?: unknown) => app.request(p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) })
  const post = (p: string, body?: unknown) => req('POST', p, body ?? {})
  const start = (await (await post('/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/callback' })).json()) as { url: string }
  await post('/api/apps/google/connect', { step: 'finish', code: 'c', state: new URL(start.url).searchParams.get('state') })
  for (const a of accounts(m.ctx).list()) accounts(m.ctx).put({ ...a, perms: FULL_PERMS, granted: LEGACY_SCOPES }) // a new account is Read; these tests exercise every tool
  const t = { agent: m.ctx.agents.get(main.id)!, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }
  const run = (name: string, input: Record<string, unknown>) => {
    const turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    const c: ToolCtx = { ctx: m.ctx, t, signal: new AbortController().signal, toolUseId: 'tu', toolEntryId: '', authorizedBy: 'standing', tail() {}, source: 'user', isChild: false, turn, widget: widgetPoster(m.ctx, 'google', t, turn, 'tu') }
    return m.ctx.plugins.get('google')!.tools.find((x) => x.name === name)!.run(input, c)
  }
  const cards = (type?: string): Entry[] => m.ctx.tx.page(main.id).filter((e) => e.body.kind === 'widget' && (!type || e.body.type === type))
  const act = (e: Entry, action: string, input?: unknown) => post(`/api/widgets/${e.entryId}/action`, { action, input })
  const outboxEntries = () => m.ctx.tx.page(main.id).filter((e): e is Entry => e.body.kind === 'outbox')
  const ob = () => outboxEntries().map((e) => e.body as any)
  const acct = () => accounts(m.ctx).list()[0]!
  return { ...m, app, main, req, post, run, cards, act, outboxEntries, ob, acct }
}
const sends = () => calls.filter((c) => c.url.pathname.endsWith('/messages/send'))
const decode = (raw: string) => Buffer.from(raw, 'base64url').toString('utf8')

test('gmail_send / gmail_draft take cc and bcc; bad ones are refused; rows and cards carry them', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('/drafts') ? { json: { id: 'D1' } } : undefined)
  await s.run('gmail_draft', { to: 'a@x.com', cc: 'c@x.com, d@x.com', bcc: 'e@x.com', subject: 'Hi', body: 'Hello **you**' })
  const put = calls.find((c) => c.url.pathname.endsWith('/drafts'))!
  assert.match(decode(put.body.message.raw), /^To: a@x\.com\r\nCc: c@x\.com, d@x\.com\r\nBcc: e@x\.com\r\nSubject: Hi\r\n/)
  assert.deepEqual([drafts(s.ctx).get('D1')!.cc, drafts(s.ctx).get('D1')!.bcc], [['c@x.com', 'd@x.com'], ['e@x.com']])
  const d = (s.cards('google.draft')[0]!.body as any).data
  assert.deepEqual([d.cc, d.bcc], [['c@x.com', 'd@x.com'], ['e@x.com']])
  await assert.rejects(s.run('gmail_draft', { to: 'a@x.com', cc: 'nope', subject: 's', body: 'b' }), /"cc"/)
  await assert.rejects(s.run('gmail_send', { to: 'a@x.com', bcc: 'a@x.com\r\nBcc: z@x.com', subject: 's', body: 'b' }), /"bcc"/)
  await s.run('gmail_send', { to: 'a@x.com', cc: 'c@x.com', subject: 'S', body: 'B' })
  assert.deepEqual([outbox(s.ctx).list()[0]!.cc, outbox(s.ctx).list()[0]!.bcc], [['c@x.com'], undefined])
  const e = s.ob()[0]
  assert.deepEqual([e.to, e.cc, e.subject, e.preview, e.holdMs, e.from.email], [['a@x.com'], ['c@x.com'], 'S', 'B', 90_000, 'me@example.com'])
  s.cleanup()
})

test('reply drafts carry the quoted thread text (<= 4 KB) and attachment names; a failing fetch omits them', async () => {
  const s = await mk()
  const b64 = (x: string) => Buffer.from(x).toString('base64url')
  handler = (r) => {
    if (r.url.pathname.endsWith('/drafts')) return { json: { id: 'D1' } }
    if (r.url.pathname.includes('/threads/T1')) return { json: { messages: [{ id: 'old', payload: { mimeType: 'text/plain', body: { data: b64('old') } } }, { id: 'm2', payload: { mimeType: 'multipart/mixed', parts: [{ mimeType: 'text/plain', body: { data: b64('q'.repeat(5000)) } }, { mimeType: 'application/pdf', filename: 'plan.pdf', body: { attachmentId: 'a1', size: 1234 } }] } }] } }
    return undefined
  }
  await s.run('gmail_draft', { to: 'a@x.com', subject: 'Re: x', body: 'ok', threadId: 'T1' })
  const d = (s.cards('google.draft')[0]!.body as any).data
  assert.equal(d.quoted.length, 4096)
  assert.deepEqual(d.attachments, [{ name: 'plan.pdf', size: 1234 }])
  await s.run('gmail_draft', { to: 'a@x.com', subject: 'Re: y', body: 'ok', threadId: 'GONE' }) // 404 from the fake
  const d2 = (s.cards('google.draft')[1]!.body as any).data
  assert.ok(!('quoted' in d2) && !('attachments' in d2))
  s.cleanup()
})

test('draft save takes cc, bcc and a new From (any connected account): the draft moves mailbox', async () => {
  const s = await mk()
  accounts(s.ctx).put({ id: 'b', email: 'b@x.com', color: 'teal', refresh: sealRefresh(s.ctx, 'ref-b'), connectedAt: 1 })
  let n = 0
  handler = (r) => (r.url.pathname.endsWith('/drafts') && r.method === 'POST' ? { json: { id: `D${++n}` } } : r.url.pathname.includes('/drafts/') ? { json: {} } : undefined)
  await s.run('gmail_draft', { to: 'a@x.com', subject: 'Hi', body: 'v1', account: 'me@example.com' })
  const card = s.cards('google.draft')[0]!
  assert.equal((await s.act(card, 'save', { cc: 'c@x.com', bcc: 'bad' })).status, 400)
  assert.equal((await s.act(card, 'save', { account: 'nobody@x.com' })).status, 400)
  assert.equal((await s.act(card, 'save', { cc: 'c@x.com', bcc: 'e@x.com', body: 'v2' })).status, 200)
  const put = calls.filter((c) => c.method === 'PUT').at(-1)!
  assert.match(decode(put.body.message.raw), /^To: a@x\.com\r\nCc: c@x\.com\r\nBcc: e@x\.com\r\n/)
  assert.deepEqual([drafts(s.ctx).get('D1')!.cc, drafts(s.ctx).get('D1')!.bcc], [['c@x.com'], ['e@x.com']])
  assert.equal((await s.act(card, 'save', { account: 'b@x.com' })).status, 200)
  assert.equal(drafts(s.ctx).get('D1'), undefined)
  assert.equal(drafts(s.ctx).get('D2')!.accountId, 'b')
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.pathname.endsWith('/drafts/D1')))
  const data = (s.ctx.tx.get(card.entryId)!.body as any).data
  assert.deepEqual([data.draftId, data.account.email, data.cc], ['D2', 'b@x.com', ['c@x.com']])
  s.cleanup()
})

test('PATCH holdSeconds: only 0, 10, 30, 90; GET returns it (default 90)', async () => {
  const s = await mk()
  const id = s.acct().id
  assert.equal(((await (await s.req('GET', '/api/apps/google/accounts')).json()) as any[])[0].holdSeconds, 90)
  for (const bad of [45, '10', -1, null, 91]) assert.equal((await s.req('PATCH', `/api/apps/google/accounts/${id}`, { holdSeconds: bad })).status, 400, String(bad))
  const r = await s.req('PATCH', `/api/apps/google/accounts/${id}`, { holdSeconds: 10 })
  assert.equal(r.status, 200)
  assert.equal(((await r.json()) as any).holdSeconds, 10)
  assert.equal(((await (await s.req('GET', '/api/apps/google/accounts')).json()) as any[])[0].holdSeconds, 10)
  assert.equal((await s.req('PATCH', `/api/apps/google/accounts/${id}`, { label: 'Work' })).status, 200) // untouched
  assert.equal(s.acct().holdSeconds, 10)
  s.cleanup()
})

test('hold uses the From account setting; 0 sends at once and the card is born sent with a link', async () => {
  const s = await mk()
  accounts(s.ctx).put({ ...s.acct(), holdSeconds: 10 })
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  assert.equal(s.ob()[0].holdMs, 10_000)
  assert.ok(s.ob()[0].dueAt - Date.now() <= 10_000)
  assert.equal(sends().length, 0)

  accounts(s.ctx).put({ ...s.acct(), holdSeconds: 0 })
  const msg = await s.run('gmail_send', { to: 'a@x.com', cc: 'c@x.com', subject: 'Now', body: 'B' })
  assert.equal(msg, 'Sent')
  assert.equal(sends().length, 1)
  const e = s.ob().at(-1)
  assert.deepEqual([e.status, e.holdMs, e.subject], ['sent', 0, 'Now'])
  assert.equal(e.url, 'https://mail.google.com/mail/u/me@example.com/#sent/sent1')
  assert.ok(safeUrl(e.url))
  assert.equal(outbox(s.ctx).list().find((h) => h.subject === 'Now')!.status, 'sent')
  await sweep(s.ctx, Date.now() + HOLD_MS * 2) // the held 10 s one goes (stale?) but the sent one never resends
  assert.equal(sends().filter((c) => decode(c.body.raw).includes('Subject: Now')).length, 1)

  handler = (r) => (r.url.pathname.endsWith('/messages/send') ? { status: 500, json: { error: { message: 'boom' } } } : undefined)
  await assert.rejects(s.run('gmail_send', { to: 'a@x.com', subject: 'Bad', body: 'B' }), /not sent/)
  const f = s.ob().at(-1)
  assert.deepEqual([f.status, /boom/.test(f.error)], ['failed', true])
  s.cleanup()
})

test('a sent held message links to Gmail; send-now sends once and Undo is gone', async () => {
  const s = await mk()
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  const id = s.ob()[0].id
  const r = await s.post(`/api/apps/google/outbox/${id}/send-now`)
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { status: 'sent', url: 'https://mail.google.com/mail/u/me@example.com/#sent/sent1' })
  assert.equal(s.ob()[0].status, 'sent')
  assert.equal(s.ob()[0].url, 'https://mail.google.com/mail/u/me@example.com/#sent/sent1')
  assert.equal((await s.post(`/api/apps/google/outbox/${id}/cancel`)).status, 409)
  assert.equal((await s.post(`/api/apps/google/outbox/${id}/send-now`)).status, 409)
  assert.equal((await s.post(`/api/apps/google/outbox/nope/send-now`)).status, 404)
  await sweep(s.ctx, Date.now() + HOLD_MS + 1000)
  assert.equal(sends().length, 1)
  s.cleanup()
})

test('race: two concurrent send-now calls send exactly one message', async () => {
  const s = await mk()
  sendDelay = 30
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  const id = s.ob()[0].id
  const rs = await Promise.all([s.post(`/api/apps/google/outbox/${id}/send-now`), s.post(`/api/apps/google/outbox/${id}/send-now`), s.post(`/api/apps/google/outbox/${id}/send-now`)])
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409])
  assert.equal(sends().length, 1)
  s.cleanup()
})

test('race: send-now at the moment the sweep is due sends exactly once, either order', async () => {
  for (const sweepFirst of [true, false]) {
    calls = []
    const s = await mk()
    sendDelay = 30
    await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
    const id = s.ob()[0].id
    const due = outbox(s.ctx).get(id)!.dueAt
    const a = () => sweep(s.ctx, due + 10)
    const b = () => s.post(`/api/apps/google/outbox/${id}/send-now`)
    const [x, y] = sweepFirst ? [a(), b()] : [b(), a()]
    await Promise.all([x, y])
    assert.equal(sends().length, 1, sweepFirst ? 'sweep first' : 'send-now first')
    assert.equal(s.ob()[0].status, 'sent') // never marked "interrupted" by the sweep while the send-now was in flight
    s.cleanup()
  }
})

test('edit: cancels the send, returns composer data and a draft card; re-sending queues a fresh hold; 409 once sent', async () => {
  const s = await mk()
  handler = (r) => (r.url.pathname.endsWith('/drafts') ? { json: { id: 'D9' } } : undefined)
  await s.run('gmail_send', { to: 'a@x.com', cc: 'c@x.com', bcc: 'e@x.com', subject: 'S', body: 'B **b**', threadId: 'T1' })
  const old = outbox(s.ctx).list()[0]!
  const r = await s.post(`/api/apps/google/outbox/${old.id}/edit`)
  assert.equal(r.status, 200)
  const j = (await r.json()) as any
  assert.deepEqual([j.to, j.cc, j.bcc, j.subject, j.body, j.threadId, j.account.email, j.draftId], [['a@x.com'], ['c@x.com'], ['e@x.com'], 'S', 'B **b**', 'T1', 'me@example.com', 'D9'])
  assert.equal(s.ob()[0].status, 'cancelled')
  await sweep(s.ctx, old.dueAt + 1000)
  assert.equal(sends().length, 0)
  const card = s.cards('google.draft')[0]!
  assert.equal(card.entryId, j.entryId)
  assert.deepEqual([(card.body as any).data.cc, (card.body as any).data.bcc], [['c@x.com'], ['e@x.com']])
  assert.equal((await s.post(`/api/apps/google/outbox/${old.id}/edit`)).status, 409) // already cancelled
  assert.equal((await s.act(card, 'send')).status, 200)
  const fresh = outbox(s.ctx).list().find((h) => h.id !== old.id)!
  assert.equal(fresh.status, 'held')
  assert.ok(fresh.dueAt - Date.now() > 85_000)
  assert.deepEqual([fresh.cc, fresh.bcc], [['c@x.com'], ['e@x.com']])
  await sweep(s.ctx, fresh.dueAt + 1)
  assert.equal(sends().length, 1)
  assert.equal((await s.post(`/api/apps/google/outbox/${fresh.id}/edit`)).status, 409) // sent
  s.cleanup()
})

test('edit while the send is in flight is refused (409) and does not cancel it', async () => {
  const s = await mk()
  sendDelay = 40
  await s.run('gmail_send', { to: 'a@x.com', subject: 'S', body: 'B' })
  const id = s.ob()[0].id
  const now = s.post(`/api/apps/google/outbox/${id}/send-now`)
  await waitFor(() => outbox(s.ctx).get(id)!.status === 'sending')
  assert.equal((await s.post(`/api/apps/google/outbox/${id}/edit`)).status, 409)
  assert.equal((await now).status, 200)
  assert.equal(s.ob()[0].status, 'sent')
  s.cleanup()
})

test('owner edits From while approving gmail_send: any connected account works, the model alone is limited to its list', async () => {
  const m = makeCtx(new FakeClaude([[toolUse('u1', 'gmail_send', { to: 'a@x.com', subject: 'S', body: 'B', account: 'me@example.com' })], [text('done')]]))
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'google'] })
  const post = (p: string, body?: unknown) => app.request(p, { method: 'POST', headers: H, body: JSON.stringify(body ?? {}) })
  const start = (await (await post('/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/callback' })).json()) as { url: string }
  await post('/api/apps/google/connect', { step: 'finish', code: 'c', state: new URL(start.url).searchParams.get('state') })
  for (const a of accounts(m.ctx).list()) accounts(m.ctx).put({ ...a, perms: FULL_PERMS, granted: LEGACY_SCOPES }) // a new account is Read; these tests exercise every tool
  const first = accounts(m.ctx).list()[0]!
  accounts(m.ctx).put({ id: 'b', email: 'b@x.com', color: 'teal', refresh: sealRefresh(m.ctx, 'ref-b'), connectedAt: 1 })
  await app.request(`/api/apps/google/bots/${main.id}`, { method: 'PUT', headers: H, body: JSON.stringify({ allowed: [first.id], default: first.id }) })
  await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  await waitFor(() => m.ctx.tx.page(main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
  const ap = () => m.ctx.tx.page(main.id).find((e) => e.body.kind === 'approval')!.body as any
  assert.match(ap().summary, /From: me@example\.com/)
  const res = (b: object) => post(`/api/approvals/${ap().approvalId}/resolve`, { actionHash: ap().actionHash, ...b })
  const rv = ap().review
  assert.equal(rv.type, 'google.compose')
  assert.deepEqual([rv.data.kind, rv.data.from.email, rv.data.to, rv.data.subject], ['send', 'me@example.com', ['a@x.com'], 'S'])
  assert.deepEqual(rv.data.accounts.map((x: any) => x.email).sort(), ['b@x.com', 'me@example.com']) // From choices: every connected account, not just the Bot's
  assert.equal((await res({ resolution: 'allow-once', edits: { account: 'ghost@x.com' } })).status, 400)
  assert.equal((await res({ resolution: 'allow-once', edits: { to: 'nope' } })).status, 400) // an edit that makes an address invalid
  assert.equal((await res({ resolution: 'allow-once', edits: { cc: 'x' } })).status, 400)
  assert.equal((await res({ resolution: 'allow-once', edits: { threadId: 't9' } })).status, 400) // not an editable field
  assert.equal((await res({ resolution: 'allow-once', edits: { body: 'x'.repeat(20_001) } })).status, 400)
  assert.equal(ap().status, 'pending')
  assert.equal(outbox(m.ctx).list().length, 0)
  assert.equal((await res({ resolution: 'allow-once', edits: { account: 'b@x.com', cc: 'c@x.com', body: 'B2' } })).status, 200)
  await m.ctx.loop.idle(main.id)
  const h = outbox(m.ctx).list()[0]!
  assert.deepEqual([h.accountId, h.cc, h.body], ['b', ['c@x.com'], 'B2'])
  assert.deepEqual([...ap().edited].sort(), ['account', 'body', 'cc'])
  m.cleanup()
})
