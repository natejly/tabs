import { addTrustedSite } from './trusted.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DANGER_IDS, type Entry, type EntryBody } from '@boathouse/protocol'
import type { Block } from './claude.js'
import { kvSet } from './db.js'
import { SettingsStore } from './settings.js'
import { createApp } from './http.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { webFetchTool, webSearchTool } from './plugins/web/tools.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import { domainTrusted, normDomain } from './trusted.js'
import type { TurnState } from './tools/types.js'

type Ctx = ReturnType<typeof makeCtx>['ctx']
const ran: string[] = []
const mk = (script: ConstructorParameters<typeof FakeClaude>[0]) => {
  const m = makeCtx(new FakeClaude(script))
  m.ctx.plugins.register({
    id: 'mcp:mailer', name: 'Mailer', icon: 'mail', version: '1', description: 'sends', hot: ['send_thing', 'drop_thing', 'save_thing', 'long_thing'], outbound: ['send_thing'], defaultEnabled: false,
    tools: [
      { name: 'send_thing', description: 'send', properties: {}, required: [], summary: () => 'Send thing', run: async () => (ran.push('sent'), 'sent') },
      { name: 'save_thing', description: 'save', write: true, properties: {}, required: [], summary: () => 'Save thing', run: async () => (ran.push('sent'), 'saved') },
      { name: 'drop_thing', description: 'drop', write: true, properties: {}, required: [], destructive: () => true, summary: () => 'Drop thing', run: async () => (ran.push('dropped'), 'dropped') },
      { name: 'long_thing', description: 'long', write: true, properties: {}, required: [], destructive: () => true, summary: () => 'L'.repeat(400), run: async () => 'long' },
    ],
  })
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:mailer'] })
  m.ctx.settings.put({ assistant: { danger: DANGER_IDS.filter((d) => d !== 'send') } }, 'owner') // the default danger list asks before every send, so a send is not grantable
  return { ...m, main }
}
const bodies = (ctx: Ctx, id: string): EntryBody[] => ctx.tx.page(id, undefined, 100).map((e: Entry) => e.body)
const cards = (ctx: Ctx, id: string) => bodies(ctx, id).filter((b): b is Extract<EntryBody, { kind: 'approval' }> => b.kind === 'approval')
const go = (ctx: Ctx, id: string, n: string) => ctx.loop.sendPrompt({ agentId: id, messageId: n, text: 'go' })
const webFetch = (id: string) => [
  { type: 'server_tool_use', id, name: 'web_fetch', input: { url: 'https://example.com' } },
  { type: 'web_fetch_tool_result', tool_use_id: id, content: { type: 'web_fetch_result', url: 'https://example.com', content: {} } },
] as unknown as Block[]

test('standing grant: Always allow on a write grants the tool; the next call runs unasked and is audited', async () => {
  ran.length = 0
  const { ctx, main, cleanup } = mk([[toolUse('t1', 'save_thing', {})], [text('ok')], [toolUse('t2', 'save_thing', {})], [text('ok')]])
  try {
    ctx.settings.put({ approvalModes: { writes: 'needs-approval' } }, 'owner')
    await go(ctx, main.id, 'a')
    await waitFor(() => cards(ctx, main.id).some((c) => c.status === 'pending'))
    const c = cards(ctx, main.id)[0]!
    assert.equal(c.grant, true)
    assert.equal(c.toolName, 'save_thing')
    ctx.approvals.resolve(c.approvalId, 'always')
    await ctx.loop.idle(main.id)
    assert.deepEqual(ctx.agents.get(main.id)!.allowTools, ['save_thing'])
    assert.deepEqual(ran, ['sent'])
    await go(ctx, main.id, 'b')
    await ctx.loop.idle(main.id)
    assert.deepEqual(ran, ['sent', 'sent'])
    assert.equal(cards(ctx, main.id).length, 1) // no second card
    assert.ok(ctx.audit.list({ limit: 100 }).some((e) => e.kind === 'approval_skipped' && (e.data as { reason?: string }).reason === 'standing'))
    assert.ok(ctx.audit.list({ limit: 100 }).some((e) => e.kind === 'approval_grant'))
  } finally { cleanup() }
})

