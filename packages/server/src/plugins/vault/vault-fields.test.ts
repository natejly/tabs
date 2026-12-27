import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import type { CdpClient } from '../../slots.js'
import type { Target, ToolDef, TurnState } from '../../tools/types.js'
import { boxTools } from '../computer/tools.js'
import { rememberElements } from '../computer/pagemap.js'
import vault from './index.js'
import { deps, openV, resetKeys, sealV } from './secure.js'
import { byName, fieldsOf, secrets, upsert, valueOf, type SecretInput } from './store.js'
import { requests, vaultToolDefs } from './tools.js'

const PW = 'hunter2-Correct-Horse'
const box = boxTools.find((t) => t.name === 'box_shell')!
const fill = vaultToolDefs.find((t) => t.name === 'vault_fill')!
const auth = { authorization: 'Bearer tok' }

function setup() {
  const m = makeCtx(new FakeClaude([]), new FakeBox())
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'vault'] })
  void vault.migrate!(m.ctx)
  const agent = m.ctx.agents.get(main.id)!
  const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  const add = (o: SecretInput = {}) => upsert(m.ctx, { name: 'site', kind: 'login', fields: { username: 'nate', password: PW, url: 'https://github.com/login' }, tools: ['box_shell'], sites: ['github.com'], useWithoutAsking: true, ...o })
  const call = (def: ToolDef, input: Record<string, unknown>) => {
    const e = m.ctx.tx.add(agent.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: def.name, input, status: 'running', startedAt: 0 })
    const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
    return { ctx: m.ctx, t, def, turn, input, toolUseId: 'tu', toolEntryId: e.entryId, signal: new AbortController().signal, source: 'user' as const, isChild: false }
  }
  return { ...m, agent, t, add, call }
}
const rows = (ctx: Ctx, root: string) => [
  ...(ctx.db as unknown as { prepare(s: string): { all(): { data?: string }[] } }).prepare('SELECT data FROM entries').all().map((r) => r.data),
  ...(ctx.db as unknown as { prepare(s: string): { all(): { data?: string }[] } }).prepare('SELECT data FROM audit').all().map((r) => r.data),
  fs.readFileSync(path.join(root, 'audit.jsonl'), 'utf8'),
].join('\n')

test('structured login: sealed fields, hints, validation, legacy card string', () => {
  const s = setup()
  try {
    const l = s.add()
    assert.deepEqual(l.fields, ['username', 'password', 'url'])
    assert.equal(l.hint, 'n•••')
    assert.ok(!l.sealed.includes(PW))
    assert.deepEqual(fieldsOf(s.ctx, l), { username: 'nate', password: PW, url: 'https://github.com/login' })
    assert.equal(s.add({ name: 'u', fields: { url: 'https://a.example.com/x' } }).hint, 'a.example.com')
    assert.throws(() => s.add({ name: 'bad', fields: { nope: 'x' } }), /no field/)
    assert.throws(() => s.add({ name: 'bad', fields: { password: '' } }), /Value is required/)
    assert.throws(() => upsert(s.ctx, { name: 'bad', kind: 'login', value: 'x' }), /as fields/)
    assert.throws(() => s.add({ name: 'big', fields: { password: 'x'.repeat(4100) } }), /4 KB/)
    const c = s.add({ name: 'visa', kind: 'card', fields: { number: '4111 1111 1111 1111', cvc: '123' } })
    assert.equal(c.hint, '••••1111')
    assert.ok(c.touchid)
    // a card saved before cards had fields: a plain sealed string is its `number`
    const old = secrets(s.ctx).put({ ...c, name: 'oldcard', id: 'old', fields: undefined, sealed: sealV(s.ctx, '4000000000000002') })
    assert.deepEqual(fieldsOf(s.ctx, old), { number: '4000000000000002' })
    assert.equal(valueOf(s.ctx, old), '4000000000000002')
    // single-value kinds cannot take the structured body, and a structured secret cannot become one without a new value
    assert.throws(() => upsert(s.ctx, { kind: 'password' }, l), /Value is required/)
  } finally { s.cleanup() }
})

test('placeholders with fields: default field, named field, unknown field, scrub covers every field and the blob', async () => {
  const s = setup()
  try {
    s.add({ sites: [], fields: { username: 'nate', password: PW, url: 'https://github.com/login' } })
    // login url defaults the site list, which box_shell cannot check
    await assert.rejects(s.ctx.vault!.resolve(s.call(box, { command: '{{vault:site}}' })), /cannot check/)
    s.add({ name: 'plain', sites: [], fields: { username: 'nate', password: PW } })
    const r = await s.ctx.vault!.resolve(s.call(box, { command: 'a {{vault:plain}} b {{vault:plain.username}}' }))
    assert.equal(r.input.command, `a ${PW} b nate`)
    assert.deepEqual(r.used, ['plain'])
    await assert.rejects(s.ctx.vault!.resolve(s.call(box, { command: '{{vault:plain.cvc}}' })), /no field 'cvc'/)
    const echo = `pw=${PW} user=nate blob=${JSON.stringify({ username: 'nate', password: PW })}`
    const out = s.ctx.vault!.scrub(echo, r.used)
    assert.ok(!out.includes(PW) && !out.includes('"username"'))
    assert.match(out, /\{\{vault:plain\.password\}\}/)
    assert.ok(!s.ctx.vault!.scrubAll!(`x ${PW} y`).includes(PW))
  } finally { s.cleanup() }
})

