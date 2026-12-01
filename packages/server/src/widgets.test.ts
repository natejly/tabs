import assert from 'node:assert/strict'
import { test } from 'node:test'
import { entryText, type Entry } from '@boathouse/protocol'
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
    { name: 'fake_secret', description: 'd', properties: {}, required: [], vault: {}, summary: () => 's', run: async (i) => (ran.push(i), 'did') },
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
  s.ctx.settings.put({ ...s.ctx.settings.get(), toolPolicy: { fake_do: 'block' } }, 'owner')
  assert.equal((await s.post(e.entryId, 'go')).status, 403)
  assert.deepEqual(ran, [])
  s.ctx.settings.put({ ...s.ctx.settings.get(), toolPolicy: { fake_do: 'ask' } }, 'owner')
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
  assert.ok(after.kind === 'widget' && after.state === 'done' && after.note === 'Answered')
  assert.equal((await s.post(w.entryId, 'answer', { option: 'a' })).status, 409)
  assert.equal(sent.length, 1)
  s.cleanup()
})

test('ask_owner answer: closed conversation closes the card calmly and sends nothing; confirm declines', async () => {
  const s = mk()
  const sent: string[] = []
  s.ctx.loop.sendPrompt = (async (r: { text: string }) => (sent.push(r.text), { dispatched: true, mode: 'queued' })) as never
  const stale = s.ctx.tx.add(s.main.id, 'old-session', { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: { title: 'Go?', label: 'Do it' }, fallback: 'f', state: 'active' })
  const r = await s.post(stale.entryId, 'confirm')
  assert.equal(r.status, 200)
  const w = s.ctx.tx.get(stale.entryId)!.body
  assert.ok(w.kind === 'widget' && w.state === 'done' && w.note === 'This conversation ended. Nothing was sent')
  assert.deepEqual(sent, [])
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

// ---- edge cases ----
import { cleanInput } from './plugins/core/widgets.js'

test('route: garbage body and missing action are 4xx, never 500', async () => {
  const s = mk()
  const e = s.card()
  const raw = (body: string) => s.app.request(`/api/widgets/${e.entryId}/action`, { method: 'POST', headers: H, body })
  for (const b of ['not json', '{}', '{"action":""}', '{"action":5}', `{"action":"go","input":"str"}`]) {
    const st = (await raw(b)).status
    assert.ok(st >= 400 && st < 500, `${b} -> ${st}`)
  }
  assert.deepEqual(ran, [])
  s.cleanup()
})

test('route: no auth is 401; failed state and a retry after an error behave', async () => {
  const s = mk()
  const e = s.card()
  assert.equal((await s.app.request(`/api/widgets/${e.entryId}/action`, { method: 'POST', body: '{}' })).status, 401)
  assert.equal((await s.post(e.entryId, 'boom')).status, 500)
  assert.equal((await s.post(e.entryId, 'go')).status, 200) // busy was released and the card was still active
  const f = s.card()
  s.ctx.tx.update(f.entryId, { state: 'failed' })
  assert.equal((await s.post(f.entryId, 'go')).status, 409)
  s.cleanup()
})

test('route: corrupted stored data fails before the tool runs; halted is 403', async () => {
  const s = mk()
  const bad = s.card({ nope: 1 })
  const r = await s.post(bad.entryId, 'go')
  assert.ok(r.status >= 400)
  assert.deepEqual(ran, [])
  const e = s.card()
  s.ctx.settings.setHalted(true)
  assert.equal((await s.post(e.entryId, 'go')).status, 403)
  assert.deepEqual(ran, [])
  s.cleanup()
})

test('route: concurrent different actions on one card run only one', async () => {
  const s = mk()
  const e = s.card()
  const rs = await Promise.all([s.post(e.entryId, 'slow'), s.post(e.entryId, 'go'), s.post(e.entryId, 'go')])
  assert.equal(rs.filter((r) => r.status === 200).length, 1)
  assert.ok(ran.length <= 1)
  s.cleanup()
})

test('cleanInput: drops undeclared keys, checks type, enum, default max and booleans', () => {
  const d = { s: { type: 'string' as const, max: 3 }, e: { type: 'string' as const, enum: ['a', 'b'] }, b: { type: 'boolean' as const }, d: { type: 'string' as const } }
  assert.deepEqual(cleanInput(d, { s: 'abc', e: 'a', b: false, x: 1, __proto__: { y: 1 } } as never), { s: 'abc', e: 'a', b: false })
  assert.throws(() => cleanInput(d, { s: 'abcd' }), /too long/)
  assert.throws(() => cleanInput(d, { s: 5 }), /must be a string/)
  assert.throws(() => cleanInput(d, { b: 'true' }), /must be a boolean/)
  assert.throws(() => cleanInput(d, { e: 'c' }), /allowed/)
  assert.throws(() => cleanInput(d, { d: 'x'.repeat(501) }), /too long/)
  assert.deepEqual(cleanInput(undefined, { a: 1 }), {})
  assert.deepEqual(cleanInput(d), {})
})

test('ToolCtx.widget: the 16 KB limit counts bytes, fallback is capped at 600', () => {
  const s = mk()
  const { turn } = s.toolCtx()
  const w = widgetPoster(s.ctx, 'fake', s.t, turn, 'tu')
  assert.equal(w('fake.card', { id: 'e', pad: '😀'.repeat(5000) }, 'fb'), '') // 5000 chars (10000 UTF-16 units) but 20 KB
  const id = w('fake.card', { id: 'ok' }, 'y'.repeat(2000))
  const b = s.ctx.tx.get(id)!.body
  assert.ok(b.kind === 'widget' && b.fallback.length <= 600)
  assert.throws(() => widgetPoster(s.ctx, undefined, s.t, turn, 'tu')('fake.card', { id: 'a' }, 'f'), /not declared/)
  s.cleanup()
})

test('ask_owner: bad options throw to the model, a quiet turn gets a tool error, confirm defaults to Yes', async () => {
  const s = mk()
  const { c, turn } = s.toolCtx()
  const tool = s.ctx.plugins.get('core')!.tools.find((x) => x.name === 'ask_owner')!
  const run = (i: Record<string, unknown>, quiet = false) => tool.run(i, { ...c, turn: { ...turn, quiet }, widget: widgetPoster(s.ctx, 'core', s.t, { ...turn, quiet }, 'tu') })
  await assert.rejects(run({ title: 'x', options: [{ id: 'a', label: 'A' }] }), /2-6/)
  await assert.rejects(run({ title: 'x', options: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }] }), /unique/)
  await assert.rejects(run({ title: '' }), /title/)
  await assert.rejects(run({ title: 'x' }, true), /Nobody is here to answer/) // deliberately changed: a quiet turn gets an error to act on, not a hint
  assert.equal(s.ctx.tx.page(s.main.id).filter((x) => x.body.kind === 'widget').length, 0)
  assert.match(await run({ title: 'Go on?' }), /^Asked/)
  const w = s.ctx.tx.page(s.main.id).find((x) => x.body.kind === 'widget')!
  assert.equal(entryText(w), 'Go on? (Yes / No). Reply to answer.')
  s.cleanup()
})

