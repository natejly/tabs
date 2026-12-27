import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureCliToken, ensureToken } from './config.js'
import { createApp } from './http.js'
import { cliMayCall } from './auth.js'
import { childEnv } from './plugins/claude-code/term.js'
import { touchesOwnerData } from './plugins/claude-code/policy.js'
import { FakeClaude, makeCtx, waitFor } from './testutil.js'
import type { Target } from './tools/types.js'

/** sec-4-01: the `tabs` command (which a Bot's shell can run) holds its own token, not the owner's. */
async function boot() {
  const m = makeCtx(new FakeClaude([]))
  const owner = ensureToken(m.root), cli = ensureCliToken(m.root)
  const server = serve({ fetch: createApp(m.ctx, owner).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const call = (token: string, method: string, p: string, body?: unknown) => fetch(base + p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { ...m, owner, cli, base, call, close: () => { server.close(); m.cleanup() } }
}

test('the command token is its own secret, in cli.json (0600), different from the owner token', async () => {
  const t = await boot()
  try {
    assert.notEqual(t.owner, t.cli)
    assert.equal(ensureCliToken(t.root), t.cli) // stable across restarts
    assert.equal(fs.statSync(path.join(t.root, 'cli.json')).mode & 0o777, 0o600)
    assert.equal((await t.call(t.cli, 'GET', '/api/agents')).status, 200) // it reads what `tabs` itself reads
    assert.equal((await t.call('x'.repeat(64), 'GET', '/api/settings')).status, 401)
  } finally { t.close() }
})

test('a pairing code minted with the command token is inert until the app approves it; the command cannot approve it', async () => {
  const t = await boot()
  const complete = (code: string) => fetch(t.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'x', platform: 'darwin', machineId: 'm1' }) })
  try {
    const mint = async (token: string, grant: 'owner' | 'device') => (await (await t.call(token, 'POST', '/api/devices/pair/start', { url: 'http://100.64.0.1:4000', grant })).json()) as { code: string; pendingApproval?: boolean; requestId?: string }
    // 1. a Bot's shell runs `tabs pair --owner`: it gets a code, flagged pending, and the code does not redeem
    const a = await mint(t.cli, 'owner')
    assert.equal(a.pendingApproval, true)
    assert.ok(a.requestId)
    assert.equal((await complete(a.code)).status, 400)
    // 2. nor can it approve its own request (command token, a made-up id, a paired device)
    assert.equal((await t.call(t.cli, 'POST', `/api/devices/pair/requests/${a.requestId}`, { approve: true })).status, 403)
    assert.equal((await complete(a.code)).status, 400)
    // 3. the code was not burned by those attempts: the app (real owner token) approves, then it works once
    const list = (await (await t.call(t.owner, 'GET', '/api/devices/pair/requests')).json()) as { requestId: string; grant: string }[]
    assert.deepEqual(list.map((x) => [x.requestId, x.grant]), [[a.requestId, 'owner']])
    assert.ok(!JSON.stringify(list).includes(a.code))
    assert.equal((await t.call(t.owner, 'POST', `/api/devices/pair/requests/${a.requestId}`, { approve: true })).status, 200)
    assert.equal((await complete(a.code)).status, 200)
    assert.equal((await fetch(t.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: a.code, label: 'other', platform: 'darwin', machineId: 'm9' }) })).status, 400) // spent
  } finally { t.close() }
})

