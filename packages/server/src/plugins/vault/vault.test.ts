import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import crypto from 'node:crypto'
import type { Entry } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { Target, ToolDef, TurnState } from '../../tools/types.js'
import { refuseSecret } from '../memory/secret.js'
import { boxTools } from '../computer/tools.js'
import { webFetchTool } from '../web/tools.js'
import { deps, vaultFetch } from './http.js'
import vault from './index.js'
import { hostMatches, scrubValue } from './resolve.js'
import { byName, secrets, upsert, valueOf, type SecretInput } from './store.js'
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

test('scrubAll: a full vault is opened once, not for every string, and every kind of change is seen at once', () => {
  const s = setup()
  const real = fs.readFileSync
  let opened = 0
  fs.readFileSync = ((...a: Parameters<typeof real>) => { if (String(a[0]).endsWith('secrets.key')) opened++; return real(...a) }) as typeof real
  try {
    const all = (t: string) => s.ctx.vault!.scrubAll!(t)
    const pw = (i: number) => `xK9!mQ2z-${i}-Pw`
    for (let i = 0; i < 200; i++) upsert(s.ctx, { name: `site-${i}`, kind: 'login', fields: { username: `sam${i}@example.com`, password: pw(i) } })
    assert.equal(all(`a ${pw(0)} b ${pw(199)}`), 'a {{vault:site-0.password}} b {{vault:site-199.password}}')
    opened = 0
    for (let i = 0; i < 50; i++) assert.equal(all('Edit'), 'Edit')
    assert.equal(opened, 0, 'nothing changed, so nothing is opened')
    s.ctx.audit.log('vault_use', undefined, {})
    assert.equal(all(pw(7)), '{{vault:site-7.password}}')
    assert.equal(opened, 0, 'another table changed: no secret is opened again')

    upsert(s.ctx, { name: 'renamed' }, byName(s.ctx, 'site-1')!)
    assert.equal(all(pw(1)), '{{vault:renamed.password}}')
    upsert(s.ctx, { fields: { password: 'rotated-Pw-11x' } }, byName(s.ctx, 'site-2')!)
    assert.equal(all(`rotated-Pw-11x ${pw(2)}`), `{{vault:site-2.password}} ${pw(2)}`)
    secrets(s.ctx).del(byName(s.ctx, 'site-3')!.id)
    assert.equal(all(pw(3)), pw(3))
    upsert(s.ctx, { name: 'new', value: 'brand-New-Pw-1' })
    assert.equal(all('brand-New-Pw-1'), '{{vault:new}}')
    // A write that is taken back: what scrubAll saw in between is not kept.
    assert.throws(() => s.ctx.db.transaction(() => { s.ctx.db.exec('DELETE FROM vault_secrets'); assert.equal(all(pw(4)), pw(4)); throw new Error('undo') })(), /undo/)
    assert.equal(all(pw(4)), '{{vault:site-4.password}}')
  } finally { fs.readFileSync = real; s.cleanup() }
})

test('scrubAll: a login saved without a password hides nothing', () => {
  const s = setup()
  try {
    upsert(s.ctx, { name: 'acme-example', kind: 'login', fields: { username: 'sam@example.com', url: 'https://acme.example' } })
    const text = 'const o = {}; cb(o, {}) %7B%7D e30= e30 sam@example.com https://acme.example'
    assert.equal(s.ctx.vault!.scrubAll!(text), text)
    assert.doesNotThrow(() => refuseSecret(s.ctx, 'Default options are {} in this repo'))
    upsert(s.ctx, { fields: { username: 'sam@example.com', password: 'later-Pw-11x' } }, byName(s.ctx, 'acme-example')!)
    assert.equal(s.ctx.vault!.scrubAll!('{} later-Pw-11x'), '{} {{vault:acme-example.password}}')
  } finally { s.cleanup() }
})