test('answer: a label with quotes and newlines goes through as one prompt; a missing option is 400', async () => {
  const s = mk()
  const sent: string[] = []
  s.ctx.loop.sendPrompt = (async (r: { text: string }) => (sent.push(r.text), { dispatched: true, mode: 'started' })) as never
  const w = s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'widget', pluginId: 'core', type: 'core.choice', data: { title: 'T "q"', options: [{ id: 'a', label: 'A\nB' }, { id: 'b', label: 'B' }] }, fallback: 'f', state: 'active' })
  assert.equal((await s.post(w.entryId, 'answer')).status, 400)
  assert.equal((await s.post(w.entryId, 'answer', { option: 'a' })).status, 200)
  assert.deepEqual(sent, ['[Answered "T "q""] A\nB'])
  s.cleanup()
})

test('answer: if sending the prompt throws, the card stays active with a note', async () => {
  const s = mk()
  s.ctx.loop.sendPrompt = (async () => { throw new Error('agent halted') }) as never
  const w = s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: { title: 'Go?', label: 'Yes' }, fallback: 'f', state: 'active' })
  assert.ok((await s.post(w.entryId, 'confirm')).status >= 400)
  const b = s.ctx.tx.get(w.entryId)!.body
  assert.ok(b.kind === 'widget' && b.state === 'active' && /halted/.test(b.note ?? ''))
  s.cleanup()
})