test('keychain key: k1 seals under the Keychain key, old v1 still opens, failures fall back to v1 and never overwrite', () => {
  const s = setup()
  const orig = { enabled: deps.enabled, sec: deps.sec }
  const kc = new Map<string, string>()
  const calls: string[][] = []
  deps.enabled = () => true
  deps.sec = (a, input) => {
    calls.push(a)
    if (a[0] === 'find-generic-password') { const v = kc.get(a[a.indexOf('-a') + 1]!); if (!v) throw Object.assign(new Error('nf'), { status: 44 }); return `${v}\n` }
    const [, acct, key] = /^add-generic-password -s 'boathouse\.vault' -a '(\w+)' -w '(.+)'\n$/.exec(a[0] === '-i' ? input! : '')!
    kc.set(acct!, key!)
    return ''
  }
  try {
    resetKeys()
    const legacy = upsert(s.ctx, { name: 'old', value: 'legacy-value-1234' })
    deps.enabled = () => false
    const v1 = sealV(s.ctx, 'x')
    assert.match(v1, /^v1:/)
    deps.enabled = () => true
    resetKeys()
    const k1 = sealV(s.ctx, 'hello')
    assert.match(k1, /^k1:/)
    assert.equal(kc.size, 1)
    assert.ok(!calls.flat().join(' ').includes([...kc.values()][0]!)) // never in argv, where `ps` shows it
    assert.equal(openV(s.ctx, k1), 'hello')
    assert.equal(openV(s.ctx, v1), 'x')
    resetKeys() // a restart reads the same key back instead of making another
    assert.equal(openV(s.ctx, k1), 'hello')
    assert.equal(kc.size, 1)
    assert.ok(legacy.sealed.startsWith('v1:') || legacy.sealed.startsWith('k1:'))
    // locked/denied keychain (not "not found"): no new key is added, seal falls back to the file key
    resetKeys(); kc.clear(); calls.length = 0
    deps.sec = (a) => { calls.push(a); throw Object.assign(new Error('denied'), { status: 51 }) }
    assert.match(sealV(s.ctx, 'y'), /^v1:/)
    assert.ok(calls.length && calls.every((a) => a[0] === 'find-generic-password'))
    assert.throws(() => openV(s.ctx, k1), /Keychain/)
    assert.ok(calls.every((a) => !a.join(' ').includes(s.root))) // the account is a hash, not the path
  } finally { Object.assign(deps, orig); resetKeys(); s.cleanup() }
})