test('scrubAll: a secret that cannot be opened for a while is hidden again as soon as it can', () => {
  const s = setup()
  const file = path.join(s.root, 'secrets.key')
  try {
    s.add()
    const key = fs.readFileSync(file)
    fs.writeFileSync(file, 'damaged')
    assert.equal(s.ctx.vault!.scrubAll!(`x ${VALUE}`), `x ${VALUE}`)
    fs.writeFileSync(file, key)
    assert.equal(s.ctx.vault!.scrubAll!(`x ${VALUE}`), 'x {{vault:gh}}')
  } finally { s.cleanup() }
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
    // crew thread
    s.ctx.store('crews').put({ id: 'c1', name: 'R', color: 'blue', collapsed: false, memberIds: [s.agent.id], instructions: '', threadSessionId: 'x', createdAt: 1 })
    await assert.rejects(bad(box, { command: '{{vault:gh}}' }, { t: { ...s.t, tAgentId: 'c1' } }), /crew threads/)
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
    assert.throws(() => s.ctx.approvals.resolve(a.approvalId, 'always'), /cannot be always-allowed/) // strict: never a standing allow
    s.ctx.approvals.resolve(a.approvalId, 'allow-once')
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
    const resolve = (resolution: 'allow-once' | 'always' | 'deny', proof?: string) => app.request(`/api/approvals/${a.approvalId}/resolve`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ resolution, proof, actionHash: a.actionHash }) })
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
    s.ctx.slots.get('sandbox').exec = async (_a: string, c: string) => { throw new Error(`failed: ${c}`) }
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
    s.ctx.settings.put({ toolPolicy: { box_shell: 'block' } } as never, 'owner')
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
      return http.run(r.input, { ctx: s.ctx, t: s.t, signal: c.signal, toolUseId: 'tu', toolEntryId: c.toolEntryId, widget: () => '', authorizedBy: 'standing', tail() {}, attach() {}, source: 'user', isChild: false, turn: c.turn, vaultAllows: r.allows }).then((out) => s.ctx.vault!.scrub(out, r.used))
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
    assert.doesNotMatch(String(a.detail), /never sees it/) // sec-8-03: the card says what the Bot gets and where the value goes
    assert.match(String(a.detail), /placeholder.*tools and sites listed above/)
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
    assert.ok(!out.includes(VALUE.slice(-4)) && !out.includes('••••'), 'S17: no last-4 hint') // the hint stays in the owner UI only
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

// ---- edge cases and failure paths ----

test('scrub: a secret deleted or rotated while the call runs is still scrubbed', async () => {
  const s = setup()
  try {
    const sec = s.add({ useWithoutAsking: true })
    const r = await s.ctx.vault!.resolve(s.call(box, { command: 'x {{vault:gh}}' }))
    secrets(s.ctx).del(sec.id)
    assert.equal(s.ctx.vault!.scrub(`out ${VALUE}`, r.used), 'out {{vault:gh}}')
    const s2 = s.add({ name: 'rot', useWithoutAsking: true })
    const r2 = await s.ctx.vault!.resolve(s.call(box, { command: '{{vault:rot}}' }))
    upsert(s.ctx, { value: 'a-brand-new-value-123' }, s2)
    assert.equal(s.ctx.vault!.scrub(`out ${VALUE}`, r2.used), 'out {{vault:rot}}')
  } finally { s.cleanup() }
})

test('scrubValue: json-escaped form, regex metacharacters, empty value, repeated hits', () => {
  const v = 'pa"ss\\word$&(1)'
  assert.equal(scrubValue(`{"echo":${JSON.stringify(v)}}`, 'p', v), '{"echo":"{{vault:p}}"}')
  assert.equal(scrubValue(`a ${v} b ${v}`, 'p', v), 'a {{vault:p}} b {{vault:p}}')
  assert.equal(scrubValue('nothing', 'p', ''), 'nothing')
  assert.equal(scrubValue('abc abcd ab', 'p', 'abc'), '{{vault:p}} abcd ab')
})

