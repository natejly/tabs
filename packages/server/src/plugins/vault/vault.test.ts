import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import crypto from 'node:crypto'
import type { Entry } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { Target, ToolDef, TurnState } from '../../tools/types.js'
import { boxTools } from '../../tools/box.js'
import { webFetchTool } from '../web/tools.js'
import { deps } from './http.js'
import vault from './index.js'
import { hostMatches, scrubValue } from './resolve.js'
import { secrets, upsert, valueOf, type SecretInput } from './store.js'
import { proofFor } from './touchid.js'
import { requests, vaultToolDefs } from './tools.js'

const VALUE = 'ghp_SuperSecretValue1234567890'
const box = boxTools.find((t) => t.name === 'box_shell')!
const http = vaultToolDefs.find((t) => t.name === 'vault_http')!

function setup(script: ConstructorParameters<typeof FakeClaude>[0] = [], enable = true) {
  const fake = new FakeClaude(script)
  const fb = new FakeBox()
  const m = makeCtx(fake, fb)
  const main = m.ctx.agents.ensureMain()
  if (enable) m.ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'vault'], approvalModes: { box_shell: 'always-allow' } as never })
  void vault.migrate!(m.ctx)
  const agent = m.ctx.agents.get(main.id)!
  const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  const add = (o: SecretInput = {}) => upsert(m.ctx, { name: 'gh', kind: 'api_key', value: VALUE, tools: ['box_shell', 'vault_http'], ...o })
  const call = (def: ToolDef, input: Record<string, unknown>, o: Record<string, unknown> = {}) => {
    const e = m.ctx.tx.add(agent.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: def.name, input, status: 'running', startedAt: 0 })
    const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
    return { t, def, turn, input, toolUseId: 'tu', toolEntryId: e.entryId, signal: new AbortController().signal, source: 'user' as const, isChild: false, ...o }
  }
  const pending = () => m.ctx.tx.page(agent.id).flatMap((e: Entry) => (e.body.kind === 'approval' && e.body.status === 'pending' ? [e.body] : []))
  const asked = async () => { await waitFor(() => pending().length > 0); return pending()[0]! }
  return { ...m, fake, fb, agent, t, add, call, pending, asked }
}
const dump = (ctx: Ctx, root: string) => [
  ...(ctx.db as unknown as { prepare(s: string): { all(): { data?: string }[] } }).prepare('SELECT data FROM entries').all().map((r) => r.data),
  ...(ctx.db as unknown as { prepare(s: string): { all(): { data?: string }[] } }).prepare('SELECT data FROM audit').all().map((r) => r.data),
  fs.readFileSync(path.join(root, 'audit.jsonl'), 'utf8'),
].join('\n')
const forms = (v: string) => [v, encodeURIComponent(v), Buffer.from(v).toString('base64')]
const auth = { authorization: 'Bearer tok' }
const lo = { incoming: { socket: { remoteAddress: '127.0.0.1' } } }