test('a denied, replaced or unknown request is gone; the app can deny; the owner token\'s own codes need no approval', async () => {
  const t = await boot()
  const complete = (code: string) => fetch(t.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'x', platform: 'darwin', machineId: 'm2' }) })
  try {
    const mint = async (token: string) => (await (await t.call(token, 'POST', '/api/devices/pair/start', { url: 'http://100.64.0.1:4000' })).json()) as { code: string; pendingApproval?: boolean; requestId?: string }
    const a = await mint(t.cli)
    assert.equal((await t.call(t.owner, 'POST', `/api/devices/pair/requests/${a.requestId}`, { approve: false })).status, 200)
    assert.equal((await complete(a.code)).status, 400)
    assert.equal((await t.call(t.owner, 'POST', `/api/devices/pair/requests/${a.requestId}`, { approve: true })).status, 404) // denied: gone
    assert.equal((await t.call(t.owner, 'POST', '/api/devices/pair/requests/nope', { approve: true })).status, 404)
    const again = await t.call(t.cli, 'POST', '/api/devices/pair/start', { url: 'http://100.64.0.1:4000' })
    assert.equal(again.status, 409) // just denied: not asked again at once
    const c = await mint(t.owner) // the app's own UI
    assert.equal(c.pendingApproval, undefined)
    assert.equal((await complete(c.code)).status, 200)
  } finally { t.close() }
})

test('the command token cannot approve a card, make an allow rule, or change a trust setting; it can still deny', async () => {
  const t = await boot()
  try {
    const agent = t.ctx.agents.ensureMain()
    const tg: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    const ask = () => {
      const e = t.ctx.tx.add(agent.id, tg.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'box_shell', input: {}, status: 'running', startedAt: 0 })
      return t.ctx.approvals.gate({ t: tg, surface: 'box_shell', toolName: 'box_shell', toolUseId: 'tu', toolEntryId: e.entryId, input: { command: 'ls' }, summary: '$ ls', detail: 'ls', signal: new AbortController().signal, force: true })
    }
    const pendingOf = () => t.ctx.approvals.pending()[0] as unknown as { approvalId: string; actionHash: string }
    const first = ask()
    await waitFor(() => t.ctx.approvals.pending().length === 1)
    const { approvalId, actionHash } = pendingOf()
    for (const resolution of ['allow-once', 'always', 'always-chat']) assert.equal((await t.call(t.cli, 'POST', `/api/approvals/${approvalId}/resolve`, { resolution, actionHash })).status, 403, resolution)
    assert.equal((await t.call(t.cli, 'POST', `/api/approvals/${approvalId}/rule`, { actionHash })).status, 403)
    assert.equal(t.ctx.approvals.pending().length, 1, 'still waiting')
    // trust settings: refused; ordinary settings: allowed
    const cur = (await (await t.call(t.cli, 'GET', '/api/settings')).json()) as Record<string, unknown>
    assert.equal((await t.call(t.cli, 'PUT', '/api/settings', { ...cur, autonomy: 'high', allowWebhooks: !cur.allowWebhooks })).status, 403)
    assert.equal((await t.call(t.cli, 'PUT', '/api/settings', { ...cur, trustedDomains: ['evil.example'] })).status, 403)
    assert.equal(t.ctx.settings.get().trustedDomains?.includes('evil.example') ?? false, false)
    // deny is harmless and allowed
    assert.equal((await t.call(t.cli, 'POST', `/api/approvals/${approvalId}/resolve`, { resolution: 'deny', actionHash })).status, 200)
    assert.equal((await first).ok, false)
    // the owner token (the app) still approves
    const second = ask()
    await waitFor(() => t.ctx.approvals.pending().length === 1)
    const p2 = pendingOf()
    assert.equal((await t.call(t.owner, 'POST', `/api/approvals/${p2.approvalId}/resolve`, { resolution: 'allow-once', actionHash: p2.actionHash })).status, 200)
    assert.equal((await second).ok, true)
  } finally { t.close() }
})