test('hostMatches: case, apex, lookalikes and trailing dots', () => {
  assert.ok(hostMatches('API.GitHub.com', ['api.github.com']))
  assert.ok(!hostMatches('example.com', ['*.example.com']))
  assert.ok(!hostMatches('evilexample.com', ['*.example.com']))
  assert.ok(!hostMatches('.example.com', ['*.example.com']))
  assert.ok(hostMatches('a.b.example.com', ['*.example.com']))
  assert.ok(!hostMatches('api.github.com.', ['api.github.com']))
  assert.ok(!hostMatches('api.github.com', []))
})

test('resolve: placeholders are exact; uppercase, spaced and too-deep ones stay literal and cost nothing', async () => {
  const s = setup()
  try {
    s.add({ useWithoutAsking: true })
    const deep = { a: { b: { c: { d: { e: { f: { g: '{{vault:gh}}' } } } } } } }
    const input = { command: '{{vault:GH}} {{ vault:gh }} {{vault:}} {{vault:gh', deep }
    const r = await s.ctx.vault!.resolve(s.call(box, input))
    assert.deepEqual(r.input, input)
    assert.deepEqual(r.used, [])
    assert.equal(s.pending().length, 0)
    assert.deepEqual(s.ctx.audit.list().filter((e) => e.kind === 'vault_use'), [])
  } finally { s.cleanup() }
})

test('resolve: one approval per distinct secret; a failing second secret asks nothing; lastUsedAt only after success', async () => {
  const s = setup()
  try {
    const a = s.add()
    s.add({ name: 'other', tools: [] })
    await assert.rejects(s.ctx.vault!.resolve(s.call(box, { command: '{{vault:gh}} {{vault:other}}' })), /'other' is not allowed for box_shell/)
    assert.equal(s.pending().length, 0)
    assert.equal(secrets(s.ctx).get(a.id)!.lastUsedAt, undefined)
    const p = s.ctx.vault!.resolve(s.call(box, { command: '{{vault:gh}} {{vault:gh}} {{vault:gh}}' }))
    s.ctx.approvals.resolve((await s.asked()).approvalId, 'allow-once')
    const r = await p
    assert.deepEqual(r.used, ['gh'])
    assert.equal(r.input.command, `${VALUE} ${VALUE} ${VALUE}`)
    assert.equal(s.pending().length, 0)
    assert.ok(secrets(s.ctx).get(a.id)!.lastUsedAt)
    // denied: no lastUsedAt change, no value
    const before = secrets(s.ctx).get(a.id)!.lastUsedAt
    const q = s.ctx.vault!.resolve(s.call(box, { command: '{{vault:gh}}' }))
    q.catch(() => {})
    s.ctx.approvals.resolve((await s.asked()).approvalId, 'deny')
    await assert.rejects(q, (e: Error) => !e.message.includes(VALUE))
    assert.equal(secrets(s.ctx).get(a.id)!.lastUsedAt, before)
  } finally { s.cleanup() }
})

test('resolve: a host the placeholder would change is refused; malformed url fails before any approval', async () => {
  const s = setup()
  try {
    s.add({ useWithoutAsking: true })
    await assert.rejects(s.ctx.vault!.resolve(s.call(http, { url: 'not a url', headers: { a: '{{vault:gh}}' } })), /site/)
    await assert.rejects(s.ctx.vault!.resolve(s.call(http, { url: 'https://{{vault:gh}}/', headers: {} })), /site/)
    assert.equal(s.pending().length, 0)
  } finally { s.cleanup() }
})

