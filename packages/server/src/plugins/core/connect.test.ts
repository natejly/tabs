import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { runWidgetAction } from './widgets.js'
import { CONNECT, refreshConnectCards, type ConnectData } from './connect.js'

let ready = false
const tool = { name: 'probe_do', description: 'does it', properties: {}, required: [], summary: () => 'do', async run() { return 'done' } }
const probe: PluginManifest = {
  id: 'probe', name: 'Probe App', icon: 'bell', version: '1.0.0', description: 'Connect test app', tools: [tool], hot: ['probe_do'], outbound: [],
  suggestable: true, defaultEnabled: false, status: () => (ready ? { state: 'ready' } : { state: 'needs_connection', hint: 'Sign in to Probe.' }),
}
const mk = (script: ConstructorParameters<typeof FakeClaude>[0], enabled = true) => {
  ready = false
  const m = makeCtx(new FakeClaude(script), undefined, [probe])
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: enabled ? [...m.ctx.plugins.idsFor(main), 'probe'] : m.ctx.plugins.idsFor(main).filter((i) => i !== 'probe') })
  const say = async (id: string, t: string, initiator?: 'routine') => { await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: id, text: t, ...(initiator ? { initiator } : {}) }); await m.ctx.loop.idle(main.id) }
  const cards = () => m.ctx.tx.page(main.id, undefined, 200).filter((e) => e.body.kind === 'widget' && e.body.type === CONNECT)
  const data = () => (cards()[0]!.body as { data: ConnectData }).data
  const out = (ctx: Ctx, id: string) => { const e = ctx.tx.page(main.id, undefined, 200).find((x) => x.body.kind === 'tool_call' && x.body.toolUseId === id); return e?.body.kind === 'tool_call' ? e.body.output ?? '' : '' }
  return { ...m, main, say, cards, data, out }
}

test('a tool of an app that needs connecting posts ONE Connect card per chat, refreshes it on a repeat, and tells the model it was shown', async () => {
  const s = mk([[toolUse('t1', 'probe_do', {})], [toolUse('t2', 'probe_do', {})], [text('Connect Probe above.')]])
  try {
    await s.say('m1', 'do the probe thing')
    assert.equal(s.cards().length, 1)
    assert.deepEqual([s.data().pluginId, s.data().name, s.data().hint], ['probe', 'Probe App', 'Sign in to Probe.'])
    assert.equal((s.cards()[0]!.body as { state: string }).state, 'active')
    for (const id of ['t1', 't2']) {
      assert.match(s.out(s.ctx, id), /shown a Connect card for Probe App/)
      assert.doesNotMatch(s.out(s.ctx, id), /boathouse:\/\//) // no link to paste
    }
    await s.say('m2', 'again')
    assert.equal(s.cards().length, 1)
  } finally { s.cleanup() }
})

test('the card turns to connected and loses its button once the app is ready; a later lapse re-asks on the same card', async () => {
  const s = mk([[toolUse('t1', 'probe_do', {})], [text('ok')], [toolUse('t3', 'probe_do', {})], [text('ok')]])
  try {
    await s.say('m1', 'go')
    refreshConnectCards(s.ctx)
    assert.equal((s.cards()[0]!.body as { state: string }).state, 'active') // still not ready
    ready = true
    refreshConnectCards(s.ctx)
    assert.equal((s.cards()[0]!.body as { state: string }).state, 'done')
    assert.equal(s.data().connected, true)
    assert.equal((s.cards()[0]!.body as { note?: string }).note, 'Connected')
    ready = false
    await s.say('m2', 'go again')
    assert.equal(s.cards().length, 1)
    assert.equal(s.data().connected, undefined)
    assert.equal((s.cards()[0]!.body as { state: string }).state, 'active')
  } finally { s.cleanup() }
})

test('an app not on for this Bot: suggest posts the Connect card, its button turns the app on, and no suggestion card is made', async () => {
  const s = mk([[toolUse('s1', 'suggest', { kind: 'integration', pluginId: 'probe', reason: 'needed' })], [text('ok')]], false)
  try {
    await s.say('m1', 'use probe')
    assert.equal(s.cards().length, 1)
    assert.equal(s.data().enable, true)
    assert.match(s.out(s.ctx, 's1'), /shown a Connect card for Probe App/)
    assert.equal(s.ctx.suggestions.list(s.main.id).length, 0) // one card, not two
    assert.ok(!s.ctx.plugins.idsFor(s.ctx.agents.get(s.main.id)!).includes('probe'))
    await runWidgetAction(s.ctx, s.cards()[0]!.entryId, 'enable', {}, { kind: 'owner' } as never)
    assert.ok(s.ctx.plugins.idsFor(s.ctx.agents.get(s.main.id)!).includes('probe'))
    assert.equal(s.data().enable, undefined) // the button now only connects
    assert.equal((s.cards()[0]!.body as { state: string }).state, 'active')
  } finally { s.cleanup() }
})

test('nothing unprompted: a routine turn that hits an unconnected app posts no card', async () => {
  const s = mk([[toolUse('t1', 'probe_do', {})], [text('NO_REPLY')]])
  try {
    await s.say('r1', 'routine fire', 'routine')
    assert.equal(s.cards().length, 0)
  } finally { s.cleanup() }
})