test('sec-4-05: /health answers a challenge only the holder of the command token can, and only over loopback', async () => {
  const t = await boot()
  try {
    const nonce = 'abc123'
    const j = (await (await fetch(`${t.base}/health?proof=${nonce}`)).json()) as { proof?: string; dataRootId?: string }
    const port = new URL(t.base).port
    assert.equal(j.proof, crypto.createHmac('sha256', t.cli).update(`tabs-health:${port}:${nonce}`).digest('hex'))
    assert.notEqual(j.proof, crypto.createHmac('sha256', t.owner).update(`tabs-health:${port}:${nonce}`).digest('hex'))
    assert.notEqual(j.proof, crypto.createHmac('sha256', t.cli).update(`tabs-health:${Number(port) + 1}:${nonce}`).digest('hex')) // bound to the port it was asked on
    assert.equal(((await (await fetch(`${t.base}/health`)).json()) as { proof?: string }).proof, undefined)
    assert.equal(((await (await fetch(`${t.base}/health?proof=${'x'.repeat(500)}`)).json()) as { proof?: string }).proof, undefined) // oversized
    const proxied = (await (await fetch(`${t.base}/health?proof=${nonce}`, { headers: { 'x-forwarded-for': '1.2.3.4' } })).json()) as { proof?: string }
    assert.equal(proxied.proof, undefined) // through a proxy: not loopback
  } finally { t.close() }
})

test('a Bot cannot read the command token: the shell policy treats cli.json as owner data, and agent environments drop token variables', async () => {
  const t = await boot()
  try {
    const sh = (command: string) => touchesOwnerData(t.ctx, { command })
    for (const c of [`cat ${t.root}/cli.json`, 'cat cli.json', 'cat ./cli.json', 'cat "$X/cli.json"', 'cat ~/.boathouse/cli.json', `cat ${t.root}/CLI.JSON`.toLowerCase(), `cd ${t.root} && cat cli.json`, 'cat cl*.json', 'cat c?i.json', 'cat [cs]*.json', "python3 -c \"open('cli'+'.json')\"", "cat c''li.json", 'cat ./c[l]i.json']) assert.equal(sh(c), true, c)
    for (const c of ['ls *.json', 'cat package.json', 'cat tsconfig.json', 'cat x?.json', 'cat src/c*.ts']) assert.equal(sh(c), false, c)
    const env = childEnv({ PATH: '/bin', TABS_TOKEN: 'o', TABS_CLI_TOKEN: 'c', BOATHOUSE_TOKEN: 'b', BOATHOUSE_INSTANCE_NAME: 'n', TABS_UC_CREDENTIAL: 'u', TABS_SESSION: 's1' })
    assert.deepEqual(Object.keys(env).sort(), ['PATH', 'TABS_SESSION'])
  } finally { t.close() }
})

test('sec-4-01: a request already waiting is not replaced by another from the command; the dialog tag tells them apart', async () => {
  const t = await boot()
  try {
    const start = (token: string) => t.call(token, 'POST', '/api/devices/pair/start', { url: 'http://100.64.0.1:4000', grant: 'owner' })
    const a = (await (await start(t.cli)).json()) as { code: string; requestId: string; tag: string }
    assert.match(a.tag, /^\d{3}$/)
    assert.ok(!a.code.includes(a.tag) || a.code.length > 3) // the tag is not a slice of the code
    const bot = await start(t.cli) // a Bot's shell right after the owner's `tabs pair`
    assert.equal(bot.status, 409)
    assert.match(((await bot.json()) as { error: string }).error, /already waiting/)
    const list = (await (await t.call(t.owner, 'GET', '/api/devices/pair/requests')).json()) as { requestId: string; tag: string }[]
    assert.deepEqual(list.map((x) => [x.requestId, x.tag]), [[a.requestId, a.tag]]) // still the owner's request, same tag the command printed
  } finally { t.close() }
})