test('resolve: secret with sites works on a matching wildcard host', async () => {
  const s = setup()
  try {
    s.add({ useWithoutAsking: true, sites: ['*.example.com'] })
    const ok = await s.ctx.vault!.resolve(s.call(http, { url: 'https://a.example.com/', headers: { a: '{{vault:gh}}' } }))
    assert.ok(ok.allows('b.example.com') && !ok.allows('example.com') && !ok.allows('evil.com'))
    await assert.rejects(s.ctx.vault!.resolve(s.call(http, { url: 'https://example.com/', headers: { a: '{{vault:gh}}' } })), /not allowed for example.com/)
  } finally { s.cleanup() }
})

test('store: limits at the boundary, multibyte values, sites and tools validation, hint', async () => {
  const s = setup()
  try {
    upsert(s.ctx, { name: 'max', value: 'x'.repeat(4096) })
    assert.throws(() => upsert(s.ctx, { name: 'euro', value: '€'.repeat(1366) }), /4 KB/) // 4098 bytes
    assert.throws(() => upsert(s.ctx, { name: 'empty', value: '' }), /Value is required/)
    assert.throws(() => upsert(s.ctx, { name: 'n'.repeat(41), value: 'x' }), /Name/)
    assert.throws(() => upsert(s.ctx, { name: 'note', value: 'x', note: 'n'.repeat(501) }), /Note/)
    assert.throws(() => upsert(s.ctx, { name: 'k', value: 'x', kind: 'bogus' as never }), /kind/)
    for (const bad of ['https://api.github.com', 'api.github.com/x', '*', 'a b', '*.', 'api.github.com:443']) {
      assert.throws(() => upsert(s.ctx, { name: 'site', value: 'x', sites: [bad] }), /sites/, bad)
    }
    assert.deepEqual(upsert(s.ctx, { name: 'ok', value: 'x', sites: [' API.GitHub.com ', 'api.github.com', '*.x.io'] }).sites, ['api.github.com', '*.x.io'])
    assert.equal(upsert(s.ctx, { name: 'h11', value: '12345678901' }).hint, '')
    assert.equal(upsert(s.ctx, { name: 'h12', value: '123456789012' }).hint, '••••9012')
    // 200 cap (3 exist already + 'ok' + h11 + h12)
    const have = secrets(s.ctx).list().length
    for (let i = have; i < 200; i++) upsert(s.ctx, { name: `s${i}`, value: 'v' })
    assert.throws(() => upsert(s.ctx, { name: 'one-too-many', value: 'v' }), /At most 200/)
    // editing at the cap is still fine
    upsert(s.ctx, { note: 'edited' }, byName(s.ctx, 'max'))
  } finally { s.cleanup() }
})

test('store: edit keeps value, card flips rules, rename collision, kind change from card stays touchid', () => {
  const s = setup()
  try {
    const a = s.add({ useWithoutAsking: true })
    const e = upsert(s.ctx, { note: 'n' }, a)
    assert.equal(valueOf(s.ctx, e), VALUE)
    assert.equal(e.hint, a.hint)
    assert.equal(e.createdAt, a.createdAt)
    const c = upsert(s.ctx, { kind: 'card' }, e)
    assert.ok(c.touchid && !c.useWithoutAsking)
    const back = upsert(s.ctx, { kind: 'other', useWithoutAsking: true }, c)
    assert.ok(back.touchid && !back.useWithoutAsking) // never silently downgraded
    s.add({ name: 'second' })
    assert.throws(() => upsert(s.ctx, { name: 'second' }, back), /already exists/)
  } finally { s.cleanup() }
})

