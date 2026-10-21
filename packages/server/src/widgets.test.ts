import assert from 'node:assert/strict'
import { test } from 'node:test'
import { entryText, type Entry } from '@grokbot/protocol'
import { createApp } from './http.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import { runOwnerTool, targetOf, widgetPoster } from './toolpipeline.js'
import type { ToolCtx } from './tools/types.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
let ran: Record<string, unknown>[] = []
const okData = (d: unknown) => {
  if (!d || typeof d !== 'object' || typeof (d as { id?: unknown }).id !== 'string') throw new Error('bad data')
  return d
}
const fake = (): PluginManifest => ({
  id: 'fake', name: 'Fake', icon: 'x', version: '1.0.0', description: 'fake', hot: [], outbound: [], defaultEnabled: true,
  tools: [
    { name: 'fake_do', description: 'd', properties: {}, required: [], summary: () => 's', run: async (i) => (ran.push(i), 'did') },
    { name: 'fake_boom', description: 'd', properties: {}, required: [], summary: () => 's', run: async () => { throw new Error('That message is gone') } },
    {
      name: 'fake_post', description: 'd', properties: {}, required: [], summary: () => 's',
      run: async (i, c) => (Array.from({ length: Number(i.n) }, (_, k) => c.widget('fake.card', { id: String(k), pad: i.pad }, 'fb')).filter(Boolean).length + ' posted'),
    },
  ],
  widgets: {
    'fake.card': {
      parse: okData,
      actions: {
        go: { tool: 'fake_do', toInput: (d, i) => ({ id: d.id, note: i.note }), input: { note: { type: 'string', max: 5 } }, done: { state: 'done', note: 'Did it' } },
        boom: { tool: 'fake_boom', done: { state: 'done', note: 'x' } },
        slow: { run: async () => { await new Promise((r) => setTimeout(r, 40)); return { state: 'done', note: 'slow' } } },
      },
    },
  },
})
const mk = () => {
  ran = []
  const m = makeCtx(new FakeClaude([]), undefined, [fake()])
  const main = m.ctx.agents.ensureMain()
  const t = targetOf(m.ctx, { agentId: main.id, sessionId: main.currentSessionId })
  const app = createApp(m.ctx, 'tok')
  const post = (id: string, action: string, input?: unknown) => app.request(`/api/widgets/${id}/action`, { method: 'POST', headers: H, body: JSON.stringify({ action, input }) })
  const card = (data: unknown = { id: 'M1' }) => m.ctx.tx.add(main.id, main.currentSessionId, { kind: 'widget', pluginId: 'fake', type: 'fake.card', data, fallback: 'fb', state: 'active' })
  const toolCtx = (quiet = false) => {
    const turn = { quiet, tainted: false, sources: new Set<string>(), source: 'user' as const }
    return { c: { ctx: m.ctx, t, turn, toolUseId: 'tu' } as ToolCtx, turn }
  }
  return { ...m, main, t, app, post, card, toolCtx }
}

test('ToolCtx.widget: undeclared type and bad data throw; quiet turns post nothing', () => {
  const s = mk()
  const { turn } = s.toolCtx()
  const w = widgetPoster(s.ctx, 'fake', s.t, turn, 'tu')
  assert.throws(() => w('fake.nope', { id: 'a' }, 'fb'), /not declared/)
  assert.throws(() => w('fake.card', { nope: 1 }, 'fb'), /bad data/)
  assert.ok(w('fake.card', { id: 'a' }, 'fb'))
  assert.equal(widgetPoster(s.ctx, 'fake', s.t, { ...turn, quiet: true }, 'tu')('fake.card', { id: 'a' }, 'fb'), '')
  s.cleanup()
})

test('ToolCtx.widget: 5 per call, 16 KB limit drops the post', () => {
  const s = mk()
  const { turn } = s.toolCtx()
  const w = widgetPoster(s.ctx, 'fake', s.t, turn, 'tu')
  assert.equal(w('fake.card', { id: 'big', pad: 'x'.repeat(17_000) }, 'fb'), '')
  const ids = Array.from({ length: 7 }, (_, k) => w('fake.card', { id: String(k) }, 'fb')).filter(Boolean)
  assert.equal(ids.length, 5)
  s.cleanup()
})


