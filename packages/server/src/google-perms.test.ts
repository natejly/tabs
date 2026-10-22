import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from './http.js'
import google from './plugins/google/index.js'
import { accounts, FULL_PERMS, g, LEGACY_SCOPES, net, type Perms, READ_PERMS, scopesFor, sealRefresh } from './plugins/google/client.js'
import { prefs } from './plugins/google/accounts.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { ToolCtx } from './tools/types.js'

// A fake Google: auth code 'a' -> person sa (a@x.com) with the scope the test sets in `tokenScope`; everything else answers {}.
let tokenScope: string | undefined
const real = net.fetch
beforeEach(() => {
  tokenScope = 'openid https://www.googleapis.com/auth/gmail.readonly'
  process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'cs'
  net.fetch = async (input, init) => {
    const url = new URL(String(input))
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } })
    if (url.pathname === '/token') {
      const form = Object.fromEntries(new URLSearchParams(String(init?.body)))
      return form.grant_type === 'refresh_token' ? json({ access_token: `acc-of-${form.refresh_token}`, expires_in: 3600 }) : json({ access_token: 'acc-a', refresh_token: 'ref-a', expires_in: 3600, scope: tokenScope })
    }
    if (url.host === 'openidconnect.googleapis.com') return json({ sub: 'sa', email: 'a@x.com' })
    return json({})
  }
})
afterEach(() => { net.fetch = real })