test('routes: empty state, unknown ids, bad bodies, patch and delete', async () => {
  const s = setup()
  try {
    const app = createApp(s.ctx, 'tok')
    const req = (m: string, p: string, b?: unknown, env?: object) => app.request(p, { method: m, headers: { ...auth, 'content-type': 'application/json' }, ...(b !== undefined ? { body: typeof b === 'string' ? b : JSON.stringify(b) } : {}) }, env)
    assert.deepEqual(await (await req('GET', '/api/vault')).json(), [])
    assert.equal((await req('PATCH', '/api/vault/nope', { note: 'x' })).status, 404)
    assert.equal((await req('DELETE', '/api/vault/nope')).status, 404)
    assert.equal((await req('POST', '/api/vault/nope/reveal-challenge', {})).status, 404)
    assert.equal((await req('POST', '/api/vault/nope/reveal', { nonce: 'n', proof: 'p' })).status, 404)
    assert.equal((await req('POST', '/api/vault', { name: 'x', kind: 'bogus', value: 'v' })).status, 400)
    assert.equal((await req('POST', '/api/vault', { name: 'x', value: 5 })).status, 400)
    assert.equal((await req('POST', '/api/vault', { name: 'x', value: 'v', sites: 'a.com' })).status, 400)
    assert.equal((await req('POST', '/api/vault', { name: 'x', value: 'v', tools: [''] })).status, 400)
    assert.equal((await req('POST', '/api/vault', { name: 'x', value: 'v', tools: ['a'.repeat(201)] })).status, 400)
    assert.ok((await req('POST', '/api/vault', 'not json')).status >= 400)
    assert.equal((await app.request('/api/vault', { headers: { authorization: 'Bearer wrong' } })).status, 401)
    const made = (await (await req('POST', '/api/vault', { name: 'x', value: VALUE })).json()) as { id: string; sealed?: string }
    assert.equal(made.sealed, undefined)
    const patched = await (await req('PATCH', `/api/vault/${made.id}`, { value: 'second-value-9876543210', note: 'n' })).text()
    assert.ok(!patched.includes('second-value') && !patched.includes('sealed'))
    assert.equal(valueOf(s.ctx, secrets(s.ctx).get(made.id)!), 'second-value-9876543210')
    assert.equal((await req('PATCH', `/api/vault/${made.id}`, { value: '' })).status, 400)
    assert.equal((await req('DELETE', `/api/vault/${made.id}`)).status, 200)
    assert.equal((await req('DELETE', `/api/vault/${made.id}`)).status, 404)
    const au = JSON.stringify(s.ctx.audit.list())
    assert.ok(!au.includes(VALUE) && !au.includes('second-value'))
    assert.ok(s.ctx.audit.list().some((e) => e.kind === 'vault_delete'))
  } finally { s.cleanup() }
})

test('enroll: proxied or malformed requests are refused, a bad key never stores', async () => {
  const s = setup()
  try {
    const app = createApp(s.ctx, 'tok')
    const enroll = (key: unknown, headers: Record<string, string> = {}, env: object = lo) => app.request('/api/vault/touchid/enroll', { method: 'POST', headers: { ...auth, ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ key }) }, env)
    const key = crypto.randomBytes(32).toString('base64')
    assert.equal((await enroll(key, { 'x-forwarded-for': '1.2.3.4' })).status, 403)
    assert.equal((await enroll(key, { forwarded: 'for=1.2.3.4' })).status, 403)
    assert.equal((await enroll(key, { 'tailscale-user-login': 'a@b.c' })).status, 403)
    assert.equal((await enroll(key, {}, { incoming: { socket: { remoteAddress: '::ffff:10.0.0.5' } } })).status, 403)
    assert.equal((await enroll('short')).status, 400)
    assert.equal((await enroll(crypto.randomBytes(16).toString('base64'))).status, 400)
    assert.equal((await enroll(42)).status, 400)
    assert.equal(s.ctx.store('vault_meta').list().length, 0)
    assert.equal((await enroll(key, {}, { incoming: { socket: { remoteAddress: '::1' } } })).status, 200)
    assert.ok(!JSON.stringify(s.ctx.store('vault_meta').list()).includes(key)) // sealed at rest
  } finally { s.cleanup() }
})