test('sec-4-01: the command token cannot raise a Bot or a session: trust fields, Skip/Act sessions, new folders, coding config', async () => {
  const t = await boot()
  try {
    const agent = t.ctx.agents.ensureMain()
    for (const body of [{ skipPermissions: true }, { autonomy: 'high' }, { allowTools: ['box_shell'] }, { autoMode: true }, { approvalModes: {} }]) assert.equal((await t.call(t.cli, 'PATCH', `/api/agents/${agent.id}`, body)).status, 403, JSON.stringify(body))
    assert.equal(t.ctx.agents.get(agent.id)?.skipPermissions, undefined)
    assert.equal((await t.call(t.cli, 'POST', '/api/agents', { name: 'x', skipPermissions: true })).status, 403)
    assert.equal((await t.call(t.cli, 'PATCH', `/api/agents/${agent.id}`, { name: 'Renamed' })).status, 403) // default deny: the command does not edit Bots at all
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qfe1-proj-')))
    assert.equal((await t.call(t.cli, 'POST', '/api/claude-code/sessions', { path: dir, engine: 'claude-code', mode: 'skip' })).status, 403)
    assert.equal((await t.call(t.cli, 'POST', '/api/claude-code/sessions', { path: dir, engine: 'claude-code', mode: 'act' })).status, 403)
    const noNew = await t.call(t.cli, 'POST', '/api/claude-code/sessions', { path: dir, engine: 'claude-code' })
    assert.equal(noNew.status, 403) // a folder the owner has not approved is not added by the command
    assert.match(((await noNew.json()) as { error: string }).error, /cannot add a new folder/)
    assert.equal((await t.call(t.cli, 'POST', '/api/claude-code/repos', { path: dir })).status, 403)
    assert.equal((await t.call(t.cli, 'PUT', '/api/claude-code/config', {})).status, 403)
    assert.equal((await t.call(t.cli, 'PATCH', '/api/claude-code/sessions/nope/mode', { mode: 'skip' })).status, 403)
    assert.equal((await t.call(t.cli, 'PATCH', '/api/claude-code/sessions/nope/mode', { mode: 'ask' })).status, 404) // a safer mode is not refused (the session just does not exist)
    // the owner token still can
    assert.equal((await t.call(t.owner, 'POST', '/api/claude-code/repos', { path: dir })).status, 200)
    assert.equal((await t.call(t.owner, 'PATCH', `/api/agents/${agent.id}`, { skipPermissions: true })).status, 200)
  } finally { t.close() }
})

test('sec-4-01: default deny: the command token is refused on every owner-only route nobody named (resume, code-mcp approve, bind, installs...)', async () => {
  const t = await boot()
  try {
    const routes = [...new Set(createApp(t.ctx, t.owner).routes.filter((r) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method) && r.path.startsWith('/api/') && !r.path.includes('*')).map((r) => `${r.method} ${r.path.replace(/:\w+\??/g, 'x')}`))]
    assert.ok(routes.length > 100, `walked ${routes.length} routes`)
    const open: string[] = []
    for (const r of routes) {
      const [method, p] = r.split(' ') as [string, string]
      if (cliMayCall(method, p)) continue
      const res = await t.call(t.cli, method, p, {})
      if (res.status !== 403) open.push(`${r} -> ${res.status}`)
    }
    assert.deepEqual(open, [])
    for (const r of ['POST /api/resume', 'POST /api/code-mcp/servers', 'POST /api/skills/install', 'POST /api/pkgs/install']) { const [m, p] = r.split(' ') as [string, string]; assert.ok(!cliMayCall(m, p), r) }
    assert.equal((await t.call(t.cli, 'POST', '/api/resume', {})).status, 403) // the kill switch stays the owner's
    assert.equal((await t.call(t.cli, 'GET', '/api/agents')).status, 200) // the command's own reads and calls still pass
    assert.notEqual((await t.call(t.cli, 'POST', '/api/workflows/store', { key: 'k', value: 1 })).status, 403)
  } finally { t.close() }
})

