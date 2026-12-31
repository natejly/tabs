import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModelInfo } from '@tabs/protocol'
import { targetOf } from './gateapi.js'
import { createApp } from './http.js'
import { CONTROLS, controlsWidget, modelByName, settingLink, showControls } from './plugins/chatprefs/controls.js'
import { planConfig, setPlanConfig } from './plugins/claude-plan/status.js'
import { setCliProvider } from './providers/keys.js'
import { buildSnapshot } from './snapshot.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import type { ToolCtx } from './tools/types.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const setup = (turns: ConstructorParameters<typeof FakeClaude>[0] = []) => {
  const m = makeCtx(new FakeClaude(turns))
  setCliProvider(async (c) => ({ enabled: planConfig(c).enabled, state: 'signed_in' }))
  setPlanConfig(m.ctx, { enabled: true })
  return { ...m, main: m.ctx.agents.ensureMain(), app: createApp(m.ctx, 'tok') }
}
const none = { show: [], model: '', setting: '', title: '' }

test('settingLink: finds a row by words or id, and never one that only Dev mode or a Mac shows', () => {
  assert.deepEqual(settingLink('message box'), { id: 'chat.composer-controls', label: 'Message box', page: 'Settings > Chat', target: 'settings:chat#chat.composer-controls' })
  assert.equal(settingLink('chat.composer-controls')?.label, 'Message box')
  assert.equal(settingLink('no such thing at all'), undefined)
  assert.equal(settingLink('opentelemetry export'), undefined)
  assert.equal(settingLink('models.per-bot')?.target, 'bot:model')
  assert.equal(settingLink('autonomy.skip-permissions')?.target, 'bot:permissions')
})

test('modelByName: an id, a name or words of it; two that fit are no pick', () => {
  const list = [{ id: 'a:sonnet-5-6', label: 'Sonnet 5.6' }, { id: 'a:sonnet-5-5', label: 'Sonnet 5.5' }, { id: 'a:opus', label: 'Opus 5.6' }] as ModelInfo[]
  assert.equal(modelByName(list, 'a:opus')?.id, 'a:opus')
  assert.equal(modelByName(list, 'sonnet 5.6')?.id, 'a:sonnet-5-6')
  assert.equal(modelByName(list, 'OPUS')?.id, 'a:opus')
  assert.equal(modelByName(list, 'sonnet'), undefined)
  assert.equal(modelByName(list, 'gemini'), undefined)
})

test('show_controls posts a card and changes nothing; Done puts it away', async () => {
  const s = setup([[toolUse('c1', 'show_controls', { ...none, show: ['permissions'], model: 'claude-cli:claude-haiku-5-5', setting: 'message box', title: 'Switch model' })], [text('Pick one on the card.')]])
  try {
    const before = s.ctx.agents.get(s.main.id)!
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm1', text: 'use a faster model' })
    await s.ctx.loop.idle(s.main.id)
    const call = s.ctx.tx.toolCall('c1')?.body
    assert.match(call?.kind === 'tool_call' ? call.output ?? '' : '', /Card shown with a link to Settings > Chat > Message box\. Nothing has changed yet/)
    const card = s.ctx.tx.page(s.main.id, undefined, 50, s.main.currentSessionId).find((e) => e.body.kind === 'widget')!
    const b = card.body as { type: string; state: string; data: { agentId: string; show: string[]; suggest: { model: string } } }
    assert.equal(b.type, CONTROLS)
    assert.deepEqual([b.data.agentId, b.data.show, b.data.suggest.model], [s.main.id, ['model', 'permissions'], 'claude-cli:claude-haiku-5-5'])
    const after = s.ctx.agents.get(s.main.id)!
    assert.deepEqual([after.model, after.autonomy, after.autoMode, after.skipPermissions], [before.model, before.autonomy, before.autoMode, before.skipPermissions])
    const prefs = await (await s.app.request(`/api/agents/${s.main.id}/chatprefs`, { headers: H })).json() as { model?: string }
    assert.equal(prefs.model, undefined)
    const r = await s.app.request(`/api/widgets/${card.entryId}/action`, { method: 'POST', headers: H, body: JSON.stringify({ action: 'done' }) })
    assert.equal(r.status, 200)
    assert.equal((s.ctx.tx.get(card.entryId)!.body as { state: string }).state, 'done')
  } finally { s.cleanup() }
})

test('show_controls says no in words: an unknown model or setting, an empty card, a run with no owner in it', async () => {
  const s = setup()
  try {
    const c = (source: string) => ({ ctx: s.ctx, t: targetOf(s.ctx, { agentId: s.main.id, sessionId: s.main.currentSessionId }), turn: { source }, widget: () => 'e1' }) as unknown as ToolCtx
    await assert.rejects(async () => showControls.run({ ...none, model: 'gemini 9' }, c('user')), /No single connected model matches "gemini 9"\. Connected: .+/)
    await assert.rejects(async () => showControls.run({ ...none, setting: 'zzz qqq' }, c('user')), /No setting matches/)
    await assert.rejects(async () => showControls.run(none, c('user')), /at least one control/)
    await assert.rejects(async () => showControls.run({ ...none, show: ['model'] }, c('routine')), /only for a chat with the owner/)
    assert.throws(() => controlsWidget.parse({ agentId: 'a', show: ['skip'] }), /Not a controls card/)
  } finally { s.cleanup() }
})

test('every Bot can reach show_controls', () => {
  const s = setup()
  try {
    const bot = s.ctx.agents.create({ name: 'Plain' })
    assert.ok(s.ctx.plugins.activeFor(bot).some((m) => m.tools.some((t) => t.name === 'show_controls')))
    assert.ok(buildSnapshot(s.ctx, bot, { provider: 'claude-cli' }))
  } finally { s.cleanup() }
})