test('1Password: ref validated, read at use time, never stored, scrubbed', async () => {
  const s = setup()
  const orig = deps.op
  try {
    assert.throws(() => upsert(s.ctx, { name: 'o', kind: 'password', ref: 'https://x' }), /op:\/\//)
    assert.throws(() => upsert(s.ctx, { name: 'o', kind: 'password', ref: `op://${'a'.repeat(500)}` }), /op:\/\//)
    assert.throws(() => upsert(s.ctx, { name: 'o', kind: 'login', ref: 'op://v/i/f' }), /one value/)
    const o = upsert(s.ctx, { name: 'op1', kind: 'password', ref: 'op://Private/GitHub/password', tools: ['box_shell'], useWithoutAsking: true })
    assert.equal(o.source, 'op')
    assert.equal(o.sealed, '')
    assert.equal(JSON.stringify(o).includes(PW), false)
    const reads: string[] = []
    deps.op = async (ref) => (reads.push(ref), PW)
    assert.equal(s.ctx.vault!.scrubAll!(`x ${PW}`), `x ${PW}`) // nothing cached yet
    const r = await s.ctx.vault!.resolve(s.call(box, { command: 'echo {{vault:op1}}' }))
    assert.equal(r.input.command, `echo ${PW}`)
    assert.deepEqual(reads, ['op://Private/GitHub/password'])
    assert.ok(!s.ctx.vault!.scrub(`got ${PW}`, r.used).includes(PW))
    assert.ok(!s.ctx.vault!.scrubAll!(`got ${PW}`).includes(PW)) // cached for the call
    assert.ok(!JSON.stringify(secrets(s.ctx).list()).includes(PW))
    // an unreachable op surfaces as an error without a value
    deps.op = async () => { throw new Error('op not signed in') }
    await assert.rejects(s.ctx.vault!.resolve(s.call(box, { command: '{{vault:op1}}' })), /not signed in/)
  } finally { deps.op = orig; s.cleanup() }
})

function fakeBrowser(url = 'https://github.com/login', o: { focused?: boolean } = {}) {
  const sent: { method: string; params?: Record<string, unknown>; sid?: string }[] = []
  const cdp: CdpClient = {
    async send(method, params, sid) {
      sent.push({ method, params: params as Record<string, unknown>, sid })
      if (method === 'Target.getTargets') return { targetInfos: [{ type: 'page', targetId: 'T', url }] }
      if (method === 'Target.attachToTarget') return { sessionId: 'S' }
      if (method === 'Runtime.evaluate') return { result: { value: String((params as { expression: string }).expression).includes('screenX') ? [5, 100] : o.focused ?? true } }
      return {}
    },
    close() { sent.push({ method: 'close' }) },
  }
  return { sent, browser: { cdp: async () => cdp } }
}
const useBrowser = (ctx: Ctx, b: unknown) => { const orig = ctx.slots.get.bind(ctx.slots); ctx.slots.get = ((slot: string, w: never) => (slot === 'browser' ? b : orig(slot as never, w))) as never }

test('vault_fill: types the field on an allowed site, result and logs never hold the value', async () => {
  const s = setup()
  try {
    s.add()
    const fb = fakeBrowser()
    useBrowser(s.ctx, fb.browser)
    const res = await fill.run({ name: 'site', field: 'password' }, s.call(fill, { name: 'site', field: 'password' }) as never)
    assert.equal(res, 'Filled password for site on github.com')
    const ins = fb.sent.filter((x) => x.method === 'Input.insertText')
    assert.deepEqual(ins.map((x) => [x.params?.text, x.sid]), [[PW, 'S']])
    assert.ok(!fb.sent.some((x) => x.method === 'Input.dispatchMouseEvent')) // no ref: the focused field
    assert.equal(fb.sent.at(-1)!.method, 'close')
    // default field is the password; a ref clicks the page-map point in viewport pixels
    rememberElements(s.agent.id, [{ n: 2, bbox: [100, 300, 40, 20] }])
    await fill.run({ name: 'site', ref: 2 }, s.call(fill, { name: 'site', ref: 2 }) as never)
    const clicks = fb.sent.filter((x) => x.method === 'Input.dispatchMouseEvent').map((x) => [x.params?.type, x.params?.x, x.params?.y])
    assert.deepEqual(clicks, [['mousePressed', 115, 210], ['mouseReleased', 115, 210]])
    // the audit row names the tool, host and field
    const use = s.ctx.audit.list({ kinds: ['vault_use'] }).filter((e) => (e.data as { tool?: string }).tool === 'vault_fill')
    assert.equal(use.length, 2)
    assert.deepEqual([(use[0]!.data as Record<string, unknown>).host, (use[0]!.data as Record<string, unknown>).field], ['github.com', 'password'])
    const all = rows(s.ctx, s.root) + JSON.stringify(res) + s.ctx.vault!.scrubAll!(`echo ${PW}`)
    assert.ok(!all.includes(PW))
  } finally { s.cleanup() }
})

test('vault_fill: wrong site, no browser, nothing focused, missing field, unlisted kind', async () => {
  const s = setup()
  try {
    s.add()
    s.add({ name: 'key', kind: 'api_key', fields: undefined, value: 'sk-abcdef123456', sites: [] })
    const run = (i: Record<string, unknown>) => fill.run(i, s.call(fill, i) as never)
    useBrowser(s.ctx, fakeBrowser('https://evil.example/login').browser)
    await assert.rejects(run({ name: 'site' }), /not allowed for evil.example/)
    assert.equal(s.ctx.audit.list({ kinds: ['vault_use'] }).length, 0) // refused before any approval or use
    useBrowser(s.ctx, { cdp: async () => null })
    await assert.rejects(run({ name: 'site' }), /browser is not running/)
    const f = fakeBrowser('https://github.com/login', { focused: false })
    useBrowser(s.ctx, f.browser)
    await assert.rejects(run({ name: 'site' }), /No text field is focused/)
    assert.ok(!f.sent.some((x) => x.method === 'Input.insertText'))
    await assert.rejects(run({ name: 'site', field: 'cvc' }), /no field 'cvc'/)
    await assert.rejects(run({ name: 'nope' }), /does not exist/)
    await assert.rejects(run({ name: 'key' }), /not allowed for vault_fill/)
    await assert.rejects(run({ name: 'site', ref: 9 }), /No element \[9\]/)
  } finally { s.cleanup() }
})

test('vault_fill: a login with no sites defaults to its url host (and www.)', async () => {
  const s = setup()
  try {
    s.add({ sites: [] })
    const run = () => fill.run({ name: 'site' }, s.call(fill, { name: 'site' }) as never)
    useBrowser(s.ctx, fakeBrowser('https://evil-github.com/login').browser)
    await assert.rejects(run(), /not allowed for evil-github.com/)
    useBrowser(s.ctx, fakeBrowser('https://sub.github.com/login').browser)
    await assert.rejects(run(), /not allowed for sub.github.com/)
    useBrowser(s.ctx, fakeBrowser('https://github.com/login').browser)
    assert.equal(await run(), 'Filled password for site on github.com')
    useBrowser(s.ctx, fakeBrowser('https://www.github.com/').browser)
    assert.equal(await run(), 'Filled password for site on www.github.com')
    // no sites and no url: unchanged (any site)
    s.add({ name: 'free', sites: [], fields: { username: 'nate', password: PW } })
    useBrowser(s.ctx, fakeBrowser('https://evil.example/').browser)
    assert.match(await fill.run({ name: 'free' }, s.call(fill, { name: 'free' }) as never) as string, /^Filled password/)
  } finally { s.cleanup() }
})

test('audit.list kinds filter and GET /api/vault/log', async () => {
  const s = setup()
  try {
    s.ctx.audit.log('other', undefined, {})
    s.ctx.audit.log('vault_use', s.agent.id, { name: 'site', tool: 'vault_fill', host: 'github.com', field: 'password', authorizedBy: 'standing', strength: 'normal' })
    s.ctx.audit.log('vault_save', undefined, { name: 'site', kind: 'login' })
    s.ctx.audit.log('vault_use', 'someone-else', { name: 'x' })
    assert.deepEqual(s.ctx.audit.list({ kinds: ['vault_save'] }).map((e) => e.kind), ['vault_save'])
    assert.deepEqual(s.ctx.audit.list({ kinds: ['vault_use', 'vault_save'], agentId: s.agent.id }).map((e) => e.kind), ['vault_use'])
    assert.equal(s.ctx.audit.list({ kinds: [] }).length, 4)
    const log = (await (await createApp(s.ctx, 'tok').request('/api/vault/log?limit=10', { headers: auth })).json()) as Record<string, unknown>[]
    assert.deepEqual(log.map((r) => r.kind), ['vault_use', 'vault_save', 'vault_use'])
    assert.deepEqual([log[2]!.agentName, log[2]!.tool, log[2]!.host, log[2]!.field, log[2]!.authorizedBy], [s.agent.name, 'vault_fill', 'github.com', 'password', 'standing'])
    assert.ok(!JSON.stringify(log).includes('strength'))
  } finally { s.cleanup() }
})

test('routes: structured save, op status, and a vault_request card that carries fields', async () => {
  const s = setup()
  const orig = deps.opInstalled
  try {
    deps.opInstalled = async () => false
    const app = createApp(s.ctx, 'tok')
    const j = (url: string, b: object, method = 'POST') => app.request(url, { method, headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(b) })
    assert.deepEqual(await (await app.request('/api/vault/op', { headers: auth })).json(), { installed: false })
    const r = await j('/api/vault', { name: 'gh', kind: 'login', fields: { username: 'nate', password: PW }, tools: [] })
    assert.equal(r.status, 200)
    const text = await r.text()
    assert.ok(!text.includes(PW) && !text.includes('sealed'))
    assert.match(text, /"fields":\["username","password"\]/)
    assert.equal((await j('/api/vault', { name: 'o', kind: 'password', ref: 'op://V/I/f' })).status, 200)
    assert.equal(byName(s.ctx, 'o')!.source, 'op')
    assert.equal((await j('/api/vault', { name: 'bad', kind: 'login', fields: { x: '1' } })).status, 400)
    // reveal text for a structured secret is field lines
    assert.equal(valueOf(s.ctx, byName(s.ctx, 'gh')!), `username: nate\npassword: ${PW}`)
    // request card
    const id = 'req1'
    requests.set(id, { agentId: s.agent.id, name: 'card1', kind: 'card', note: '', tools: [], sites: [], saved: false })
    s.ctx.approvals.isPending = () => true
    s.ctx.approvals.resolve = () => undefined as never
    const q = await j(`/api/vault/requests/${id}`, { fields: { number: '4242424242424242', cvc: '999' } })
    assert.equal(q.status, 200)
    assert.deepEqual(byName(s.ctx, 'card1')!.fields, ['number', 'cvc'])
    assert.ok(!(await q.clone().text()).includes('4242424242424242'))
    requests.delete(id)
  } finally { deps.opInstalled = orig; s.cleanup() }
})