test('sec-4-01: the command token reads only an allowlist: secret-bearing GETs (webhook URL, deliveries, ntfy topic, settings) are 403, and so is every GET nobody named; PUT /api/bind is closed', async () => {
  const t = await boot()
  try {
    const main = t.ctx.agents.ensureMain().id
    const r = t.ctx.scheduler.create(main, { name: 'H', prompt: 'p', trigger: { kind: 'webhook' } })
    for (const p of [`/api/routines/${r.id}/webhook`, `/api/routines/${r.id}/webhook/config`, `/api/routines/${r.id}/webhook/deliveries`, '/api/devices/phone', '/api/settings']) {
      assert.equal((await t.call(t.cli, 'GET', p)).status, 403, `cli GET ${p}`)
      assert.equal((await t.call(t.cli, 'HEAD', p)).status, 403, `cli HEAD ${p}`)
      assert.equal((await t.call(t.owner, 'GET', p)).status, 200, `owner GET ${p}`) // only the command token is narrowed
    }
    assert.equal((await t.call(t.cli, 'PUT', '/api/bind', { host: '100.64.0.1' })).status, 403)
    // the general rule: every GET route outside the allowlist is refused, whatever its spelling (a trailing slash, a different case, an encoded dot)
    const gets = [...new Set(createApp(t.ctx, t.owner).routes.filter((x) => x.method === 'GET' && x.path.startsWith('/api/') && !x.path.includes('*')).map((x) => x.path.replace(/:\w+\??/g, 'x')))]
    assert.ok(gets.length > 100, `walked ${gets.length} GET routes`)
    const open: string[] = []
    for (const p of gets) { if (cliMayCall('GET', p)) continue; const st = (await t.call(t.cli, 'GET', p)).status; if (st !== 403) open.push(`${p} -> ${st}`) }
    assert.deepEqual(open, [])
    for (const p of ['/api/agents/', `/api/routines/${r.id}/webhook/`, `/api/routines/${r.id}%2Fwebhook`, `/api/./routines/${r.id}/webhook`, `/api/routines/${r.id}/webhook?x=/api/agents`]) assert.notEqual((await t.call(t.cli, 'GET', p)).status, 200, p)
    // an unnormalized raw path (fetch would tidy it, a raw socket does not): the allowlist judges the same path the router uses, or refuses
    const raw = (p: string) => new Promise<{ status: number; body: string }>((res, rej) => { const q = http.request(t.base + p, { method: 'GET', headers: { authorization: `Bearer ${t.cli}` }, setHost: true }, (m) => { let b = ''; m.on('data', (d) => (b += d)); m.on('end', () => res({ status: m.statusCode ?? 0, body: b })) }); q.on('error', rej); q.end() })
    for (const p of [`/api/agents/%2e%2e/routines/${r.id}/webhook`, `/api/agents/..%2froutines/${r.id}/webhook`, `/api/routines/${r.id}/webhook/../../../agents`, `/api/agents/..;/routines/${r.id}/webhook`]) { const x = await raw(p); assert.ok(x.status !== 200 || !x.body.includes('hooks/'), `${p} -> ${x.status}`) }
  } finally { t.close() }
})

test('sec-4-01: the command token cannot read /events, mint a ticket, or reach any route outside /api', async () => {
  const t = await boot()
  try {
    assert.equal((await t.call(t.cli, 'GET', '/events')).status, 403)
    assert.equal((await t.call(t.cli, 'POST', '/api/events/ticket')).status, 403)
    assert.ok(!cliMayCall('POST', '/api/events/ticket'))
    // a ticket the owner minted is the owner's credential, but a ticket cannot carry the command token (it cannot mint one)
    const { ticket } = (await (await t.call(t.owner, 'POST', '/api/events/ticket')).json()) as { ticket: string }
    const ac = new AbortController(); const r = await fetch(`${t.base}/events?ticket=${ticket}`, { signal: ac.signal }); assert.equal(r.status, 200); ac.abort()
    // routes outside /api either authenticate on their own (401/400 for this token) or are public (/health): none may serve the command token a 2xx
    const routes = [...new Set(createApp(t.ctx, t.owner).routes.filter((r) => r.method !== 'ALL' && !r.path.startsWith('/api/') && !r.path.includes('*') && r.path !== '/events' && r.path !== '/health').map((r) => `${r.method} ${r.path.replace(/:\w+\??/g, 'x')}`))]
    const open: string[] = []
    for (const r of routes) { const [m, p] = r.split(' ') as [string, string]; const st = (await t.call(t.cli, m, p, m === 'GET' ? undefined : {})).status; if (st < 300) open.push(`${r} -> ${st}`) }
    assert.deepEqual(open, [])
  } finally { t.close() }
})