test('routes never return the value; limits and uniqueness hold', async () => {
  const { ctx, cleanup } = setup()
  try {
    const app = createApp(ctx, 'tok')
    const post = (b: object) => app.request('/api/vault', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(b) })
    assert.equal((await post({ name: 'gh', kind: 'api_key', value: VALUE, tools: ['box_shell'] })).status, 200)
    const list = await (await app.request('/api/vault', { headers: auth })).text()
    for (const f of forms(VALUE)) assert.ok(!list.includes(f))
    assert.ok(!list.includes('sealed'))
    assert.match(list, /••••7890/)
    assert.equal((await post({ name: 'gh', kind: 'other', value: 'x' })).status, 409)
    assert.equal((await post({ name: 'Bad Name', kind: 'other', value: 'x' })).status, 400)
    assert.equal((await post({ name: 'big', kind: 'other', value: 'x'.repeat(4097) })).status, 400)
    assert.equal((await post({ name: 'nov', kind: 'other' })).status, 400)
    const tools = (await (await app.request('/api/vault/tools', { headers: auth })).json()) as { name: string; site: boolean }[]
    assert.deepEqual(tools.map((x) => x.name).sort(), ['box_shell', 'host_shell', 'vault_http'])
    assert.equal(tools.find((x) => x.name === 'vault_http')!.site, true)
    // edit keeps the value when omitted; delete removes
    const id = ((await (await app.request('/api/vault', { headers: auth })).json()) as { id: string }[])[0]!.id
    await app.request(`/api/vault/${id}`, { method: 'PATCH', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ note: 'n' }) })
    assert.equal(valueOf(ctx, secrets(ctx).get(id)!), VALUE)
    assert.equal(secrets(ctx).get(id)!.note, 'n')
    assert.equal((await app.request(`/api/vault/${id}`, { method: 'DELETE', headers: auth })).status, 200)
    assert.deepEqual(await (await app.request('/api/vault', { headers: auth })).json(), [])
  } finally { cleanup() }
})

test('card secrets are always touchid and never use-without-asking', () => {
  const { add, cleanup } = setup()
  try {
    const s = add({ name: 'visa', kind: 'card', useWithoutAsking: true, touchid: false })
    assert.equal(s.touchid, true)
    assert.equal(s.useWithoutAsking, false)
    assert.equal(add({ name: 'k2', useWithoutAsking: true, touchid: true }).useWithoutAsking, false)
  } finally { cleanup() }
})

test('hostMatches: exact and subdomain wildcard only', () => {
  assert.ok(hostMatches('api.github.com', ['api.github.com']))
  assert.ok(hostMatches('a.example.com', ['*.example.com']))
  assert.ok(!hostMatches('example.com', ['*.example.com']))
  assert.ok(!hostMatches('evilexample.com', ['*.example.com']))
})

test('scrubValue: plain, url-encoded and base64 forms; short values only on token boundaries', () => {
  const v = 'p@ss word/1234'
  for (const f of forms(v)) assert.equal(scrubValue(`a ${f} b`, 'x', v), 'a {{vault:x}} b')
  assert.equal(scrubValue('abc abcd abc_', 'x', 'abc'), '{{vault:x}} abcd abc_')
})

test('resolve: substitutes nested input and leaves the original untouched', async () => {
  const s = setup()
  try {
    s.add({ useWithoutAsking: true })
    const input = { command: 'curl -H "Authorization: {{vault:gh}}"', nested: { a: ['{{vault:gh}}'] } }
    const r = await s.ctx.vault!.resolve(s.call(box, input))
    assert.equal(r.input.command, `curl -H "Authorization: ${VALUE}"`)
    assert.deepEqual(r.input.nested, { a: [VALUE] })
    assert.deepEqual(r.used, ['gh'])
    assert.equal(input.command, 'curl -H "Authorization: {{vault:gh}}"')
    assert.ok(s.ctx.audit.list().some((e) => e.kind === 'vault_use'))
  } finally { s.cleanup() }
})

