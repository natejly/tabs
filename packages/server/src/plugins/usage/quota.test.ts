import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { parseResetCredits } from '../codex-cli/credits.js'
import { claudeCredits, consumeClaudeCredit, creditRequestId, readClaudeAuth, redeem, ResetError } from './credits.js'
import { limitsReport } from './limits.js'
import { consumeHubCredit, managementUrl, parseHttpQuota, readHub, SourceError } from './quota.js'
import { addSource, deps, forgetSources, listSources, sourceAccounts } from './sources.js'
import { makeCtx } from '../../testutil.js'

const NOW = Date.parse('2026-12-01T00:00:00Z')
const quota = { version: 1, accounts: [{ id: 'main', label: 'My plan', providerInstanceId: 'codex:work', windows: [{ id: 'monthly', kind: 'monthly', label: 'Monthly', usedPercent: 42, resetsAt: '2026-12-31T00:00:00Z' }] }] }

test('HTTP quota format: windows map to bars, anything off the format fails the whole answer', () => {
  const [a] = parseHttpQuota(quota)
  assert.deepEqual([a!.id, a!.instance, a!.windows[0]!.kind, a!.windows[0]!.percent, a!.windows[0]!.resetsAt], ['main', 'codex:work', 'monthly', 42, Date.parse('2026-12-31T00:00:00Z')])
  for (const bad of [{ ...quota, version: 2 }, { version: 1 }, { version: 1, accounts: [{ id: 'a', label: 'b', windows: [{ id: 'w', kind: 'daily', label: 'x', usedPercent: 1 }] }] }, { version: 1, accounts: [{ id: 'a', label: 'b', windows: [{ id: 'w', kind: 'weekly', label: 'x', usedPercent: 101 }] }] }]) assert.throws(() => parseHttpQuota(bad), SourceError)
})

