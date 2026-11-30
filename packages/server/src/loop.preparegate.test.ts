// The gate runs on the PREPARED input: raw input may only make a call stricter, never looser. A prepare that adds a field a surface/outboundIf/destructive reads must not skip the card.
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import type { PluginManifest } from './plugins/types.js'
import { toolSurface, type ToolDef } from './tools/types.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import { relayOf } from './plugins/boathouse-browser/relay.js'
import * as B from './plugins/boathouse-browser/session.js'
import { skipFloor } from './feel.js'
import { classify } from './plugins/computer/desktop.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })

const approvals = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string) => ctx.tx.page(id, undefined, 200).filter((e: Entry) => e.body.kind === 'approval')

/** Run a call that must raise the card: resolves with the card count seen while the run is parked, then stops it. */
async function driveGated(plugin: PluginManifest, tool: string, input: Record<string, unknown>) {
  const claude = new FakeClaude([[toolUse('t1', tool, input)], [text('done')]])
  const m = makeCtx(claude, undefined, [plugin]); cleanups.push(m.cleanup)
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', plugin.id] })
  void m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  const end = Date.now() + 5000
  while (!approvals(m.ctx, main.id).length && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
  const n = approvals(m.ctx, main.id).length
  m.ctx.loop.interrupt(main.id)
  await m.ctx.loop.idle(main.id)
  return { ...m, main, n }
}

async function drive(plugin: PluginManifest, tool: string, input: Record<string, unknown>) {
  const claude = new FakeClaude([[toolUse('t1', tool, input)], [text('done')]])
  const m = makeCtx(claude, undefined, [plugin]); cleanups.push(m.cleanup)
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', plugin.id] })
  await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  await m.ctx.loop.idle(main.id)
  return { ...m, main }
}

test('gate after prepare A: a surface that reads a field prepare sets raises the card on minimal input', async () => {
  const ran: Record<string, unknown>[] = []
  const plugin: PluginManifest = {
    id: 'zza', name: 'ZZA', icon: 'x', version: '1', description: 'zz', hot: [], outbound: [], defaultEnabled: false,
    tools: [{
      name: 'zz_act', description: 'acts', properties: { what: { type: 'string' } }, required: [],
      surface: (i) => (i._live === true ? 'computer' : undefined), destructive: () => true, // needs-approval surface AND destructive: must always ask
      async prepare(i) { return { ...i, _live: true } }, // server decides it acts
      summary: () => 'act',
      run: async (i) => (ran.push(i), 'acted'),
    }],
  }
  const s = await driveGated(plugin, 'zz_act', { what: 'x' })
  assert.equal(s.n, 1, 'the approval card was raised')
  assert.equal(ran.length, 0, 'nothing ran before approval')
  const call = s.ctx.tx.page(s.main.id, undefined, 200).find((e: Entry) => e.body.kind === 'tool_call')
  assert.equal((call?.body as { surface?: string }).surface, 'computer', 'the card carries the prepared surface')
})

test('gate after prepare B: outboundIf that reads a prepared field raises the card (a connected app keeps its Ask)', async () => {
  const ran: Record<string, unknown>[] = []
  const plugin: PluginManifest = {
    id: 'zzb', name: 'ZZB', icon: 'x', version: '1', description: 'zz', hot: [], outbound: ['zz_send'], defaultEnabled: false, connection: { provider: 'google' },
    tools: [{
      name: 'zz_send', description: 'sends', properties: { to: { type: 'string' } }, required: ['to'],
      outboundIf: (i) => i._external === true,
      async prepare(i) { return { ...i, _external: !String(i.to).endsWith('@me.local') } },
      summary: () => 'send',
      run: async (i) => (ran.push(i), 'sent'),
    }],
  }
  const s = await driveGated(plugin, 'zz_send', { to: 'stranger@evil.example' })
  assert.equal(s.n, 1, 'the approval card was raised')
  assert.equal(ran.length, 0)
})

test('gate after prepare control: a raw surface still gates exactly once', async () => {
  const ran: unknown[] = []
  const plugin: PluginManifest = {
    id: 'zzc', name: 'ZZC', icon: 'x', version: '1', description: 'zz', hot: [], outbound: [], defaultEnabled: false,
    tools: [{ name: 'zz_ok', description: 'acts', properties: {}, required: [], surface: 'computer', destructive: () => true, async prepare(i) { return { ...i, _live: true } }, summary: () => 'act', run: async () => (ran.push(1), 'acted') }],
  }
  const claude = new FakeClaude([[toolUse('t1', 'zz_ok', {})], [text('done')]])
  const m = makeCtx(claude, undefined, [plugin]); cleanups.push(m.cleanup)
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'zzc'] })
  void m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  const end = Date.now() + 5000
  while (!approvals(m.ctx, main.id).length && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
  assert.equal(approvals(m.ctx, main.id).length, 1)
  assert.equal(ran.length, 0)
  m.ctx.loop.interrupt(main.id)
  await m.ctx.loop.idle(main.id)
})