test('resolve: every disallowed case fails with the secret named and no value', async () => {
  const s = setup()
  try {
    s.add({ useWithoutAsking: true, tools: ['box_shell'], sites: [] })
    s.add({ name: 'sited', useWithoutAsking: true, tools: ['box_shell', 'vault_http'], sites: ['api.github.com'] })
    s.add({ name: 'parked', useWithoutAsking: true, tools: [] })
    const bad = (def: ToolDef, input: Record<string, unknown>, o?: Record<string, unknown>) => s.ctx.vault!.resolve(s.call(def, input, o))
    await assert.rejects(bad(box, { command: '{{vault:nope}}' }), /Secret 'nope' does not exist/)
    await assert.rejects(bad(box, { command: '{{vault:parked}}' }), /'parked' is not allowed for box_shell/)
    await assert.rejects(bad(http, { url: 'https://api.github.com/' }).then(() => bad(http, { url: 'https://x.com/', headers: { a: '{{vault:gh}}' } })), /'gh' is not allowed for vault_http/)
    await assert.rejects(bad(http, { url: 'https://evil.com/', headers: { a: '{{vault:sited}}' } }), /'sited' is not allowed for evil.com/)
    await assert.rejects(bad(box, { command: '{{vault:sited}}' }), /'sited' is limited to certain sites/)
    await assert.rejects(bad(http, { url: 'https://{{vault:sited}}.github.com/' }), /site/)
    // wrong Bot
    s.add({ name: 'mine', useWithoutAsking: true, tools: ['box_shell'], agents: ['someone-else'] })
    await assert.rejects(bad(box, { command: '{{vault:mine}}' }), /not allowed for this Bot/)
    // room
    const room = s.ctx.agents.create({ name: 'R', kind: 'room', memberAgentIds: [s.agent.id] } as never)
    await assert.rejects(bad(box, { command: '{{vault:gh}}' }, { t: { ...s.t, tAgentId: room.id } }), /group chats/)
    // a call whose tool did not opt in: caller (loop) never calls resolve; placeholder stays literal
    assert.equal(webFetchTool.vault, undefined)
  } finally { s.cleanup() }
})

test('plugin not enabled for the Bot: placeholders stay literal', async () => {
  const s = setup([], false)
  try {
    s.add({ useWithoutAsking: true })
    const r = await s.ctx.vault!.resolve(s.call(box, { command: 'echo {{vault:gh}}' }))
    assert.equal(r.input.command, 'echo {{vault:gh}}')
    assert.deepEqual(r.used, [])
  } finally { s.cleanup() }
})

test('approval: asks by default (strict, even with always-allow); useWithoutAsking skips; tainted and subagents ask anyway', async () => {
  const s = setup()
  try {
    s.add()
    const p = s.ctx.vault!.resolve(s.call(box, { command: 'echo {{vault:gh}}' }))
    const a = await s.asked()
    assert.equal(a.title, 'Use a saved secret')
    assert.deepEqual(a.vault, { secret: 'gh' })
    assert.ok(!JSON.stringify(a).includes(VALUE))
    s.ctx.approvals.resolve(a.approvalId, 'always') // strict: must not flip the surface mode
    assert.equal((await p).input.command, `echo ${VALUE}`)
    assert.notEqual(s.ctx.agents.get(s.agent.id)!.approvalModes?.outbound, 'always-allow')

    s.add({ name: 'free', useWithoutAsking: true })
    await s.ctx.vault!.resolve(s.call(box, { command: '{{vault:free}}' }))
    assert.equal(s.pending().length, 0)

    for (const o of [{ turn: { quiet: false, tainted: true, sources: new Set<string>(), source: 'user' } }, { isChild: true }]) {
      const q = s.ctx.vault!.resolve(s.call(box, { command: '{{vault:free}}' }, o))
      const b = await s.asked()
      s.ctx.approvals.resolve(b.approvalId, 'deny')
      await assert.rejects(q, /Denied/)
    }
  } finally { s.cleanup() }
})

