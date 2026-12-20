import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureCliToken, ensureToken } from './config.js'
import { createApp } from './http.js'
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
    assert.equal((await t.call(t.cli, 'GET', '/api/settings')).status, 200) // it is an owner for ordinary reads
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
    const b = await mint(t.cli)
    const c = await mint(t.owner) // the app's own UI
    assert.equal(c.pendingApproval, undefined)
    assert.equal((await t.call(t.owner, 'POST', `/api/devices/pair/requests/${b.requestId}`, { approve: true })).status, 404) // replaced by a newer code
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
    assert.equal(j.proof, crypto.createHmac('sha256', t.cli).update(`tabs-health:${nonce}`).digest('hex'))
    assert.notEqual(j.proof, crypto.createHmac('sha256', t.owner).update(`tabs-health:${nonce}`).digest('hex'))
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
    for (const c of [`cat ${t.root}/cli.json`, 'cat cli.json', 'cat ./cli.json', 'cat "$X/cli.json"', 'cat ~/.boathouse/cli.json', `cat ${t.root}/CLI.JSON`.toLowerCase(), `cd ${t.root} && cat cli.json`]) assert.equal(sh(c), true, c)
    const env = childEnv({ PATH: '/bin', TABS_TOKEN: 'o', TABS_CLI_TOKEN: 'c', BOATHOUSE_TOKEN: 'b', BOATHOUSE_UC_CREDENTIAL: 'u', BOATHOUSE_SESSION: 's1' })
    assert.deepEqual(Object.keys(env).sort(), ['BOATHOUSE_SESSION', 'PATH'])
  } finally { t.close() }
})
