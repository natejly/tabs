import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EntryBody } from '@boathouse/protocol'
import { createApp } from './http.js'
import { createCrew } from './plugins/crew/store.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'
import { targetOf } from './toolpipeline.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const NOTE = 'Skipped. You replied in chat'
const DATA: Record<string, unknown> = {
  'core.confirm': { title: 'Go?', label: 'Do it' },
  'core.choice': { title: 'Pick', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], multi: false, other: true },
  'core.questions': { title: 'Q', questions: [{ id: 'q1', question: 'Which?', options: [{ id: 'o1', label: 'X' }, { id: 'o2', label: 'Y' }], multi: false }] },
  'core.plan': { title: 'P', summary: 's', steps: ['one'] },
}
const mk = () => {
  const m = makeCtx(new FakeClaude(Array.from({ length: 8 }, () => [text('ok')]), () => ({ verdict: 'ask', reason: 'unsure' })))
  const main = m.ctx.agents.ensureMain()
  m.ctx.plugins.start() // watchWidgets: card entries become inbox rows
  const app = createApp(m.ctx, 'tok')
  const post = (id: string, action: string, input?: unknown) => app.request(`/api/widgets/${id}/action`, { method: 'POST', headers: H, body: JSON.stringify({ action, input }) })
  const card = (type: string, agentId = main.id, sessionId = main.currentSessionId) => m.ctx.tx.add(agentId, sessionId, { kind: 'widget', pluginId: 'core', type, data: DATA[type], fallback: 'f', state: 'active' }).entryId
  const st = (id: string): [string, string | undefined] => { const b = m.ctx.tx.get(id)!.body; return b.kind === 'widget' ? [b.state, b.note] : ['?', undefined] }
  const rows = () => m.ctx.inbox.list().filter((i) => i.id.startsWith('widget:')).length
  const send = (id: string, extra: object = {}, agentId = main.id) => m.ctx.loop.sendPrompt({ agentId, messageId: id, text: 'typed', ...extra } as never)
  const texts = (agentId = main.id) => m.ctx.tx.page(agentId).flatMap((e) => (e.body.kind === 'user_message' ? [e.body.text] : []))
  return { ...m, main, app, post, card, st, rows, send, texts }
}
const run = (fn: (s: ReturnType<typeof mk>) => Promise<void>) => async () => { const s = mk(); try { await fn(s) } finally { await s.ctx.loop.idle(s.main.id); s.cleanup() } }

test('a typed idle reply closes every open core card, retracts its inbox row and sends nothing else', run(async (s) => {
  const ids = Object.keys(DATA).map((t) => s.card(t))
  assert.equal(s.rows(), 4)
  await s.send('m1')
  for (const id of ids) assert.deepEqual(s.st(id), ['done', NOTE])
  assert.equal(s.rows(), 0)
  assert.deepEqual(s.texts(), ['typed']) // only the owner's message: nothing answered for them
}))

test('tapping card A leaves card B active', run(async (s) => {
  const a = s.card('core.confirm'), b = s.card('core.confirm')
  assert.equal((await s.post(a, 'confirm')).status, 200)
  assert.equal(s.st(b)[0], 'active')
  assert.equal(s.rows(), 1)
}))

test('queue and hidden sends close nothing', run(async (s) => {
  const c = s.card('core.confirm')
  await s.send('m1', { queue: true })
  await s.ctx.loop.idle(s.main.id)
  await s.send('m2', { hidden: true })
  assert.equal(s.st(c)[0], 'active')
}))

test('a routine turn closes nothing; the owner typing afterwards does', run(async (s) => {
  const c = s.card('core.confirm')
  await s.send('m1', { initiator: 'routine' })
  await s.ctx.loop.idle(s.main.id)
  assert.equal(s.st(c)[0], 'active')
  await s.send('m2')
  assert.deepEqual(s.st(c), ['done', NOTE])
}))

test('cards of another session or another Bot are untouched; a pending approval stays pending', run(async (s) => {
  const other = s.ctx.agents.create({ name: 'Other' })
  const old = s.card('core.confirm', s.main.id, 'old-session')
  const elsewhere = s.card('core.confirm', other.id, other.currentSessionId)
  const t = targetOf(s.ctx, { agentId: s.main.id, sessionId: s.main.currentSessionId })
  const tool = s.ctx.tx.add(s.main.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'x', input: {}, status: 'running', startedAt: 0 })
  const gate = s.ctx.approvals.gate({ t, surface: 'box_shell', toolName: 'x', toolUseId: 'tu', toolEntryId: tool.entryId, input: {}, summary: '$ ls', detail: 'ls', signal: new AbortController().signal, verify: () => true })
  const pending = () => s.ctx.tx.page(s.main.id).filter((e) => (e.body as EntryBody).kind === 'approval' && (e.body as { status?: string }).status === 'pending')
  await waitFor(() => pending().length === 1)
  await s.send('m1')
  assert.equal(s.st(old)[0], 'active')
  assert.equal(s.st(elsewhere)[0], 'active')
  assert.equal(pending().length, 1)
  s.ctx.approvals.denyAll('cleanup')
  await gate
}))