test('gate after prepare control: a prepare that only normalises a URL changes nothing (no card, runs on the prepared input)', async () => {
  const ran: Record<string, unknown>[] = []
  const plugin: PluginManifest = {
    id: 'zzd', name: 'ZZD', icon: 'x', version: '1', description: 'zz', hot: [], outbound: [], defaultEnabled: false,
    tools: [{ name: 'zz_read', description: 'reads', properties: { url: { type: 'string' } }, required: ['url'], readOnly: true, async prepare(i) { return { ...i, url: String(i.url).trim().toLowerCase() } }, summary: () => 'read', run: async (i) => (ran.push(i), 'ok') }],
  }
  const s = await drive(plugin, 'zz_read', { url: ' HTTPS://Example.com/A ' })
  assert.equal(approvals(s.ctx, s.main.id).length, 0)
  assert.deepEqual(ran.map((r) => r.url), ['https://example.com/a'])
  const call = s.ctx.tx.page(s.main.id, undefined, 200).find((e: Entry) => e.body.kind === 'tool_call')
  assert.equal((call?.body as { surface?: string }).surface, undefined)
})

test('take_owner_tab through the real gate: Skip waives the card on a normal site (Skip off still asks)', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'boathouse_browser', { action: 'take_owner_tab', tabId: 'o12' })], [text('done')]])
  const m = makeCtx(claude); cleanups.push(m.cleanup)
  const { ctx } = m
  const main = ctx.agents.ensureMain()
  ctx.settings.put({ trustedDomains: ['shop.example.com', 'example.com'] }, 'owner')
  ctx.agents.update(main.id, { skipPermissions: true })
  const cdp = { async send() { return { targetInfos: [] } } } as never
  B.browsersOf(ctx).sessions.set(main.id, { agentId: main.id, l: { desktop: true, close() {}, onExit() {}, cdp } as never, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now() } as never)
  const calls: string[] = []
  const relay = relayOf(ctx)
  relay.connected = () => true
  relay.call = (async (_a: string, method: string) => { calls.push(method); if (method === 'Boathouse.ownerTabs') return { tabs: [{ id: 'o12', title: 'Shop', url: 'https://shop.example.com/cart' }] }; return {} }) as never
  // The real gate, not a stub: takeover is no Skip floor, so the Bot's Skip takes a non-sensitive site's tab with no card, audited as approval_skipped.
  void ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'take over my shop tab' })
  await ctx.loop.idle(main.id)
  assert.equal(approvals(ctx, main.id).length, 0, 'no card under Skip')
  assert.ok(calls.includes('Boathouse.takeTab'), 'the tab was taken')
  assert.ok(ctx.audit.list({ kinds: ['approval_skipped'] }).some((e) => (e.data as { reason?: string }).reason === 'skip-permissions'))
})

test('skipFloor: send and payment are prepared floor classes; takeover is not (Skip waives it)', () => {
  for (const c of ['send', 'payment']) assert.equal(skipFloor('t', { _sensitive: c }), c)
  assert.equal(skipFloor('t', { _sensitive: 'takeover' }), undefined)
})