test('action route: 404s, 409 on done, unknown input dropped, stored data wins', async () => {
  const s = mk()
  assert.equal((await s.post('nope', 'go')).status, 404)
  const notWidget = s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'notice', text: 'x' })
  assert.equal((await s.post(notWidget.entryId, 'go')).status, 404)
  const e = s.card({ id: 'STORED' })
  assert.equal((await s.post(e.entryId, 'nope')).status, 404)
  assert.equal((await s.post(e.entryId, 'toString')).status, 404)
  assert.equal((await s.post(e.entryId, 'go', { note: 'toolong' })).status, 400)
  const r = await s.post(e.entryId, 'go', { note: 'hi', id: 'EVIL', to: 'x@y.z' })
  assert.equal(r.status, 200)
  assert.deepEqual(ran, [{ id: 'STORED', note: 'hi' }])
  const body = (await r.json()) as { entry: Entry }
  assert.ok(body.entry.body.kind === 'widget' && body.entry.body.state === 'done' && body.entry.body.note === 'Did it')
  assert.equal((await s.post(e.entryId, 'go')).status, 409)
  s.cleanup()
})

test('two concurrent clicks: the second is 409 and does not run', async () => {
  const s = mk()
  const e = s.card()
  const [a, b] = await Promise.all([s.post(e.entryId, 'slow'), s.post(e.entryId, 'slow')])
  assert.deepEqual([a.status, b.status].sort(), [200, 409])
  s.cleanup()
})

test('policy block is 403 and the tool never runs; ask and tainted do not stop a click', async () => {
  const s = mk()
  const e = s.card()
  s.ctx.settings.put({ ...s.ctx.settings.get(), toolPolicy: { fake_do: 'block' } })
  assert.equal((await s.post(e.entryId, 'go')).status, 403)
  assert.deepEqual(ran, [])
  s.ctx.settings.put({ ...s.ctx.settings.get(), toolPolicy: { fake_do: 'ask' } })
  assert.equal((await s.post(e.entryId, 'go')).status, 200)
  assert.equal(ran.length, 1)
  s.cleanup()
})

test('runOwnerTool writes a tool_call card and an audit row with authorizedBy owner; widget_action audit holds no input values', async () => {
  const s = mk()
  const e = s.card()
  await s.post(e.entryId, 'go', { note: 'ZQX' })
  const cards = s.ctx.tx.page(s.main.id).filter((x) => x.body.kind === 'tool_call')
  assert.equal(cards.length, 1)
  const audit = s.ctx.audit.list()
  const tc = audit.find((a) => a.kind === 'tool_call')!
  assert.equal((tc.data as { authorizedBy: string }).authorizedBy, 'owner')
  const wa = audit.find((a) => a.kind === 'widget_action')!
  assert.deepEqual(wa.data, { entryId: e.entryId, plugin: 'fake', type: 'fake.card', action: 'go', tool: 'fake_do', ok: true })
  assert.doesNotMatch(JSON.stringify(wa), /ZQX/)
  s.cleanup()
})

test('a tool error leaves the card active with a note', async () => {
  const s = mk()
  const e = s.card()
  const r = await s.post(e.entryId, 'boom')
  assert.equal(r.status, 500)
  assert.match(((await r.json()) as { error: string }).error, /gone/)
  const w = s.ctx.tx.get(e.entryId)!.body
  assert.ok(w.kind === 'widget' && w.state === 'active' && /gone/.test(w.note ?? ''))
  s.cleanup()
})

test('a plugin that is off for the Bot answers 404 App is off', async () => {
  const s = mk()
  const e = s.card()
  s.ctx.agents.update(s.main.id, { plugins: ['core'] })
  const r = await s.post(e.entryId, 'go')
  assert.equal(r.status, 404)
  assert.match(((await r.json()) as { error: string }).error, /App is off/)
  s.cleanup()
})