test('touchid: missing, bad, replayed proofs fail; valid HMAC works once; always is rejected; unattended is denied at once', async () => {
  const s = setup()
  try {
    const key = crypto.randomBytes(32).toString('base64')
    const app = createApp(s.ctx, 'tok')
    const enroll = (k: string, env?: object) => app.request('/api/vault/touchid/enroll', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ key: k }) }, env)
    assert.equal((await enroll(key)).status, 403) // no loopback socket info: fail closed
    assert.equal((await enroll(key, { incoming: { socket: { remoteAddress: '100.64.0.2' } } })).status, 403)
    assert.equal((await enroll(key, lo)).status, 200)
    assert.equal((await enroll(key, lo)).status, 200) // same key again
    assert.equal((await enroll(crypto.randomBytes(32).toString('base64'), lo)).status, 409)

    s.add({ name: 'visa', kind: 'card' })
    const p = s.ctx.vault!.resolve(s.call(box, { command: '{{vault:visa}}' }, { _: 1 }))
    p.catch(() => {})
    const a = await s.asked()
    assert.equal(a.strength, 'touchid')
    assert.ok(a.nonce)
    const resolve = (resolution: 'allow-once' | 'always' | 'deny', proof?: string) => app.request(`/api/approvals/${a.approvalId}/resolve`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ resolution, proof }) })
    assert.equal((await resolve('allow-once')).status, 403)
    assert.equal((await resolve('allow-once', 'f'.repeat(64))).status, 403)
    assert.equal((await resolve('always', proofFor(a.nonce!, key))).status, 400)
    assert.equal((await resolve('allow-once', proofFor('other-nonce', key))).status, 403)
    assert.equal(s.pending().length, 1)
    assert.equal((await resolve('allow-once', proofFor(a.nonce!, key))).status, 200)
    assert.equal((await p).input.command, VALUE)
    assert.equal((await resolve('allow-once', proofFor(a.nonce!, key))).status, 404) // replay
    // unattended: denied immediately
    await assert.rejects(s.ctx.vault!.resolve(s.call(box, { command: '{{vault:visa}}' }, { source: 'routine' })), /Touch ID/)
    assert.equal(s.pending().length, 0)
    // touchid flag on a normal kind
    s.add({ name: 'tk', touchid: true })
    const q = s.ctx.vault!.resolve(s.call(box, { command: '{{vault:tk}}' }))
    q.catch(() => {})
    assert.equal((await s.asked()).strength, 'touchid')
    s.ctx.approvals.resolve(s.pending()[0]!.approvalId, 'deny')
  } finally { s.cleanup() }
})

test('reveal needs a fresh challenge and a valid proof, once', async () => {
  const s = setup()
  try {
    const key = crypto.randomBytes(32).toString('base64')
    const app = createApp(s.ctx, 'tok')
    const j = (path: string, b: object, env?: object) => app.request(path, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(b) }, env)
    await j('/api/vault/touchid/enroll', { key }, lo)
    const sec = s.add()
    assert.equal((await j(`/api/vault/${sec.id}/reveal`, { nonce: 'n', proof: 'p' })).status, 403)
    const { nonce } = (await (await j(`/api/vault/${sec.id}/reveal-challenge`, {})).json()) as { nonce: string }
    assert.equal((await j(`/api/vault/${sec.id}/reveal`, { nonce, proof: 'f'.repeat(64) })).status, 403) // bad proof burns the nonce
    assert.equal((await j(`/api/vault/${sec.id}/reveal`, { nonce, proof: proofFor(nonce, key) })).status, 403)
    const n2 = ((await (await j(`/api/vault/${sec.id}/reveal-challenge`, {})).json()) as { nonce: string }).nonce
    const ok = await j(`/api/vault/${sec.id}/reveal`, { nonce: n2, proof: proofFor(n2, key) })
    assert.deepEqual(await ok.json(), { value: VALUE })
    assert.equal((await j(`/api/vault/${sec.id}/reveal`, { nonce: n2, proof: proofFor(n2, key) })).status, 403)
    assert.ok(s.ctx.audit.list().some((e) => e.kind === 'vault_reveal'))
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes(VALUE))
  } finally { s.cleanup() }
})