test('runOwnerTool refuses a tool that opted in to vault secrets (cards never resolve placeholders)', async () => {
  const s = mk()
  await assert.rejects(runOwnerTool(s.ctx, { t: s.t, plugin: 'fake', tool: 'fake_secret', input: { k: '{{vault:x}}' } }), /saved secrets/)
  assert.deepEqual(ran, [])
  s.cleanup()
})

// ---- question card: multi, Other, dismiss ----
test('core.choice: multi answer, Other answer, validation, and the answer replies to the card', async () => {
  const s = mk()
  const sent: { text: string; replyTo?: string; queue?: boolean }[] = []
  s.ctx.loop.sendPrompt = (async (r: { text: string; replyTo?: string; queue?: boolean }) => (sent.push(r), { dispatched: true, mode: 'queued' })) as never
  const add = (data: object) => s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'widget', pluginId: 'core', type: 'core.choice', data, fallback: 'f', state: 'active' }).entryId
  const opts = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }, { id: 'c', label: 'Gamma' }]
  const multi = add({ title: 'Which?', options: opts, multi: true, other: true })
  assert.equal((await s.post(multi, 'answer', {})).status, 400) // nothing chosen
  assert.equal((await s.post(multi, 'answer', { options: 'a\nzzz' })).status, 400)
  assert.equal((await s.post(multi, 'answer', { other: 'x'.repeat(501) })).status, 400)
  assert.equal(sent.length, 0)
  assert.equal((await s.post(multi, 'answer', { options: 'a\nc' })).status, 200)
  assert.equal(sent[0]!.text, '[Answered "Which?"] Alpha, Gamma')
  assert.equal(sent[0]!.replyTo, multi)
  assert.equal(sent[0]!.queue, true)
  const single = add({ title: 'One?', options: opts })
  assert.equal((await s.post(single, 'answer', { options: 'a\nb' })).status, 400) // not multi
  assert.equal((await s.post(single, 'answer', { other: 'Delta' })).status, 200)
  assert.equal(sent[1]!.text, '[Answered "One?"] Other: Delta')
  assert.equal(sent[1]!.replyTo, single)
  const noOther = add({ title: 'Closed?', options: opts, other: false })
  assert.equal((await s.post(noOther, 'answer', { other: 'Delta' })).status, 400)
  s.cleanup()
})

test('core.choice / core.confirm dismiss: card closes, no turn, a notice waits for the next one', async () => {
  const s = mk()
  let sent = 0
  s.ctx.loop.sendPrompt = (async () => (sent++, { dispatched: true, mode: 'queued' })) as never
  const card = (type: string, data: object) => s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'widget', pluginId: 'core', type, data, fallback: 'f', state: 'active' }).entryId
  const a = card('core.choice', { title: 'Which?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] })
  const b = card('core.confirm', { title: 'Go?', label: 'Do it' })
  assert.equal((await s.post(a, 'dismiss')).status, 200)
  assert.equal((await s.post(b, 'dismiss')).status, 200)
  const w = s.ctx.tx.get(a)!.body
  assert.ok(w.kind === 'widget' && w.state === 'done' && w.note === 'Dismissed')
  assert.equal(sent, 0)
  assert.deepEqual(s.ctx.suggestions.pendingNotices(s.main.id), ['Owner dismissed your question "Which?" without answering.', 'Owner dismissed your question "Go?" without answering.'])
  assert.equal((await s.post(a, 'dismiss')).status, 409)
  s.cleanup()
})