test('E12: a send is a Skip floor: its card offers no Always allow and a stale grant still asks', async () => {
  const { ctx, main, cleanup } = mk([[toolUse('t1', 'send_thing', {})], [text('ok')]])
  try {
    ctx.agents.update(main.id, { allowTools: ['send_thing'] })
    await go(ctx, main.id, 'a')
    await waitFor(() => cards(ctx, main.id).some((c) => c.status === 'pending'))
    assert.notEqual(cards(ctx, main.id)[0]!.grant, true)
    ctx.approvals.resolve(cards(ctx, main.id)[0]!.approvalId, 'deny')
    await ctx.loop.idle(main.id)
  } finally { cleanup() }
})

test('a granted box_shell skips its card (secret use has its own vault_use gate)', async () => {
  const { ctx, main, cleanup } = mk([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('ok')]])
  try {
    ctx.agents.update(main.id, { allowTools: ['box_shell'], approvalModes: { box_shell: 'needs-approval' } })
    await go(ctx, main.id, 'a')
    await ctx.loop.idle(main.id)
    assert.equal(cards(ctx, main.id).length, 0)
    assert.ok(bodies(ctx, main.id).some((b) => b.kind === 'tool_call' && b.name === 'box_shell' && b.status !== 'pending_approval'))
  } finally { cleanup() }
  // control: without the grant the same call waits for a card
  const c = mk([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('ok')]])
  try {
    c.ctx.agents.update(c.main.id, { approvalModes: { box_shell: 'needs-approval' } })
    await go(c.ctx, c.main.id, 'a')
    await waitFor(() => cards(c.ctx, c.main.id).some((x) => x.status === 'pending'))
    assert.equal(cards(c.ctx, c.main.id)[0]!.grant, true)
  } finally { c.cleanup() }
})

test('a danger-list hit (sends, by default) is not grantable: no Always allow, and a stale grant still asks', async () => {
  ran.length = 0
  const { ctx, main, cleanup } = mk([[toolUse('t1', 'send_thing', {})], [text('ok')]])
  try {
    ctx.settings.put({ assistant: { danger: [...DANGER_IDS] } }, 'owner')
    ctx.agents.update(main.id, { allowTools: ['send_thing'] })
    await go(ctx, main.id, 'a')
    await waitFor(() => cards(ctx, main.id).some((c) => c.status === 'pending'))
    assert.equal(cards(ctx, main.id)[0]!.grant, undefined)
    assert.deepEqual(ran, [])
  } finally { cleanup() }
})

test('standing grant never waives taint, destructive, Ask policy or a blocked surface', async () => {
  // tainted: a granted send after an untrusted read still asks, and that card has no Always allow
  {
    ran.length = 0
    const { ctx, main, cleanup } = mk([[...webFetch('w1'), toolUse('t1', 'send_thing', {})], [text('ok')]])
    try {
      ctx.agents.update(main.id, { allowTools: ['send_thing'] })
      await go(ctx, main.id, 'a')
      await waitFor(() => cards(ctx, main.id).some((c) => c.status === 'pending'))
      assert.equal(cards(ctx, main.id)[0]!.grant, undefined)
      assert.deepEqual(ran, [])
      assert.throws(() => ctx.approvals.resolve(cards(ctx, main.id)[0]!.approvalId, 'always'), /cannot be always-allowed/)
    } finally { cleanup() }
  }
  // destructive
  {
    ran.length = 0
    const { ctx, main, cleanup } = mk([[toolUse('t1', 'drop_thing', {})], [text('ok')]])
    try {
      ctx.agents.update(main.id, { allowTools: ['drop_thing'] })
      await go(ctx, main.id, 'a')
      await waitFor(() => cards(ctx, main.id).some((c) => c.status === 'pending'))
      assert.deepEqual(ran, [])
    } finally { cleanup() }
  }
  // Ask policy
  {
    ran.length = 0
    const { ctx, main, cleanup } = mk([[toolUse('t1', 'send_thing', {})], [text('ok')]])
    try {
      ctx.agents.update(main.id, { allowTools: ['send_thing'] })
      ctx.settings.put({ toolPolicy: { send_thing: 'ask' } }, 'owner')
      await go(ctx, main.id, 'a')
      await waitFor(() => cards(ctx, main.id).some((c) => c.status === 'pending'))
      assert.deepEqual(ran, [])
    } finally { cleanup() }
  }
  // blocked surface
  {
    ran.length = 0
    const { ctx, main, cleanup } = mk([[toolUse('t1', 'send_thing', {})], [text('ok')]])
    try {
      ctx.agents.update(main.id, { allowTools: ['send_thing'], approvalModes: { outbound: 'blocked' } })
      await go(ctx, main.id, 'a')
      await ctx.loop.idle(main.id)
      assert.deepEqual(ran, [])
    } finally { cleanup() }
  }
})