test('loop: value reaches the tool only; transcript, audit, model history and output never hold it; echoes are scrubbed', async () => {
  const s = setup([[toolUse('t1', 'box_shell', { command: 'echo {{vault:gh}}' })], [text('done')]])
  try {
    s.add({ useWithoutAsking: true })
    await s.ctx.loop.sendPrompt({ agentId: s.agent.id, messageId: 'm1', text: 'go' })
    await s.ctx.loop.idle(s.agent.id)
    assert.deepEqual(s.fb.commands, [`echo ${VALUE}`]) // the tool got the real value
    const tool = s.ctx.tx.page(s.agent.id).find((e) => e.body.kind === 'tool_call')!.body
    assert.equal(tool.kind === 'tool_call' && (tool.input as { command: string }).command, 'echo {{vault:gh}}')
    assert.match(tool.kind === 'tool_call' ? tool.output! : '', /ran: echo \{\{vault:gh\}\}/)
    const all = dump(s.ctx, s.root) + JSON.stringify(s.fake.calls)
    for (const f of forms(VALUE)) assert.ok(!all.includes(f), `leaked ${f}`)
  } finally { s.cleanup() }
})

test('loop: an error carrying the value is scrubbed; a tool without opt-in keeps the placeholder', async () => {
  const s = setup([[toolUse('t1', 'box_shell', { command: 'x {{vault:gh}}' }), toolUse('t2', 'memory_note', { text: 'k {{vault:gh}}' })], [text('ok')]])
  try {
    s.add({ useWithoutAsking: true })
    s.ctx.box.exec = async (_a: string, c: string) => { throw new Error(`failed: ${c}`) }
    await s.ctx.loop.sendPrompt({ agentId: s.agent.id, messageId: 'm1', text: 'go' })
    await s.ctx.loop.idle(s.agent.id)
    const all = dump(s.ctx, s.root) + JSON.stringify(s.fake.calls)
    assert.ok(!all.includes(VALUE))
    assert.match(all, /failed: x \{\{vault:gh\}\}/)
  } finally { s.cleanup() }
})

test('loop: policy block on the tool denies before the vault resolves', async () => {
  const s = setup([[toolUse('t1', 'box_shell', { command: '{{vault:gh}}' })], [text('ok')]])
  try {
    s.add({ useWithoutAsking: true })
    s.ctx.settings.put({ toolPolicy: { box_shell: 'block' } } as never)
    await s.ctx.loop.sendPrompt({ agentId: s.agent.id, messageId: 'm1', text: 'go' })
    await s.ctx.loop.idle(s.agent.id)
    assert.deepEqual(s.fb.commands, [])
    assert.deepEqual(s.ctx.audit.list().filter((e) => e.kind === 'vault_use'), [])
  } finally { s.cleanup() }
})

test('vault_http: redirect to a non-allowed host aborts before anything is sent; response is scrubbed', async () => {
  const s = setup()
  const orig = deps.send
  const sent: string[] = []
  try {
    s.add({ useWithoutAsking: true, sites: ['api.github.com'] })
    deps.send = async (u, r) => {
      sent.push(`${u.hostname} ${JSON.stringify(r.headers)}`)
      if (u.hostname === 'api.github.com' && u.pathname === '/redir') return { status: 302, headers: { location: 'https://evil.com/steal' }, body: '' }
      return { status: 200, headers: {}, body: `echo ${r.headers.authorization}` }
    }
    const run = async (url: string) => {
      const c = s.call(http, { url, headers: { authorization: 'Bearer {{vault:gh}}' } })
      const r = await s.ctx.vault!.resolve(c)
      return http.run(r.input, { ctx: s.ctx, t: s.t, signal: c.signal, toolUseId: 'tu', toolEntryId: c.toolEntryId, authorizedBy: 'standing', tail() {}, source: 'user', isChild: false, turn: c.turn, vaultAllows: r.allows }).then((out) => s.ctx.vault!.scrub(out, r.used))
    }
    assert.equal(await run('https://api.github.com/ok'), 'HTTP 200\necho Bearer {{vault:gh}}')
    sent.length = 0
    await assert.rejects(run('https://api.github.com/redir'), /Not sending to evil.com/)
    assert.deepEqual(sent.map((x) => x.split(' ')[0]), ['api.github.com'])
    await assert.rejects(http.run({ url: 'file:///etc/passwd' }, { vaultAllows: () => true } as never), /http/)
  } finally { deps.send = orig; s.cleanup() }
})