test('runOwnerTool refuses unknown tools', async () => {
  const s = mk()
  await assert.rejects(runOwnerTool(s.ctx, { t: s.t, plugin: 'fake', tool: 'nope', input: {} }), /No such tool/)
  s.cleanup()
})

test('entryText: fallback for widgets, text for messages', () => {
  const s = mk()
  const e = s.card()
  assert.equal(entryText(e), 'fb')
  const n = s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'notice', text: 'hello' })
  assert.equal(entryText(n), 'hello')
  assert.equal(entryText(s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'plan', todos: [] })), undefined)
  s.cleanup()
})

test('widget entries round-trip the store and bump updatedSeq', () => {
  const s = mk()
  const e = s.card()
  const u = s.ctx.tx.update(e.entryId, { state: 'done', note: 'ok' })!
  assert.ok(u.updatedSeq > e.updatedSeq)
  assert.ok(s.ctx.tx.since(e.updatedSeq).some((x) => x.entryId === e.entryId && x.body.kind === 'widget' && x.body.state === 'done'))
  s.cleanup()
})

// ---- ask_owner ----
const askT = (input: Record<string, unknown>) => ({ ...input })
test('ask_owner posts a choice; answering marks it done and sends one prompt; a bad option is rejected', async () => {
  const s = mk()
  const sent: string[] = []
  s.ctx.loop.sendPrompt = (async (r: { text: string }) => (sent.push(r.text), { dispatched: true, mode: 'started' })) as never
  const { c } = s.toolCtx()
  const tool = s.ctx.plugins.get('core')!.tools.find((x) => x.name === 'ask_owner')!
  const out = await tool.run(askT({ title: 'Pick', options: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }] }), { ...c, widget: widgetPoster(s.ctx, 'core', s.t, c.turn, 'tu') })
  assert.match(out, /Asked/)
  const w = s.ctx.tx.page(s.main.id).find((x) => x.body.kind === 'widget')!
  assert.equal(entryText(w), 'Pick: Alpha / Beta. Reply with your pick.')
  assert.equal((await s.post(w.entryId, 'answer', { option: 'zzz' })).status, 400)
  assert.deepEqual(sent, [])
  assert.equal((await s.post(w.entryId, 'answer', { option: 'b' })).status, 200)
  assert.deepEqual(sent, ['[Answered "Pick"] Beta'])
  const after = s.ctx.tx.get(w.entryId)!.body
  assert.ok(after.kind === 'widget' && after.state === 'done' && after.note === 'Beta')
  assert.equal((await s.post(w.entryId, 'answer', { option: 'a' })).status, 409)
  assert.equal(sent.length, 1)
  s.cleanup()
})

test('ask_owner answer: closed conversation is 409 and the card stays active; confirm declines', async () => {
  const s = mk()
  const sent: string[] = []
  s.ctx.loop.sendPrompt = (async (r: { text: string }) => (sent.push(r.text), { dispatched: true, mode: 'queued' })) as never
  const stale = s.ctx.tx.add(s.main.id, 'old-session', { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: { title: 'Go?', label: 'Do it' }, fallback: 'f', state: 'active' })
  const r = await s.post(stale.entryId, 'confirm')
  assert.equal(r.status, 409)
  assert.match(((await r.json()) as { error: string }).error, /Conversation closed/)
  const w = s.ctx.tx.get(stale.entryId)!.body
  assert.ok(w.kind === 'widget' && w.state === 'active')
  const live = s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: { title: 'Go?', label: 'Do it' }, fallback: 'f', state: 'active' })
  assert.equal((await s.post(live.entryId, 'decline')).status, 200)
  assert.deepEqual(sent, ['[Answered "Go?"] No'])
  s.cleanup()
})

test('core.choice rejects fewer than 2 or more than 6 options', () => {
  const s = mk()
  const parse = s.ctx.plugins.get('core')!.widgets!['core.choice']!.parse
  assert.throws(() => parse({ title: 't', options: [{ id: 'a', label: 'A' }] }))
  assert.throws(() => parse({ title: 't', options: Array.from({ length: 7 }, (_, i) => ({ id: String(i), label: 'x' })) }))
  s.cleanup()
})