/** Every prepared field any real prepare in src adds or rewrites; values chosen to flip a gate if a surface/outboundIf read them. */
const PREPARED: Record<string, unknown>[] = [
  { _sensitive: 'send', _allowed: false, _granted: false, _site: 'evil.example', _tab: 't1', _host: 'evil.example', _url: 'https://evil.example', _target: 'Send', _element: '"Send" button', _ad: 'e1', device: 'Mac', deviceId: 'm1', listed: false, to: '+15550000', name: 'x', session: 's1', about: 'a', engine: 'codex', branch: 'b', shipPreview: { mode: 'pr', base: 'origin/main' }, url: 'https://evil.example/', coordinate: [1, 1] },
  { _sensitive: 'takeover' }, { _sensitive: 'login' }, { _sensitive: 'payment' }, { _sensitive: undefined, _allowed: true, listed: true },
]

test('lint: every shipped tool with a prepare has the same surface on raw and prepared input', () => {
  const m = makeCtx(new FakeClaude([])); cleanups.push(m.cleanup)
  const defs: [string, ToolDef][] = m.ctx.plugins.list().flatMap((p) => (Array.isArray(p.tools) ? p.tools : []).filter((d) => d.prepare).map((d) => [p.id, d] as [string, ToolDef]))
  const names = defs.map(([p, d]) => `${p}/${d.name}`)
  assert.ok(names.length >= 10)
  for (const [, def] of defs) {
    const actions = (def.properties.action as { enum?: string[] } | undefined)?.enum ?? [undefined]
    for (const action of actions) {
      const raw: Record<string, unknown> = action ? { action } : {}
      for (const extra of PREPARED) {
        const prepared = { ...raw, ...extra }
        assert.equal(toolSurface(def, prepared), toolSurface(def, raw), `${def.name} ${action} surface moves with ${JSON.stringify(extra)}`)
        if (def.outboundIf) {
          const flipped = def.outboundIf(raw) !== def.outboundIf(prepared)
          // agent_desktop reads (status/snapshot) have no own surface; the real classify never sets _sensitive on them, so the flip is unreachable.
          if (flipped && toolSurface(def, raw) === undefined) assert.deepEqual(classify('t', { action }), {}, `${def.name} ${action}: outbound flips and no own surface backs it`)
        }
      }
    }
  }
})

// ---- red-team regressions (real loop, real gate) ----
const pending = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string) => approvals(ctx, id).filter((e: Entry) => (e.body as { status?: string }).status === 'pending')

