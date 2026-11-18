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

test('take_owner_tab through the real gate: Skip, always-allow and a trusted site never waive the card', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'boathouse_browser', { action: 'take_owner_tab', tabId: 'o12' })], [text('done')]])
  const m = makeCtx(claude); cleanups.push(m.cleanup)
  const { ctx } = m
  const main = ctx.agents.ensureMain()
  ctx.settings.put({ trustedDomains: ['shop.example.com', 'example.com'] })
  ctx.agents.update(main.id, { skipPermissions: true, allowTools: ['boathouse_browser'] }) // try every waiver
  const cdp = { async send() { return { targetInfos: [] } } } as never
  B.browsersOf(ctx).sessions.set(main.id, { agentId: main.id, l: { desktop: true, close() {}, onExit() {}, cdp } as never, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now() } as never)
  const calls: string[] = []
  const relay = relayOf(ctx)
  relay.connected = () => true
  relay.call = (async (_a: string, method: string) => { calls.push(method); if (method === 'Boathouse.ownerTabs') return { tabs: [{ id: 'o12', title: 'Shop', url: 'https://shop.example.com/cart' }] }; return {} }) as never
  // The real gate, not a stub: Skip, an always-allow grant and a trusted site must all still leave a card (takeover is a Skip floor).
  void ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'take over my shop tab' })
  const end = Date.now() + 5000
  while (!approvals(ctx, main.id).length && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
  assert.equal(approvals(ctx, main.id).length, 1, 'a card is raised despite Skip + always-allow + trusted site')
  assert.ok(!calls.includes('Boathouse.takeTab'), 'nothing taken before approval')
  ctx.loop.interrupt(main.id)
  await ctx.loop.idle(main.id)
  assert.ok(!calls.includes('Boathouse.takeTab'), 'nothing taken after the turn ends')
})

test('skipFloor: a prepared takeover is a floor class beside send and payment', () => {
  for (const c of ['send', 'payment', 'takeover']) assert.equal(skipFloor('t', { _sensitive: c }), c)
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