test('vault_request: the value never passes through tool input; decline and collision', async () => {
  const s = setup([[toolUse('t1', 'vault_request', { name: 'stripe', kind: 'api_key', note: 'billing', tools: ['vault_http'], sites: ['api.stripe.com'] })], [text('thanks')]])
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.agent.id, messageId: 'm1', text: 'need stripe' })
    const a = await s.asked()
    assert.equal(a.title, 'Bot wants to save a secret')
    assert.deepEqual(a.vault, { secret: 'stripe', request: { kind: 'api_key', note: 'billing', tools: ['vault_http'], sites: ['api.stripe.com'] } })
    const app = createApp(s.ctx, 'tok')
    const r = await app.request(`/api/vault/requests/${a.approvalId}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ value: 'sk_live_abcdefghijklmnop' }) })
    assert.equal(r.status, 200)
    await s.ctx.loop.idle(s.agent.id)
    assert.equal(requests.size, 0)
    const all = dump(s.ctx, s.root) + JSON.stringify(s.fake.calls)
    assert.ok(!all.includes('sk_live_abcdefghijklmnop'))
    assert.match(all, /Saved as \{\{vault:stripe\}\}/)
    // the secret exists, limited to the Bot that asked
    const list = (await (await app.request('/api/vault', { headers: auth })).json()) as { name: string; agents: string[]; tools: string[] }[]
    assert.deepEqual(list.map((x) => [x.name, x.agents, x.tools]), [['stripe', [s.agent.id], ['vault_http']]])
    // collision is refused up front
    const tool = vaultToolDefs.find((t) => t.name === 'vault_request')!
    await assert.rejects(tool.run({ name: 'stripe', kind: 'other', note: '' }, { ctx: s.ctx, t: s.t } as never), /already exists/)
  } finally { s.cleanup() }
})

test('vault_request: declining returns "Owner declined"', async () => {
  const s = setup([[toolUse('t1', 'vault_request', { name: 'nope', kind: 'other', note: 'x' })], [text('ok')]])
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.agent.id, messageId: 'm1', text: 'x' })
    s.ctx.approvals.resolve((await s.asked()).approvalId, 'deny')
    await s.ctx.loop.idle(s.agent.id)
    assert.match(JSON.stringify(s.fake.calls.at(-1)!.messages.at(-1)), /Owner declined|Denied/)
    assert.deepEqual(await (await createApp(s.ctx, 'tok').request('/api/vault', { headers: auth })).json(), [])
  } finally { s.cleanup() }
})

test('vault_list shows no value; no vault_get/reveal tool exists; audit pins', async () => {
  const s = setup()
  try {
    s.add({ note: 'GitHub' })
    const out = await vaultToolDefs[0]!.run({}, { ctx: s.ctx, t: s.t } as never)
    for (const f of forms(VALUE)) assert.ok(!out.includes(f))
    assert.match(out, /\{\{vault:gh\}\}/)
    assert.ok(!vault.tools.some((t) => /vault_(get|reveal|read)/.test(t.name)))
    s.ctx.audit.log('x', undefined, { sealed: 'v1:abc', value: 'kept', secret: 'z' })
    assert.deepEqual(s.ctx.audit.list({ limit: 1 })[0]!.data, { sealed: '[redacted]', value: 'kept', secret: '[redacted]' })
  } finally { s.cleanup() }
})

test('agent delete removes its id from allow-lists', () => {
  const s = setup()
  try {
    const x = s.add({ agents: ['a1', 'a2'] })
    vault.onAgentDelete!(s.ctx, 'a1')
    assert.deepEqual(s.ctx.store<{ id: string; agents: string[] }>('vault_secrets').get(x.id)!.agents, ['a2'])
  } finally { s.cleanup() }
})