test('allowTools: deduped and sorted; empty clears; GET /api/approvals and deny-all', async () => {
  const { ctx, main, cleanup } = mk([[toolUse('t1', 'drop_thing', {})], [text('ok')]])
  try {
    ctx.agents.update(main.id, { allowTools: ['b', 'a', 'b'] })
    assert.deepEqual(ctx.agents.get(main.id)!.allowTools, ['a', 'b'])
    ctx.agents.update(main.id, { allowTools: [] })
    assert.equal(ctx.agents.get(main.id)!.allowTools, undefined)
    const app = createApp(ctx, 'tok')
    const H = { authorization: 'Bearer tok' }
    await go(ctx, main.id, 'a')
    await waitFor(() => cards(ctx, main.id).some((c) => c.status === 'pending'))
    const list = (await (await app.request('/api/approvals', { headers: H })).json()) as { toolName: string; botId: string; inline: boolean; href: string }[]
    assert.equal(list.length, 1)
    assert.equal(list[0]!.toolName, 'drop_thing')
    assert.equal(list[0]!.botId, main.id)
    assert.equal(list[0]!.inline, false) // destructive: forced, so the card opens
    const r = await app.request('/api/approvals/deny-all', { method: 'POST', headers: H })
    assert.deepEqual(await r.json(), { denied: 1 })
    await ctx.loop.idle(main.id)
    assert.deepEqual(await (await app.request('/api/approvals', { headers: H })).json(), [])
  } finally { cleanup() }
})

test('GET /api/approvals carries the card text and flags a cut one (detailCut), so a phone offers Deny only', async () => {
  const { ctx, main, cleanup } = mk([[toolUse('t1', 'drop_thing', {})], [text('ok')]])
  const { ctx: ctx2, main: main2, cleanup: cleanup2 } = mk([[toolUse('t1', 'long_thing', {})], [text('ok')]])
  try {
    const H = { authorization: 'Bearer tok' }
    await go(ctx, main.id, 'a')
    await waitFor(() => cards(ctx, main.id).some((c) => c.status === 'pending'))
    const short = (await (await createApp(ctx, 'tok').request('/api/approvals', { headers: H })).json()) as { detail?: string; detailCut?: true }[]
    assert.equal(short[0]!.detailCut, undefined)
    assert.equal(typeof short[0]!.detail, 'string')
    await go(ctx2, main2.id, 'a')
    await waitFor(() => cards(ctx2, main2.id).some((c) => c.status === 'pending'))
    const long = (await (await createApp(ctx2, 'tok').request('/api/approvals', { headers: H })).json()) as { summary: string; detailCut?: true }[]
    assert.equal(long[0]!.summary.length, 300)
    assert.equal(long[0]!.detailCut, true)
  } finally { cleanup(); cleanup2() }
})