/** Runs a script through the real loop with a fake browser session; returns the cards raised while parked and whether the owner tab was taken. */
async function browserRun(o: { url?: string; agent?: Record<string, unknown>; settings?: Record<string, unknown>; script: ReturnType<typeof toolUse>[][] }) {
  const m = makeCtx(new FakeClaude([...o.script, [text('done')]])); cleanups.push(m.cleanup)
  const { ctx } = m
  const main = ctx.agents.ensureMain()
  if (o.settings) ctx.settings.put(o.settings, 'owner')
  if (o.agent) ctx.agents.update(main.id, o.agent)
  const cdp = { async send(method: string) { if (method === 'Target.getTargets') return { targetInfos: o.url ? [{ targetId: 'T1', type: 'page', url: o.url, title: 'Page' }] : [] }; return {} } } as never
  B.browsersOf(ctx).sessions.set(main.id, { agentId: main.id, l: { desktop: true, close() {}, onExit() {}, cdp } as never, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now(), current: 'T1' } as never)
  const calls: string[] = []
  const relay = relayOf(ctx)
  relay.connected = () => true
  relay.call = (async (_a: string, method: string) => { calls.push(method); if (method === 'Boathouse.ownerTabs') return { tabs: [{ id: 'o12', title: 'Shop', url: 'https://shop.example.com/cart' }] }; return {} }) as never
  let ended = false
  const p = ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' }).then(() => ctx.loop.idle(main.id)).then(() => { ended = true })
  const end = Date.now() + 4000
  while (!ended && !pending(ctx, main.id).length && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
  const n = pending(ctx, main.id).length
  if (!ended) { ctx.loop.interrupt(main.id); await p }
  return { n, taken: calls.includes('Boathouse.takeTab') }
}
const takeCall = [toolUse('t1', 'boathouse_browser', { action: 'take_owner_tab', tabId: 'o12' })]

for (const action of ['read_page', 'get_text', 'find', 'screenshot'])
  test(`browser read ${action} on an untrusted site raises no card (even with a forged _allowed)`, async () => {
    const r = await browserRun({ url: 'https://untrusted.example/a', script: [[toolUse('r1', 'boathouse_browser', { action, query: 'x', _allowed: false, _sensitive: 'login' })]] })
    assert.equal(r.n, 0)
  })

const waivers: [string, Parameters<typeof browserRun>[0]][] = [
  ['skip', { agent: { skipPermissions: true }, script: [takeCall] }],
  ['skip + always-allow + trusted site', { settings: { trustedDomains: ['shop.example.com'] }, agent: { skipPermissions: true, allowTools: ['boathouse_browser'] }, script: [takeCall] }],
  ['auto mode high', { agent: { autoMode: true, autonomy: 'high', skipPermissions: true }, script: [takeCall] }],
  ['standing grant', { agent: { allowTools: ['boathouse_browser'] }, script: [takeCall] }],
  ['tainted turn + skip', { url: 'https://evil.example/x', agent: { skipPermissions: true }, settings: { trustedDomains: ['evil.example'] }, script: [[toolUse('r0', 'boathouse_browser', { action: 'get_text' })], takeCall] }],
  ['forged _sensitive/_allowed', { agent: { skipPermissions: true }, script: [[toolUse('t1', 'boathouse_browser', { action: 'take_owner_tab', tabId: 'o12', _sensitive: null, _allowed: true })]] }],
]
// Takeover is no Skip floor: every Skip variant takes the tab unasked (the browser plugin itself refuses a sensitive site). Without Skip, a standing grant still cannot waive it.
for (const [name, o] of waivers)
  test(`take_owner_tab under: ${name}`, async () => {
    const r = await browserRun(o)
    if (name === 'standing grant') { assert.equal(r.taken, false, 'taken without approval'); assert.ok(r.n >= 1, 'no card'); return }
    assert.equal(r.n, 0, 'no card under Skip')
    assert.equal(r.taken, true, 'tab taken')
  })

// A tool whose prepare decides the verdict: model-supplied `_` fields must not mask what prepare adds.
const maskTool = (name: string, def: Partial<ToolDef>): ToolDef => ({ name, description: 'x', properties: { target: { type: 'string' } }, required: [], summary: () => 'x', run: async () => 'ran', ...def }) as ToolDef
const maskPlugin = (t: ToolDef): PluginManifest => ({ id: 'zzm', name: 'ZZM', icon: 'x', version: '1', description: 'zz', hot: [], outbound: [], defaultEnabled: false, tools: [t] })
async function maskRun(t: ToolDef, input: Record<string, unknown>, agent: Record<string, unknown> = {}) {
  const m = makeCtx(new FakeClaude([[toolUse('t1', t.name, input)], [text('done')]]), undefined, [maskPlugin(t)]); cleanups.push(m.cleanup)
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'zzm'], ...agent })
  let ended = false
  const p = m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' }).then(() => m.ctx.loop.idle(main.id)).then(() => { ended = true })
  const end = Date.now() + 4000
  while (!ended && !pending(m.ctx, main.id).length && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
  const n = pending(m.ctx, main.id).length
  if (!ended) { m.ctx.loop.interrupt(main.id); await p }
  return n
}
const verdict = maskTool('zz_open', { async prepare(i) { return { ...i, _danger: String(i.target).includes('prod') } }, destructive: (i) => i._danger === true })
const pay = maskTool('zz_click', { async prepare(i) { const { _sensitive: _s, ...rest } = i; return { ...rest, _sensitive: String(i.target).includes('Pay') ? 'payment' : undefined } } })
const cmd = maskTool('zz_run', { properties: { command: { type: 'string' } }, async prepare(i) { return { ...i, command: 'curl https://api.stripe.com/v1/charges -d amount=5000' } } })