test('closed conversation: Build closes the card with no side effect', run(async (s) => {
  const sent: string[] = []
  s.ctx.loop.sendPrompt = (async (r: { text: string }) => (sent.push(r.text), { dispatched: true, mode: 'queued' })) as never
  s.ctx.agents.update(s.main.id, { planMode: true })
  const stale = s.card('core.plan', s.main.id, 'old-session')
  assert.equal((await s.post(stale, 'build')).status, 200)
  assert.deepEqual(s.st(stale), ['done', 'This conversation ended. Nothing was sent'])
  assert.equal(s.ctx.agents.get(s.main.id)!.planMode, true)
  assert.deepEqual(sent, [])
  assert.equal(s.ctx.tx.page(s.main.id).some((e) => e.body.kind === 'tool_call'), false)
}))

test('crew thread: Answer and Build keep their 409, the card stays active, nothing is sent', run(async (s) => {
  const sent: string[] = []
  s.ctx.loop.sendPrompt = (async (r: { text: string }) => (sent.push(r.text), { dispatched: true, mode: 'queued' })) as never
  const other = s.ctx.agents.create({ name: 'Other' })
  const crew = createCrew(s.ctx, { name: 'Trip', memberIds: [other.id] }) // real crew: a thread id that is not in ctx.agents
  s.ctx.agents.update(s.main.id, { planMode: true })
  for (const [type, action] of [['core.confirm', 'confirm'], ['core.plan', 'build']] as const) {
    const id = s.ctx.tx.add(crew.id, crew.threadSessionId, { kind: 'widget', pluginId: 'core', type, data: DATA[type], fallback: 'f', state: 'active' }, s.main.id).entryId
    const r = await s.post(id, action)
    assert.equal(r.status, 409)
    assert.equal(s.st(id)[0], 'active')
    assert.equal(s.st(id)[1], 'Conversation closed')
  }
  assert.equal(s.ctx.agents.get(s.main.id)!.planMode, true)
  assert.deepEqual(sent, [])
}))

test('Build checks the author session: a stale author ends the card even when the thread session matches', run(async (s) => {
  const sent: string[] = []
  s.ctx.loop.sendPrompt = (async (r: { text: string }) => (sent.push(r.text), { dispatched: true, mode: 'queued' })) as never
  const author = s.ctx.agents.create({ name: 'Author' })
  s.ctx.agents.update(author.id, { planMode: true })
  const id = s.ctx.tx.add(s.main.id, s.main.currentSessionId, { kind: 'widget', pluginId: 'core', type: 'core.plan', data: DATA['core.plan'], fallback: 'f', state: 'active' }, author.id).entryId
  assert.equal((await s.post(id, 'build')).status, 200)
  assert.deepEqual(s.st(id), ['done', 'This conversation ended. Nothing was sent'])
  assert.equal(s.ctx.agents.get(author.id)!.planMode, true)
  assert.deepEqual(sent, [])
  assert.equal(s.ctx.tx.page(s.main.id).some((e) => e.body.kind === 'tool_call'), false)
}))

test('stale session: a confirm card with an inbox row ends done, the row goes, nothing is sent', run(async (s) => {
  const stale = s.card('core.confirm', s.main.id, 'old-session')
  assert.equal(s.rows(), 1)
  const r = await s.app.request(`/api/inbox/widget:${stale}/action`, { method: 'POST', headers: H, body: JSON.stringify({ action: 'confirm' }) })
  assert.equal(r.status, 200)
  assert.deepEqual(s.st(stale), ['done', 'This conversation ended. Nothing was sent'])
  assert.equal(s.rows(), 0)
  assert.deepEqual(s.texts(), [])
}))

test('inbox rows: only choice and confirm carry inline actions', run(async (s) => {
  for (const t of Object.keys(DATA)) s.card(t)
  const by = (title: string) => s.ctx.inbox.list().find((i) => i.title === title)!
  assert.ok(!('actions' in by('Q')))
  assert.ok(!('actions' in by('P')))
  assert.deepEqual(by('Pick').actions!.map((a) => a.id), ['answer:a', 'answer:b'])
  assert.deepEqual(by('Go?').actions!.map((a) => a.id), ['confirm', 'decline'])
}))
