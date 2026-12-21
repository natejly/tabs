import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginManifest } from './types.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { appRows } from '../apps.js'
import { isHidden } from './registry.js'
import './codex-cli/index.js'
import './grok-cli/index.js'
import './cursor-cli/index.js'
import './acp-engine/index.js'
import { registeredEngine } from './claude-code/engines.js'
import { agentOff, forSession } from './code-mcp/model.js'

const SIX = ['claude-code', 'codex-cli', 'grok-cli', 'cursor-cli', 'acp-engine', 'code-mcp']
const GENERAL = ['memory', 'web', 'files', 'docs', 'canvas', 'routines', 'retrieval', 'code']
const app = (id: string, extra: Partial<PluginManifest> = {}): PluginManifest => ({ id, name: id, icon: 'plug', version: '1', description: 'd', tools: [], hot: [], outbound: [], defaultEnabled: false, connection: { provider: 'mcp' }, ...extra })

test('a new Bot starts with everything: the six coding plugins as well as the general set', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    const bot = ctx.agents.create({ name: 'N', instructions: 'x' })
    for (const id of [...SIX, ...GENERAL, 'botcomputer', 'computer', 'google', 'imessage', 'meetings', 'vault', 'watches']) assert.ok(bot.plugins!.includes(id), `${id} must be on for a new Bot`)
    // every plugin with a per-Bot switch is in the list; what stays out is plumbing a Bot is never given
    assert.deepEqual(ctx.plugins.list().filter((m) => (m.listed || !isHidden(m)) && !bot.plugins!.includes(m.id) && !ctx.plugins.idsFor(bot).includes(m.id)).map((m) => m.id), [])
    assert.deepEqual(appRows(ctx).filter((r) => r.defaultOn === false).map((r) => r.id), [])
  } finally { cleanup() }
})

test('the six manifests keep defaultEnabled true and are the only optIn plugins', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    for (const id of SIX) { const m = ctx.plugins.get(id)!; assert.deepEqual([m.defaultEnabled, m.optIn], [true, true], id) }
    assert.deepEqual(ctx.plugins.list().filter((m) => m.optIn).map((m) => m.id).sort(), [...SIX].sort())
  } finally { cleanup() }
})

test('a Bot given the coding list keeps it, and stored Bots are untouched by a reboot sync', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    const coding = ctx.agents.create({ name: 'C', instructions: 'x', plugins: ['memory', 'web', 'files', 'code', 'claude-code'] })
    assert.ok(coding.plugins!.includes('claude-code'))
    const stored = ctx.agents.create({ name: 'S', instructions: 'x' })
    ctx.agents.update(stored.id, { plugins: [...stored.plugins!, ...SIX] })
    ctx.plugins.syncInstalled()
    ctx.plugins.syncInstalled()
    for (const id of SIX) assert.ok(ctx.agents.get(stored.id)!.plugins!.includes(id), id)
    assert.ok(ctx.agents.get(coding.id)!.plugins!.includes('claude-code'))
  } finally { cleanup() }
})

test('defaultIds adds installed servers and the optIn plugins', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    ctx.plugins.register(app('mcp:srv'))
    assert.ok(ctx.plugins.defaultIds().includes('mcp:srv'))
    assert.ok(ctx.plugins.defaultIds().includes('claude-code'))
  } finally { cleanup() }
})

test('autoEnable:false is the one opt-out left: such an app is not in a new Bot unless it is defaultEnabled; optIn no longer keeps anything out', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    ctx.plugins.register(app('mcp:manual', { autoEnable: false }))
    ctx.plugins.register(app('mcp:auto'))
    ctx.plugins.register(app('mcp:optin', { optIn: true }))
    ctx.plugins.register(app('mcp:optin-auto', { optIn: true, autoEnable: false }))
    ctx.plugins.register(app('mcp:optin-default', { optIn: true, defaultEnabled: true }))
    ctx.plugins.register(app('mcp:manual-default', { autoEnable: false, defaultEnabled: true }))
    const ids = ctx.plugins.defaultIds()
    const bot = ctx.agents.create({ name: 'N', instructions: 'x' })
    for (const id of ['mcp:auto', 'mcp:optin', 'mcp:optin-default', 'mcp:manual-default']) assert.ok(ids.includes(id) && bot.plugins!.includes(id), `${id} must start on`)
    for (const id of ['mcp:manual', 'mcp:optin-auto']) assert.ok(!ids.includes(id) && !bot.plugins!.includes(id), `${id} must not start on`)
  } finally { cleanup() }
})

test('first boot: a Bot holding exactly the general set counts as untouched; a customized one does not', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    const general = ctx.agents.create({ name: 'G', instructions: 'x' })
    ctx.agents.update(general.id, { plugins: ctx.plugins.list().filter((m) => (m.defaultEnabled || m.id === 'computer') && !SIX.includes(m.id)).map((m) => m.id) }) // exactly the general starting set
    const custom = ctx.agents.create({ name: 'U', instructions: 'x' })
    ctx.agents.update(custom.id, { plugins: ctx.agents.get(custom.id)!.plugins!.filter((i) => i !== 'web') })
    ctx.plugins.register(app('mcp:old'))
    ctx.plugins.syncInstalled() // first boot: no plugins.installedSeen row yet
    assert.ok(ctx.plugins.idsFor(ctx.agents.get(general.id)!).includes('mcp:old'))
    assert.ok(!ctx.plugins.idsFor(ctx.agents.get(custom.id)!).includes('mcp:old'))
  } finally { cleanup() }
})