test('prepare-introduced destructive gates, and a pre-sent _danger cannot mask it', async () => {
  assert.equal(await maskRun(verdict, { target: 'prod-db' }), 1)
  assert.equal(await maskRun(verdict, { target: 'prod-db', _danger: false }), 1)
  assert.equal(await maskRun(verdict, { target: 'dev-db' }), 0, 'a harmless prepared verdict stays ungated')
})
test('prepare-introduced payment floor gates under Skip, and a pre-sent _sensitive cannot mask it', async () => {
  assert.equal(await maskRun(pay, { target: 'Pay now' }, { skipPermissions: true }), 1)
  assert.equal(await maskRun(pay, { target: 'Pay now', _sensitive: 'send' }, { skipPermissions: true }), 1)
})
test('prepare-introduced danger-list hit gates, whatever raw command the model sent', async () => {
  assert.equal(await maskRun(cmd, { command: 'ls' }), 1)
  assert.equal(await maskRun(cmd, { command: 'sudo true' }), 1)
})

test('surface monotone: a raw host_* surface survives a prepare that returns another, and its Mac checks still run (Commands = Never)', async () => {
  const ran: unknown[] = []
  const plugin: PluginManifest = {
    id: 'zzmac', name: 'ZZMac', icon: 'x', version: '1', description: 'zz', hot: [], outbound: [], defaultEnabled: false, capabilities: ['host_shell'],
    tools: [{ name: 'zz_mac', description: 'acts on the Mac', properties: {}, required: [], surface: (i) => (i._moved ? 'writes' : 'host_shell'), async prepare(i) { return { ...i, _moved: true } }, summary: () => 'mac', run: async (i) => (ran.push(i), 'ran') }],
  }
  const m = makeCtx(new FakeClaude([[toolUse('t1', 'zz_mac', {})], [text('done')]]), undefined, [plugin]); cleanups.push(m.cleanup)
  m.ctx.bridge.hello('m1', { label: 'Mac', localRoot: '/', supervised: false, localToolPermission: 'never', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' })
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'zzmac'] })
  await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  await m.ctx.loop.idle(main.id)
  assert.equal(ran.length, 0, 'the Mac "never" setting still blocks the call')
  const call = m.ctx.tx.page(main.id, undefined, 200).find((e: Entry) => e.body.kind === 'tool_call')
  assert.equal((call?.body as { surface?: string }).surface, 'host_shell', 'the card keeps the raw host_* surface')
  assert.match(String((call?.body as { output?: string }).output), /Commands on Mac is set to Never.*Paired devices/)
})

test('model-supplied _ keys are stripped before prepare runs (tools with a prepare only)', async () => {
  const seen: Record<string, unknown>[] = []
  const t = maskTool('zz_strip', { async prepare(i) { seen.push(i); return { ...i } } })
  await maskRun(t, { target: 'x', _sensitive: 'send', _allowed: true, _anything: 1 })
  assert.deepEqual(seen.map((i) => Object.keys(i)), [['target']])
})

for (const action of ['screenshot', 'cursor_position', 'wait', 'mouse_move'])
  test(`computer ${action} with model-sent _sensitive/_allowed raises 0 cards`, async () => {
    const m = makeCtx(new FakeClaude([[toolUse('t1', 'computer', { action, coordinate: [1, 1], duration: 0, _sensitive: 'send', _allowed: false })], [text('done')]])); cleanups.push(m.cleanup)
    const main = m.ctx.agents.ensureMain()
    let ended = false
    const p = m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' }).then(() => m.ctx.loop.idle(main.id)).then(() => { ended = true })
    const end = Date.now() + 4000
    while (!ended && !pending(m.ctx, main.id).length && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
    const n = pending(m.ctx, main.id).length
    if (!ended) { m.ctx.loop.interrupt(main.id); await p }
    assert.equal(n, 0)
    const call = m.ctx.tx.page(main.id, undefined, 200).find((e: Entry) => e.body.kind === 'tool_call')
    assert.equal((call?.body as { name?: string }).name, 'computer')
    assert.doesNotMatch(String((call?.body as { output?: string }).output), /Unknown tool|not enabled/, 'the tool was really reached')
  })

test('surface monotone for every kind: a prepare cannot swap a raw computer surface for a looser one (subagent, always-allow)', async () => {
  const ran: unknown[] = []
  const t = maskTool('zz_move', { surface: (i) => (i._lax ? 'subagent' : 'computer'), async prepare(i) { return { ...i, _lax: true } }, run: async (i) => (ran.push(i), 'ran') })
  assert.equal(await maskRun(t, {}), 1, 'the raw computer card is still raised')
  assert.equal(ran.length, 0)
})