const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'google'] })
  const toolCtx = (extra: Partial<ToolCtx> = {}): ToolCtx => ({
    ctx: m.ctx, t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId },
    signal: new AbortController().signal, toolUseId: 't', toolEntryId: '', authorizedBy: 'standing', widget: () => '', tail() {}, source: 'user', isChild: false,
    turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' }, ...extra,
  })
  const tool = (n: string) => google.tools.find((t) => t.name === n)!
  const run = (n: string, i: Record<string, unknown>, extra: Partial<ToolCtx> = {}) => tool(n).run(i, toolCtx(extra))
  const req = (method: string, p: string, body?: unknown) => app.request(p, { method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const put = (id: string, perms?: Perms, extra: object = {}) =>
    accounts(m.ctx).put({ id, email: `${id}@x.com`, color: 'blue', refresh: sealRefresh(m.ctx, `ref-${id}`), connectedAt: 1, ...(perms ? { perms } : {}), ...extra })
  return { ...m, app, main, tool, run, req, put, toolCtx }
}
const P = (gmail: Perms['gmail'], calendar: Perms['calendar'] = 'full', drive: Perms['drive'] = 'full'): Perms => ({ gmail, calendar, drive })
const FULL_SCOPES = [...LEGACY_SCOPES]

test('gate: each level allows and refuses the right tools', async () => {
  const s = mk()
  const cases: [string, Perms, Record<string, unknown>, RegExp | null][] = [
    ['gmail_search', P('off'), { query: 'x' }, /allows Off for Gmail; the owner can change it in Apps → Google Workspace/],
    ['gmail_search', P('read'), { query: 'x' }, null],
    ['gmail_modify', P('read'), { ids: ['m'], archive: true }, /allows Read for Gmail/],
    ['gmail_modify', P('draft'), { ids: ['m'], archive: true }, null],
    ['gmail_send', P('draft'), { to: 'q@x.com', subject: 's', body: 'b' }, /allows Read\+draft for Gmail/],
    ['calendar_delete', P('full', 'read'), { id: 'e' }, /allows Read for Calendar/],
    ['calendar_delete', P('full', 'full'), { id: 'e' }, null],
    ['tasks_create', P('full', 'read'), { title: 't' }, /allows Read for Calendar/],
    ['drive_search', P('full', 'full', 'off'), { query: 'x' }, /allows Off for Drive/],
    ['docs_create', P('full', 'full', 'read'), { title: 't', text: 'x' }, /allows Read for Drive/],
  ]
  for (const [name, perms, input, err] of cases) {
    s.put('a', perms, { granted: FULL_SCOPES })
    const r = s.run(name, { ...input, account: 'a' })
    if (err) await assert.rejects(r, err, `${name} ${JSON.stringify(perms)}`)
    else await r
  }
  s.cleanup()
})

test('gate: legacy rows without perms keep Full; missing grant gives the grant-access error', async () => {
  const s = mk()
  s.put('a')
  await s.run('gmail_search', { query: 'x' })
  s.put('a', FULL_PERMS, { granted: ['openid'] })
  await assert.rejects(s.run('gmail_search', { query: 'x' }), /has not been granted Read access to Gmail in Google yet.*grant access in Apps/)
  s.put('a', P('read'), { granted: ['https://www.googleapis.com/auth/gmail.readonly'] })
  await s.run('gmail_search', { query: 'x' })
  s.put('a', P('draft'), { granted: ['https://www.googleapis.com/auth/gmail.readonly'] })
  await assert.rejects(s.run('gmail_modify', { ids: ['m'], archive: true }), /not been granted/)
  s.cleanup()
})

test('gate: account "all" skips accounts below Read and reports them; trusted click and From-override are gated; summary refuses too', async () => {
  const s = mk()
  s.put('a', P('read'), { granted: FULL_SCOPES }); s.put('b', P('off'), { granted: FULL_SCOPES })
  const rows = JSON.parse(await s.run('gmail_search', { query: 'x', account: 'all' })) as { rows: unknown[]; errors: { account: string; error: string }[] }
  assert.deepEqual(rows.errors.map((e) => e.account), ['b@x.com'])
  assert.match(rows.errors[0]!.error, /allows Off for Gmail/)
  s.put('a', P('full'), { granted: FULL_SCOPES })
  await assert.rejects(s.run('gmail_modify', { ids: ['m'], archive: true }, { trusted: { account: 'b' } }), /b@x.com allows Off for Gmail/)
  s.put('b', P('read'), { granted: FULL_SCOPES })
  await assert.rejects(s.run('gmail_send', { to: 'q@x.com', subject: 's', body: 'b', account: 'b@x.com' }, { trusted: { edited: ['account'] } }), /allows Read for Gmail/)
  s.put('a', P('full', 'read'), { granted: FULL_SCOPES })
  assert.throws(() => s.tool('calendar_delete').summary({ id: 'e', account: 'a@x.com' }, { ctx: s.ctx, agent: s.main } as never), /allows Read for Calendar/)
  s.cleanup()
})

test('destructive: calendar_delete always, gmail_modify only when adding TRASH or SPAM', () => {
  const s = mk()
  assert.equal(s.tool('calendar_delete').destructive?.({ id: 'e' }), true)
  const d = s.tool('gmail_modify').destructive!
  assert.deepEqual([d({ ids: ['m'], add: ['TRASH'] }), d({ ids: ['m'], add: ['spam'] }), d({ ids: ['m'], add: ['STARRED'], archive: true }), d({ ids: ['m'] })], [true, true, false, false])
  s.cleanup()
})

test('g() backstop: refuses an Off service per host and a send below Full; leaves other accounts and services alone', async () => {
  const s = mk()
  s.put('a', P('off', 'off', 'off')); s.put('b', P('draft', 'full', 'read'))
  for (const u of ['https://gmail.googleapis.com/gmail/v1/users/me/profile', 'https://www.googleapis.com/calendar/v3/users/me/calendarList', 'https://tasks.googleapis.com/tasks/v1/lists/x/tasks', 'https://www.googleapis.com/drive/v3/files', 'https://docs.googleapis.com/v1/documents/x', 'https://sheets.googleapis.com/v4/spreadsheets/x'])
    await assert.rejects(g(s.ctx, u, {}, 'a'), /allows Off/, u)
  await assert.rejects(g(s.ctx, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { body: {} }, 'b'), /allows Read\+draft for Gmail/)
  await g(s.ctx, 'https://gmail.googleapis.com/gmail/v1/users/me/drafts', { body: {} }, 'b')
  await g(s.ctx, 'https://www.googleapis.com/calendar/v3/users/me/calendarList', {}, 'b')
  s.put('c', P('full')); await g(s.ctx, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { body: {} }, 'c')
  s.cleanup()
})

test('migration: legacy rows get Full/Full/Full and the legacy scopes, idempotently', () => {
  const s = mk()
  accounts(s.ctx).put({ id: 'main', email: 'me@x.com', refresh: 'v1:x', connectedAt: 1 } as never)
  google.migrate!(s.ctx); google.migrate!(s.ctx)
  const a = accounts(s.ctx).list()
  assert.equal(a.length, 1)
  assert.deepEqual([a[0]!.perms, a[0]!.granted], [FULL_PERMS, LEGACY_SCOPES])
  accounts(s.ctx).put({ ...a[0]!, perms: READ_PERMS })
  google.migrate!(s.ctx)
  assert.deepEqual(accounts(s.ctx).get('main')!.perms, READ_PERMS)
  s.cleanup()
})

test('scopesFor and sign-in: start sends the scopes plus include_granted_scopes; new accounts are Read; signing in again keeps perms and refreshes granted', async () => {
  const s = mk()
  assert.deepEqual(scopesFor(READ_PERMS), ['openid', 'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/tasks.readonly', 'https://www.googleapis.com/auth/drive.readonly'])
  assert.deepEqual(new Set(scopesFor(FULL_PERMS)), new Set(LEGACY_SCOPES))
  assert.ok(scopesFor(P('draft', 'off', 'off')).includes('https://www.googleapis.com/auth/gmail.modify'))
  const start = async (accountId?: string) => {
    const r = (await (await s.req('POST', '/api/apps/google/connect', { step: 'start', redirectUri: 'http://127.0.0.1:5555/callback', ...(accountId ? { accountId } : {}) })).json()) as { url: string }
    return new URL(r.url)
  }
  let u = await start()
  assert.equal(u.searchParams.get('include_granted_scopes'), 'true')
  assert.equal(u.searchParams.get('scope'), scopesFor(READ_PERMS).join(' '))
  const finish = (url: URL) => s.req('POST', '/api/apps/google/connect', { step: 'finish', code: 'a', state: url.searchParams.get('state') })
  assert.equal((await finish(u)).status, 200)
  let a = accounts(s.ctx).get('sa')!
  assert.deepEqual([a.perms, a.granted], [READ_PERMS, ['openid', 'https://www.googleapis.com/auth/gmail.readonly']])
  assert.equal(((await (await s.req('GET', '/api/apps/google/accounts')).json()) as any[])[0].needsGrant, true) // Read for Calendar and Drive was never granted in this fake
  accounts(s.ctx).put({ ...a, perms: P('draft', 'off', 'off') })
  u = await start('sa') // re-sign-in requests this account's saved levels
  assert.equal(u.searchParams.get('scope'), scopesFor(P('draft', 'off', 'off')).join(' '))
  tokenScope = 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.modify'
  await finish(u)
  a = accounts(s.ctx).get('sa')!
  assert.deepEqual([a.perms, a.granted!.includes('https://www.googleapis.com/auth/gmail.modify')], [P('draft', 'off', 'off'), true])
  assert.equal(((await (await s.req('GET', '/api/apps/google/accounts')).json()) as any[])[0].needsGrant, false)
  s.cleanup()
})

test('PATCH perms is partial and validated per service; context block lists levels', async () => {
  const s = mk()
  s.put('a', P('full'), { granted: FULL_SCOPES })
  const r = await s.req('PATCH', '/api/apps/google/accounts/a', { perms: { gmail: 'draft', drive: 'read' } })
  const j = (await r.json()) as any
  assert.deepEqual([r.status, j.perms, j.needsGrant], [200, P('draft', 'full', 'read'), false])
  assert.equal((await s.req('PATCH', '/api/apps/google/accounts/a', { perms: { calendar: 'draft' } })).status, 400)
  assert.equal((await s.req('PATCH', '/api/apps/google/accounts/a', { perms: { drive: 'draft' } })).status, 400)
  assert.equal((await s.req('PATCH', '/api/apps/google/accounts/a', { perms: { contacts: 'read' } })).status, 400)
  assert.equal(accounts(s.ctx).get('a')!.perms!.gmail, 'draft')
  assert.match(String(google.context!(s.ctx, s.main, () => true)), /- a@x\.com \(Gmail: read\+draft, Calendar: full, Drive: read\)/)
  s.cleanup()
})

test('bots route: listed null stays null, unlisted null becomes all-but-this, default cleared, unknown bot rejected', async () => {
  const s = mk()
  s.put('a'); s.put('b')
  const bot2 = s.ctx.agents.create({ name: 'Two', emoji: '🤖' })
  const bot3 = s.ctx.agents.create({ name: 'Three', emoji: '🤖' })
  prefs(s.ctx).put({ id: s.main.id, agentId: s.main.id, allowed: ['a', 'b'], default: 'a' })
  prefs(s.ctx).put({ id: bot3.id, agentId: bot3.id, allowed: ['b'], default: null })
  const r = await s.req('PUT', '/api/apps/google/accounts/a/bots', { bots: [bot3.id] })
  assert.equal(r.status, 200)
  const get = (id: string) => prefs(s.ctx).get(id)
  assert.deepEqual([get(s.main.id)!.allowed, get(s.main.id)!.default], [['b'], null]) // lost its default
  assert.deepEqual(get(bot2.id)!.allowed, ['b']) // was null: all but a
  assert.deepEqual(get(bot3.id)!.allowed, ['b', 'a']) // listed: added
  await s.req('PUT', '/api/apps/google/accounts/b/bots', { bots: [bot2.id, bot3.id] })
  assert.deepEqual(get(bot2.id)!.allowed, ['b']) // listed and already there: unchanged
  prefs(s.ctx).del(bot2.id)
  await s.req('PUT', '/api/apps/google/accounts/a/bots', { bots: [bot2.id] })
  assert.equal(prefs(s.ctx).get(bot2.id)?.allowed ?? null, null) // listed with allowed null: stays null
  assert.equal((await s.req('PUT', '/api/apps/google/accounts/a/bots', { bots: ['nope'] })).status, 400)
  assert.equal((await s.req('PUT', '/api/apps/google/accounts/zz/bots', { bots: [] })).status, 404)
  s.cleanup()
})