test('defaultEnabled stays true, so a stored Bot with an unconnected coding plugin gets no new needs-connecting line', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    const stored = ctx.agents.create({ name: 'S', instructions: 'x' })
    ctx.agents.update(stored.id, { plugins: [...stored.plugins!, 'claude-code'] })
    const before = ctx.plugins.idsFor(ctx.agents.get(stored.id)!)
    ctx.plugins.syncInstalled()
    assert.deepEqual(ctx.plugins.idsFor(ctx.agents.get(stored.id)!), before)
    assert.ok(before.includes('claude-code'))
    // The prompt's view for the six: no needs-connecting line, and a new Bot lists claude-code as not enabled.
    assert.ok(!ctx.plugins.needsConnect(ctx.agents.get(stored.id)!).some((l) => SIX.some((id) => l.includes(`(${id})`))), 'no needs-connecting line for the six')
    const lines = ctx.plugins.notEnabled(ctx.agents.get(stored.id)!)
    assert.ok(!lines.some((l) => l.includes('(code-mcp)')), 'hidden code-mcp never listed')
    // A new Bot has claude-code, so nothing lists it as not enabled.
    const fresh = ctx.agents.create({ name: 'F', instructions: 'x' })
    assert.ok(!ctx.plugins.notEnabled(fresh).some((l) => l.includes('(claude-code)')), 'new Bot has claude-code')
    assert.deepEqual(ctx.plugins.needsConnect(fresh), ctx.plugins.needsConnect(fresh).filter((l) => !SIX.some((id) => l.includes(`(${id})`))))
  } finally { cleanup() }
})

test('first boot: a Bot on the pre-GP-2 default list (general plus the six) still counts as untouched, so defaultEnabled on the six cannot flip', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    // syncInstalled's `old` set reads defaultEnabled: a flip on any of the six makes this Bot "customized" and it misses the installed app.
    const legacy = ctx.agents.create({ name: 'L', instructions: 'x' })
    ctx.agents.update(legacy.id, { plugins: [...ctx.plugins.list().filter((m) => (m.defaultEnabled || m.id === 'computer') && !SIX.includes(m.id)).map((m) => m.id), ...SIX] })
    ctx.plugins.register(app('mcp:old'))
    ctx.plugins.syncInstalled() // first boot: no plugins.installedSeen row yet
    assert.ok(ctx.plugins.idsFor(ctx.agents.get(legacy.id)!).includes('mcp:old'))
  } finally { cleanup() }
})

test('code-mcp reads no Bot list: forSession and agentOff answer the same for a Bot with and without it', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    const bot = ctx.agents.create({ name: 'N', instructions: 'x' })
    const ask = () => JSON.stringify([agentOff(ctx), forSession(ctx, { id: 's1', trusted: true }, () => {})])
    ctx.agents.update(bot.id, { plugins: [...bot.plugins!, 'code-mcp'] })
    const withIt = ask()
    ctx.agents.update(bot.id, { plugins: bot.plugins!.filter((i) => i !== 'code-mcp') })
    assert.equal(ask(), withIt)
  } finally { cleanup() }
})

test('Apps rows say the six are on for new Bots', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    const rows = appRows(ctx)
    for (const id of SIX) { const r = rows.find((x) => x.id === id); if (r) assert.equal(r.defaultOn, true, id) }
    assert.equal(rows.find((x) => x.id === 'claude-code')!.defaultOn, true)
  } finally { cleanup() }
})

test('engines admit a Bot that lacks their plugin; only the app-wide switch refuses', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults, not the suite's
  try {
    const bot = ctx.agents.create({ name: 'N', instructions: 'x', plugins: ctx.plugins.defaultIds().filter((i) => !SIX.includes(i)) })
    const engines: [string, string][] = [['codex', 'codex-cli'], ['grok', 'grok-cli'], ['cursor-cli', 'cursor-cli'], ['acp', 'acp-engine']]
    for (const [eid, pid] of engines) {
      assert.ok(!bot.plugins!.includes(pid), pid)
      const e = registeredEngine(eid as never)!
      assert.ok(e, eid)
      try { e.admit(ctx, { remote: true }) } catch (err) { assert.doesNotMatch(String(err), / is off|are off/, eid) }
      const was = ctx.plugins.isOff
      ctx.plugins.isOff = ((id: string) => id === pid) as never
      try { assert.throws(() => e.admit(ctx, { remote: true }), /off/i, eid) } finally { ctx.plugins.isOff = was }
    }
  } finally { cleanup() }
})

test('a new Bot starts with every installed skill; an explicit list (even an empty one) wins; stored Bots are untouched', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const before = ctx.agents.create({ name: 'Before', instructions: 'x' })
    ctx.skills.installText('alpha', 'first', 'Do alpha.')
    ctx.skills.installText('beta', 'second', 'Do beta.')
    const all = ctx.skills.list().map((s) => s.name)
    assert.ok(all.includes('alpha') && all.includes('beta'))
    assert.deepEqual(ctx.agents.create({ name: 'N', instructions: 'x' }).skills, all)
    assert.deepEqual(ctx.agents.create({ name: 'None', instructions: 'x', skills: [] }).skills, [])
    assert.deepEqual(ctx.agents.create({ name: 'One', instructions: 'x', skills: ['beta'] }).skills, ['beta'])
    assert.deepEqual(ctx.agents.get(before.id)!.skills ?? [], []) // a skill installed later is not pushed onto Bots that exist
  } finally { cleanup() }
})