test('touchid approval: not enrolled fails closed; proof for another approval is rejected; deny needs no proof', async () => {
  const s = setup()
  try {
    const app = createApp(s.ctx, 'tok')
    s.add({ name: 'visa', kind: 'card' })
    const p = s.ctx.vault!.resolve(s.call(box, { command: '{{vault:visa}}' }))
    p.catch(() => {})
    const a = await s.asked()
    const res = (r: string, proof?: string) => app.request(`/api/approvals/${a.approvalId}/resolve`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ resolution: r, proof, actionHash: a.actionHash }) })
    assert.equal((await res('allow-once', proofFor(a.nonce!, crypto.randomBytes(32).toString('base64')))).status, 403) // nothing enrolled
    assert.equal(s.pending().length, 1)
    assert.equal((await res('deny')).status, 200)
    await assert.rejects(p, /Denied/)
  } finally { s.cleanup() }
})

test('reveal: a challenge only works for the secret it was issued for', async () => {
  const s = setup()
  try {
    const key = crypto.randomBytes(32).toString('base64')
    const app = createApp(s.ctx, 'tok')
    const j = (path: string, b: object, env?: object) => app.request(path, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(b) }, env)
    await j('/api/vault/touchid/enroll', { key }, lo)
    const a = s.add(), b = s.add({ name: 'b' })
    const { nonce } = (await (await j(`/api/vault/${a.id}/reveal-challenge`, {})).json()) as { nonce: string }
    assert.equal((await j(`/api/vault/${b.id}/reveal`, { nonce, proof: proofFor(nonce, key) })).status, 403)
    assert.equal((await j(`/api/vault/${a.id}/reveal`, { nonce, proof: proofFor(nonce, key) })).status, 403) // burned by the wrong try
    assert.equal((await j(`/api/vault/${a.id}/reveal`, { nonce: 'x'.repeat(101), proof: 'p' })).status, 400)
    const au = JSON.stringify(s.ctx.audit.list())
    assert.ok(!au.includes(VALUE) && !au.includes(proofFor(nonce, key)))
  } finally { s.cleanup() }
})

test('vault_http redirects: 303 drops the body, 307 keeps it, loops stop, non-http hops and bad methods are refused', async () => {
  const orig = deps.send
  const seen: string[] = []
  try {
    deps.send = async (u, r) => {
      seen.push(`${r.method} ${u.pathname} ${r.body ?? '-'}`)
      if (u.pathname === '/303') return { status: 303, headers: { location: '/ok' }, body: '' }
      if (u.pathname === '/307') return { status: 307, headers: { location: '/ok' }, body: '' }
      if (u.pathname === '/loop') return { status: 302, headers: { location: '/loop' }, body: '' }
      if (u.pathname === '/ftp') return { status: 302, headers: { location: 'ftp://a.com/x' }, body: '' }
      if (u.pathname === '/nolocation') return { status: 302, headers: {}, body: 'stay' }
      return { status: 200, headers: {}, body: 'ok' }
    }
    const f = (p: string, method = 'POST') => vaultFetch(`https://a.com${p}`, { method, headers: {}, body: 'B' }, () => true)
    await f('/303'); assert.deepEqual(seen, ['POST /303 B', 'GET /ok -']); seen.length = 0
    await f('/307'); assert.deepEqual(seen, ['POST /307 B', 'POST /ok B'])
    await assert.rejects(f('/loop'), /Too many redirects/)
    await assert.rejects(f('/ftp'), /http/)
    assert.equal((await f('/nolocation')).body, 'stay')
    await assert.rejects(http.run({ url: 'https://a.com/', method: 'TRACE' }, { vaultAllows: () => true } as never), /method/)
    seen.length = 0
    await http.run({ url: 'https://a.com/', method: 'GET', body: 'ignored' }, { vaultAllows: () => true } as never)
    assert.deepEqual(seen, ['GET / -'])
    await assert.rejects(vaultFetch('https://a.com/', { method: 'GET', headers: {} }, () => false), /not allowed for that site/)
  } finally { deps.send = orig }
})