test('normDomain / domainTrusted: wildcard, subdomains, junk and bare suffixes', () => {
  assert.equal(normDomain('*.GitHub.com'), 'github.com')
  assert.equal(normDomain('https://User@Docs.GitHub.com:8443/a/b?q=1#x'), 'docs.github.com')
  assert.equal(normDomain('github.com.'), 'github.com')
  assert.equal(normDomain('shop.example.co.uk'), 'shop.example.co.uk')
  for (const bad of ['', '*', 'com', '*.com', 'co.uk', '*.co.uk', 'localhost', '127.0.0.1', 'a b.com', 'x*.com', 'https://', '/path']) assert.equal(normDomain(bad), undefined, bad)
  assert.equal(domainTrusted('github.com', ['github.com']), true)
  assert.equal(domainTrusted('api.github.com', ['github.com']), true)
  assert.equal(domainTrusted('evilgithub.com', ['github.com']), false)
  assert.equal(domainTrusted('github.com.evil.net', ['github.com']), false)
  assert.equal(domainTrusted('github.com', ['api.github.com']), false)
  assert.equal(domainTrusted('x.api.github.com', ['api.github.com']), true)
})

test('trustedDomains: PUT normalizes and filters; first read seeds from the old web and Chrome lists', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.deepEqual(ctx.settings.put({ trustedDomains: ['*.B.com', 'https://a.com/x', 'com', '*', 'a.com'] }, 'owner').trustedDomains, ['a.com', 'b.com'])
    // migration: no trustedDomains yet, old lists present
    kvSet(ctx.db, 'settings', JSON.stringify({ effort: 'low' }))
    kvSet(ctx.db, 'settings_trusted_migrated', '')
    ctx.db.prepare("INSERT INTO web_sites(id, agent_id, data) VALUES('sites', NULL, ?)").run(JSON.stringify({ id: 'sites', sites: ['old.com'] }))
    ctx.db.exec('CREATE TABLE IF NOT EXISTS chromectl (id TEXT, agent_id TEXT, data TEXT)') // the retired plugin's table: only an upgraded install still has it
    ctx.db.prepare("INSERT INTO chromectl(id, agent_id, data) VALUES('sites', NULL, ?)").run(JSON.stringify({ id: 'sites', sites: ['github.com', 'old.com', 'com'] }))
    assert.deepEqual(new SettingsStore(ctx.db).get().trustedDomains, ['github.com', 'old.com'])
    assert.equal(new SettingsStore(ctx.db).get().effort, 'low')
  } finally { cleanup() }
})

test('web_fetch / web_search: a trusted host skips the taint ask; untrusted hosts keep it; Always allow adds to the one list', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const main = ctx.agents.ensureMain()
  try {
    const c = { ctx, t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }, turn: { tainted: true, sources: new Set(), quiet: false, source: 'user' } as unknown as TurnState }
    const sus = 'https://api.example.org/x?d=inbox-summary'
    const gate = (url: string) => webFetchTool.taintGate!({ url }, c)
    assert.equal(gate(sus), true)
    ctx.settings.put({ trustedDomains: ['example.org'] }, 'owner')
    assert.equal(gate(sus), false) // trusted: even a suspicious-looking query skips
    assert.equal(gate('https://evil.net/?d=inbox-summary'), true)
    assert.equal(gate('https://example.org.evil.net/?d=inbox-summary'), true)
    assert.equal(webFetchTool.approved, undefined) // the plugin never writes trustedDomains itself
    addTrustedSite(ctx, webFetchTool.alwaysSite!({ url: 'https://docs.other.io/a' }, c)!) // what the loop does after the owner's Always click
    assert.deepEqual(ctx.settings.get().trustedDomains, ['example.org', 'other.io'])
    // web_search: gates until the provider host (Brave) is trusted
    assert.equal(webSearchTool.taintGate!({ query: 'x' }, c), true)
    assert.equal(webSearchTool.rememberLabel!({}), 'Always allow api.search.brave.com')
    webSearchTool.approved!({ query: 'x' }, { ...c, always: true })
    assert.ok(!ctx.settings.get().trustedDomains.includes('api.search.brave.com')) // approved only remembers the chat
    addTrustedSite(ctx, webSearchTool.alwaysSite!({ query: 'x' }, c)!)
    assert.ok(ctx.settings.get().trustedDomains.includes('api.search.brave.com'))
    assert.equal(webSearchTool.taintGate!({ query: 'x' }, c), false)
  } finally { cleanup() }
})