test('ask_owner: multi and other reach the card data', async () => {
  const s = mk()
  const { c } = s.toolCtx()
  const tool = s.ctx.plugins.get('core')!.tools.find((x) => x.name === 'ask_owner')!
  await tool.run({ title: 'Pick', multi: true, other: false, options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }, { ...c, widget: widgetPoster(s.ctx, 'core', s.t, c.turn, 'tu') })
  const w = s.ctx.tx.page(s.main.id).find((x) => x.body.kind === 'widget')!.body
  assert.ok(w.kind === 'widget' && (w.data as { multi: boolean }).multi === true && (w.data as { other: boolean }).other === false)
  s.cleanup()
})

// ---- plan mode: core.questions, submit_plan, build ----
const coreTool = (s: ReturnType<typeof mk>, name: string) => s.ctx.plugins.get('core')!.tools.find((x) => x.name === name)!
const noPrompt = (s: ReturnType<typeof mk>) => {
  const sent: { text: string; replyTo?: string }[] = []
  s.ctx.loop.sendPrompt = (async (r: { text: string; replyTo?: string }) => (sent.push(r), { dispatched: true, mode: 'queued' })) as never
  return sent
}

test('ask_owner questions[]: one core.questions card, ids default, answers validated and sent as lines', async () => {
  const s = mk()
  const sent = noPrompt(s)
  const { c } = s.toolCtx()
  const out = await coreTool(s, 'ask_owner').run({ title: 'Scope', questions: [
    { question: 'Which db?', header: 'DB', options: [{ label: 'SQLite (Recommended)' }, { label: 'Postgres' }] },
    { id: 'tests', question: 'Which tests?', multi: true, options: [{ id: 'u', label: 'Unit' }, { id: 'e', label: 'E2E' }] },
  ] }, { ...c, widget: widgetPoster(s.ctx, 'core', s.t, c.turn, 'tu') })
  assert.match(out, /Asked/)
  const w = s.ctx.tx.page(s.main.id).find((x) => x.body.kind === 'widget')!
  assert.ok(w.body.kind === 'widget' && w.body.type === 'core.questions')
  const d = w.body.data as { questions: { id: string; multi: boolean; options: { id: string }[] }[] }
  assert.deepEqual(d.questions.map((q) => q.id), ['q1', 'tests'])
  assert.deepEqual(d.questions[0]!.options.map((o) => o.id), ['o1', 'o2'])
  const post = (answers: unknown) => s.post(w.entryId, 'answer', { answers: JSON.stringify(answers) })
  assert.equal((await post({ q1: { options: ['o1'] } })).status, 400) // second question unanswered
  assert.equal((await post({ q1: { options: ['o1', 'o2'] }, tests: { other: 'x' } })).status, 400) // not multi
  assert.equal((await post({ q1: { options: ['zzz'] }, tests: { other: 'x' } })).status, 400)
  assert.equal((await s.post(w.entryId, 'answer', { answers: 'nope' })).status, 400)
  assert.equal(sent.length, 0)
  assert.equal((await post({ q1: { options: ['o2'] }, tests: { options: ['u', 'e'], other: 'smoke' } })).status, 200)
  assert.equal(sent[0]!.text, '[Answered "Scope"]\nWhich db?: Postgres\nWhich tests?: Unit, E2E, Other: smoke')
  assert.equal(sent[0]!.replyTo, w.entryId)
  assert.throws(() => s.ctx.plugins.get('core')!.widgets!['core.questions']!.parse({ title: 't', questions: [] }), /1-3/)
  assert.throws(() => s.ctx.plugins.get('core')!.widgets!['core.questions']!.parse({ title: 't', questions: [{ question: 'q', options: [{ label: 'a' }] }] }), /2-4/)
  s.cleanup()
})