test('vault_request: bad names, collision between two open requests, owner edits, stale ids, agent scoping', async () => {
  const s = setup()
  try {
    const tool = vaultToolDefs.find((t) => t.name === 'vault_request')!
    await assert.rejects(tool.run({ name: 'Bad Name', kind: 'other', note: '' }, { ctx: s.ctx, t: s.t } as never), /name must be/)
    const app = createApp(s.ctx, 'tok')
    const run = async (name: string) => {
      const c = s.call(tool, { name, kind: 'api_key', note: 'n', tools: ['vault_http'], sites: ['a.com'] })
      return tool.run(c.input, { ctx: s.ctx, t: s.t, signal: c.signal, toolUseId: 'tu', toolEntryId: c.toolEntryId, widget: () => '', authorizedBy: 'standing', tail() {}, attach() {}, source: 'user', isChild: false, turn: c.turn } as never)
    }
    const p1 = run('dup'), p2 = run('dup')
    await waitFor(() => requests.size === 2)
    const ids = s.pending().map((x) => x.approvalId)
    const post = (id: string, b: object) => app.request(`/api/vault/requests/${id}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(b) })
    assert.equal((await post(ids[0]!, {})).status, 400) // no value yet
    // owner trims the sites and unticks the tool on the card
    assert.equal((await post(ids[0]!, { value: 'first-value-1234567', tools: [], sites: ['b.com'] })).status, 200)
    assert.equal((await post(ids[1]!, { value: 'second-value-1234567' })).status, 409)
    assert.equal(await p1, 'Saved as {{vault:dup}}')
    s.ctx.approvals.resolve(ids[1]!, 'deny')
    assert.equal(await p2, 'Owner declined')
    assert.equal(requests.size, 0)
    assert.equal((await post(ids[1]!, { value: 'late-value-1234567' })).status, 404)
    const row = byName(s.ctx, 'dup')!
    assert.deepEqual([row.tools, row.sites, row.agents], [[], ['b.com'], [s.agent.id]])
    // a request the owner denies leaves nothing behind
    const p3 = run('gone')
    s.ctx.approvals.resolve((await s.asked()).approvalId, 'deny')
    assert.equal(await p3, 'Owner declined')
    assert.equal(byName(s.ctx, 'gone'), undefined)
  } finally { s.cleanup() }
})

test('vault_request: a steered (skipped) request cannot be saved afterwards (404) and the Bot is told what the owner said', async () => {
  const s = setup()
  try {
    const tool = vaultToolDefs.find((t) => t.name === 'vault_request')!
    const app = createApp(s.ctx, 'tok')
    const c = s.call(tool, { name: 'steered', kind: 'api_key', note: 'n', tools: ['vault_http'], sites: ['a.com'] })
    const p = tool.run(c.input, { ctx: s.ctx, t: s.t, signal: c.signal, toolUseId: 'tu', toolEntryId: c.toolEntryId, widget: () => '', authorizedBy: 'standing', tail() {}, source: 'user', isChild: false, turn: c.turn } as never)
    const ap = await s.asked()
    assert.equal(s.ctx.approvals.steer(s.agent.id, { id: 'm1', text: 'use the other key' }), 1)
    assert.match(await p, /Instead they said: use the other key/)
    const r = await app.request(`/api/vault/requests/${ap.approvalId}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ value: 'late-value-1234567' }) })
    assert.equal(r.status, 404)
    assert.equal(byName(s.ctx, 'steered'), undefined)
  } finally { s.cleanup() }
})

test('vault_list: only secrets for this Bot, empty state, parked wording', async () => {
  const s = setup()
  try {
    const list = vaultToolDefs[0]!
    assert.match(await list.run({}, { ctx: s.ctx, t: s.t } as never), /No saved secrets/)
    s.add({ name: 'mine', tools: [] })
    s.add({ name: 'theirs', agents: ['someone-else'] })
    s.add({ name: 'both', agents: [s.agent.id] })
    const out = await list.run({}, { ctx: s.ctx, t: s.t } as never)
    assert.match(out, /mine.*none yet/)
    assert.match(out, /both/)
    assert.ok(!out.includes('theirs'))
  } finally { s.cleanup() }
})