test('an HTTP source on a fake server: bearer sent, sealed at rest, nothing fetched while the setting is off, bound to an engine account', async () => {
  const seen: (string | undefined)[] = []
  const srv = http.createServer((req, res) => { seen.push(req.headers.authorization); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(quota)) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/quota?secret=1`
  try {
    const { ctx } = makeCtx({ async stream() { throw new Error('no') }, async review() { return { verdict: 'allow', reason: '' } as never } } as never)
    forgetSources()
    addSource(ctx, { kind: 'http', label: 'Mine', url, key: 'tok-123', profile: 'claude-code:abc' })
    assert.deepEqual(await sourceAccounts(ctx), { accounts: [], notices: [] }); assert.equal(seen.length, 0) // off by default
    const raw = JSON.stringify(ctx.db.prepare('SELECT data FROM usage_sources').all())
    assert.ok(!raw.includes('tok-123'), 'the token is sealed')
    ctx.settings.put({ usageSources: { enabled: true } }, 'owner')
    const { accounts } = await sourceAccounts(ctx)
    assert.equal(seen[0], 'Bearer tok-123')
    assert.deepEqual([accounts[0]!.provider, accounts[0]!.account, accounts[0]!.profile, accounts[0]!.unverified, accounts[0]!.source?.label], ['http', 'My plan', 'claude-code:abc', true, 'Mine'])
    assert.ok(!listSources(ctx)[0]!.url.includes('secret'), 'the listed address has no query')
    assert.equal((await limitsReport(ctx)).accounts.some((a) => a.provider === 'http'), true)
  } finally { srv.close() }
})

test('a failing source keeps its last reading, marked old', async () => {
  const { ctx } = makeCtx({ async stream() { throw new Error('no') }, async review() { return { verdict: 'allow', reason: '' } as never } } as never)
  forgetSources(); ctx.settings.put({ usageSources: { enabled: true } }, 'owner')
  const real = deps.fetch
  let up = true
  deps.fetch = (async () => (up ? new Response(JSON.stringify(quota)) : new Response('no', { status: 503 }))) as typeof fetch
  try {
    addSource(ctx, { kind: 'http', label: '', url: 'http://x.test/q' })
    assert.equal((await sourceAccounts(ctx)).accounts[0]!.stale, undefined)
    up = false
    const r = await sourceAccounts(ctx, true)
    assert.match(r.accounts[0]!.stale!, /HTTP 503/); assert.equal(r.accounts[0]!.windows.length, 1)
  } finally { deps.fetch = real }
})

/** A fake CLIProxyAPI hub: management auth-files + api-call proxying to a Codex usage and credits answer. */
function fakeHub(log: string[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input)); const body = init?.body ? JSON.parse(String(init.body)) : undefined
    log.push(`${init?.method} ${u.pathname}${body?.url ? ` -> ${body.url}` : ''}`)
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer mk')
    const ok = (b: unknown) => new Response(JSON.stringify(b))
    if (u.pathname.endsWith('/auth-files')) return ok({ files: [{ id: 'c1', auth_index: '0', provider: 'codex', email: 'a@b.test', id_token: { chatgpt_account_id: 'w1' } }, { id: 'g', auth_index: '1', provider: 'gemini' }] })
    if (u.pathname.endsWith('/reset-quota')) return ok({ ok: true })
    const call = (b: unknown) => ok({ status_code: 200, body: JSON.stringify(b) })
    if (body.url.endsWith('/usage')) return call({ plan_type: 'plus', rate_limit: { primary_window: { used_percent: 30, limit_window_seconds: 18000, reset_at: NOW / 1000 + 3600 } } })
    if (body.url.endsWith('/consume')) return call({ code: 'reset' })
    return call({ credits: [{ id: 'cr1', status: 'available', reset_type: 'codex_rate_limits', expires_at: '2027-01-01T00:00:00Z' }, { id: 'old', status: 'available', reset_type: 'codex_rate_limits', expires_at: '2026-01-01T00:00:00Z' }] })
  }) as typeof fetch
}

test('a hub pools its Codex accounts with credits, lists logins it cannot read, redeems with a stable request id', async () => {
  const log: string[] = []
  const hub = { url: 'http://hub.test/management.html', key: 'mk' }
  assert.equal(managementUrl(hub.url, 'auth-files'), 'http://hub.test/v0/management/auth-files')
  const r = await readHub(fakeHub(log), hub, NOW)
  assert.deepEqual(r.unread, ['gemini'])
  const a = r.accounts[0]!
  assert.deepEqual([a.provider, a.email, a.plan, a.windows[0]!.percent, a.credits?.availableCount, a.credits?.nextCreditId], ['codex', 'a@b.test', 'plus', 30, 1, 'cr1'])
  const id = creditRequestId('c1', 'cr1')
  assert.equal(id, creditRequestId('c1', 'cr1')); assert.notEqual(id, creditRequestId('c1', 'cr2')); assert.match(id, /^[0-9a-f-]{36}$/)
  const out = await consumeHubCredit(fakeHub(log), hub, 'c1', 'cr1', id)
  assert.equal(out.outcome, 'reset'); assert.equal(out.warning, undefined)
  assert.ok(log.some((l) => l.includes('/reset-quota')), 'the hub cooldown is cleared after a reset')
})

test('Claude reset credits: grants group by what they refill, expired and paused ones drop, credentials are unavailable on macOS', async () => {
  const block = { eligible: true, next_grant_id: 'g1', grants: [
    { id: 'g1', resets_left: 2, usable_now: true, type: 'weekly', ends_at: '2027-01-01T00:00:00Z' },
    { id: 'g2', resets_left: 1, usable_now: true, clears: ['five_hour'] },
    { id: 'g3', resets_left: 1, usable_now: true, gives_back_weekly: true },
    { id: 'g4', resets_left: 1, usable_now: true, paused: true },
    { id: 'g5', resets_left: 1, usable_now: true, ends_at: '2020-01-01T00:00:00Z' },
  ] }
  const c = claudeCredits(block, NOW)!
  assert.equal(c.availableCount, 4); assert.equal(c.nextCreditId, 'g1')
  assert.deepEqual(c.options!.map((o) => [o.label, o.availableCount]), [['5-hour reset', 1], ['Weekly reset', 2], ['Fable reset', 1]])
  assert.equal(claudeCredits({ eligible: false }, NOW), undefined)
  assert.match(readClaudeAuth(undefined, 'darwin').why!, /Keychain/)
  const send = (result: string) => (async () => new Response(JSON.stringify({ result }))) as typeof fetch
  const auth = { token: 't', org: 'o' }
  const map = { reset: 'reset', not_limited: 'nothingToReset', already_used: 'alreadyRedeemed', ineligible: 'noCredit' }
  for (const [k, v] of Object.entries(map)) assert.equal(await consumeClaudeCredit(send(k), auth, '1', 'g1', 'req1'), v)
  await assert.rejects(consumeClaudeCredit(send('cooldown'), auth, '1', 'g1', 'req1'), (e: ResetError) => e.settled)
  await assert.rejects(consumeClaudeCredit(send('unavailable'), auth, '1', 'g1', 'req1'), (e: ResetError) => !e.settled)
  await assert.rejects(consumeClaudeCredit(send('reset'), auth, '1', 'bad id!', 'req1'), ResetError)
})

test('a redemption that did not settle retries with the same key; a settled one starts fresh; two at once run one after the other', async () => {
  const keys: string[] = []
  const flaky = async (k: string) => { keys.push(k); if (keys.length === 1) throw new Error('timeout'); return 'reset' }
  await assert.rejects(redeem('acct', flaky))
  await redeem('acct', flaky)
  assert.equal(keys[0], keys[1])
  await redeem('acct', async (k) => { keys.push(k); return 'x' })
  assert.notEqual(keys[2], keys[0])
  let live = 0, max = 0
  const slow = async () => { live++; max = Math.max(max, live); await new Promise((r) => setTimeout(r, 10)); live--; return 1 }
  await Promise.all([redeem('b', slow), redeem('b', slow)])
  assert.equal(max, 1)
})

test('Codex reset credits come from the rate-limits reply', () => {
  assert.deepEqual(parseResetCredits({ rateLimitResetCredits: { availableCount: 2, credits: [{ status: 'available', expiresAt: 100 }, { status: 'used', expiresAt: 50 }] } }), { availableCount: 2, nextExpiresAt: 100_000 })
  assert.equal(parseResetCredits({ rateLimits: {} }), undefined)
})