test('submit_plan: only offered in plan mode, saves a Library file, posts core.plan; build clears planMode, seeds todos, sends the prompt', async () => {
  const s = mk()
  const sent = noPrompt(s)
  const def = coreTool(s, 'submit_plan')
  assert.equal(def.when!(s.ctx, s.main), false)
  const planned = s.ctx.agents.update(s.main.id, { planMode: true })
  assert.equal(def.when!(s.ctx, planned), true)
  assert.equal(def.endsTurn, true)
  const { c } = s.toolCtx()
  const out = await def.run({ title: 'Add Dark Mode!', summary: 'Do it.', steps: ['Add tokens', 'Wire toggle'], files: ['a.css'], risks: ['flash'] }, { ...c, t: { ...s.t, agent: planned }, widget: widgetPoster(s.ctx, 'core', s.t, c.turn, 'tu') })
  assert.match(out, /saved to plans\/\d{4}-\d\d-\d\d-add-dark-mode\.md/)
  const w = s.ctx.tx.page(s.main.id).find((x) => x.body.kind === 'widget')!
  assert.ok(w.body.kind === 'widget' && w.body.type === 'core.plan' && w.body.state === 'active')
  const data = w.body.data as { path: string; steps: string[]; assumptions?: string[] }
  assert.match(data.path, /^plans\/\d{4}-\d\d-\d\d-add-dark-mode\.md$/)
  assert.equal(data.assumptions, undefined)
  const { files } = await import('./plugins/files/tools.js')
  const f = files(s.ctx).byPath({ id: s.main.id, shared: false }, data.path)!
  assert.match(f.text, /^# Add Dark Mode!\n\nDo it\.\n\n## Steps\n1\. Add tokens\n2\. Wire toggle\n\n## Files\n- a\.css\n\n## Risks\n- flash/)
  assert.throws(() => s.ctx.plugins.get('core')!.widgets!['core.plan']!.parse({ title: 't', summary: 's', steps: [] }), /at least one/)

  assert.equal((await s.post(w.entryId, 'revise')).status, 404) // revise is client-only
  assert.equal((await s.post(w.entryId, 'build')).status, 200)
  assert.equal(s.ctx.agents.get(s.main.id)!.planMode, undefined)
  assert.deepEqual(sent.map((x) => x.text), ['Plan approved, implement it'])
  const plan = s.ctx.tx.page(s.main.id).find((x) => x.body.kind === 'plan')!.body
  assert.ok(plan.kind === 'plan')
  // the plan helper starts the first ready step
  assert.deepEqual(plan.todos.map((t) => [t.content, t.status]), [['Add tokens', 'in_progress'], ['Wire toggle', 'pending']])
  const done = s.ctx.tx.get(w.entryId)!.body
  assert.ok(done.kind === 'widget' && done.state === 'done' && done.note === 'Building')
  assert.equal((await s.post(w.entryId, 'build')).status, 409)
  s.cleanup()
})

test('plan mode: fresh() clears the flag', () => {
  const s = mk()
  s.ctx.agents.update(s.main.id, { planMode: true })
  assert.equal(s.ctx.agents.get(s.main.id)!.planMode, true)
  s.ctx.agents.fresh(s.main.id)
  assert.equal(s.ctx.agents.get(s.main.id)!.planMode, undefined)
  s.cleanup()
})

test('PATCH /api/agents/:id accepts planMode', async () => {
  const s = mk()
  const patch = (b: unknown) => s.app.request(`/api/agents/${s.main.id}`, { method: 'PATCH', headers: H, body: JSON.stringify(b) })
  assert.equal((await patch({ planMode: true })).status, 200)
  assert.equal(s.ctx.agents.get(s.main.id)!.planMode, true)
  assert.equal((await patch({ planMode: false })).status, 200)
  assert.equal(s.ctx.agents.get(s.main.id)!.planMode, undefined)
  s.cleanup()
})