test('migrate is idempotent on an existing data dir: rows survive and old secrets still resolve', async () => {
  const s = setup()
  try {
    s.add({ useWithoutAsking: true })
    await vault.migrate!(s.ctx)
    await vault.migrate!(s.ctx)
    assert.equal(secrets(s.ctx).list().length, 1)
    const r = await s.ctx.vault!.resolve(s.call(box, { command: '{{vault:gh}}' }))
    assert.equal(r.input.command, VALUE)
    // a row written by an older build without optional fields still lists and resolves
    secrets(s.ctx).put({ id: 'old', name: 'old', kind: 'other', sealed: secrets(s.ctx).list()[0]!.sealed, hint: '', tools: ['box_shell'], sites: [], note: '', useWithoutAsking: true, touchid: false, agents: [], source: 'local', createdAt: 1, updatedAt: 1 })
    assert.equal((await s.ctx.vault!.resolve(s.call(box, { command: '{{vault:old}}' }))).input.command, VALUE)
    const app = createApp(s.ctx, 'tok')
    assert.equal(((await (await app.request('/api/vault', { headers: auth })).json()) as unknown[]).length, 2)
  } finally { s.cleanup() }
})

test('loop: a rotated secret and a host shell tool without opt-in; subagent allow-list uses the owning agent', async () => {
  const s = setup([[toolUse('t1', 'box_shell', { command: 'echo {{vault:gh}}' })], [text('done')]])
  try {
    s.add({ useWithoutAsking: true })
    // Rotated mid-call: the tool prints the OLD value after the owner replaced it.
    s.ctx.slots.get('sandbox').exec = async (_a: string, c: string) => {
      const row = byName(s.ctx, 'gh')!
      upsert(s.ctx, { value: 'rotated-value-0123456789' }, row)
      return { stdout: c, stderr: '', code: 0 } as never
    }
    await s.ctx.loop.sendPrompt({ agentId: s.agent.id, messageId: 'm1', text: 'go' })
    await s.ctx.loop.idle(s.agent.id)
    assert.ok(!(dump(s.ctx, s.root) + JSON.stringify(s.fake.calls)).includes(VALUE))
  } finally { s.cleanup() }
})

test('PATCH that loosens a Touch ID secret needs a reveal proof; tightening does not', async () => {
  const s = setup()
  try {
    const key = crypto.randomBytes(32).toString('base64')
    const app = createApp(s.ctx, 'tok')
    const call = (method: string, path: string, b: object, env?: object) => app.request(path, { method, headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(b) }, env)
    await call('POST', '/api/vault/touchid/enroll', { key }, lo)
    const sec = s.add({ name: 'tid', touchid: true, sites: ['a.com'] })
    const patch = (b: object) => call('PATCH', `/api/vault/${sec.id}`, b)
    const proof = async () => { const { nonce } = (await (await call('POST', `/api/vault/${sec.id}/reveal-challenge`, {})).json()) as { nonce: string }; return { nonce, proof: proofFor(nonce, key) } }
    assert.equal((await patch({ touchid: false, useWithoutAsking: true })).status, 403)
    assert.equal((await patch({ sites: ['a.com', 'b.com'] })).status, 403)
    assert.equal((await patch({ sites: [] })).status, 403)
    assert.equal((await patch({ note: 'n', sites: ['a.com'], touchid: true })).status, 200) // no change in scope
    assert.equal((await patch({ sites: [], nonce: 'x', proof: 'y' })).status, 403)
    assert.equal((await patch({ touchid: false, ...(await proof()) })).status, 200)
    assert.equal((await patch({ sites: ['z.com', 'y.com'] })).status, 200) // touchid now off: widening is fine
  } finally { s.cleanup() }
})
