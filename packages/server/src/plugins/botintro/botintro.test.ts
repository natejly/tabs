import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import type { Ctx } from '../../ctx.js'
import { runWidgetAction } from '../core/widgets.js'
import { upsertSection } from './index.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const idle = async (ctx: Ctx, id: string) => { for (let i = 0; i < 200 && (ctx.loop.hasActiveRun(id) || i < 3); i++) await new Promise((r) => setTimeout(r, 10)) }
const settle = () => new Promise((r) => setTimeout(r, 30))
const mk = (script: ConstructorParameters<typeof FakeClaude>[0] = []) => {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude)
  const app = createApp(m.ctx, 'tok')
  const create = async (body: Record<string, unknown>) => {
    const r = await app.request('/api/agents', { method: 'POST', headers: H, body: JSON.stringify(body) })
    const a = (await r.json()) as { id: string }
    await settle()
    return a.id
  }
  const state = (id: string) => m.ctx.store<{ state: string }>('botintro').get(id)?.state
  const widgets = (id: string, type: string) => m.ctx.tx.page(id).filter((e) => e.body.kind === 'widget' && e.body.type === type)
  return { ...m, claude, app, create, state, widgets }
}
const card = (s: ReturnType<typeof mk>, id: string, type: string) => widgets0(s, id, type)[0]!
const widgets0 = (s: ReturnType<typeof mk>, id: string, type: string) => s.widgets(id, type)

test('API-created Bot: Bot speaks first, no user message, state asked; main Bot and updates do not fire', async () => {
  const s = mk([[text('Hi! I am Ada.')]])
  const main = s.ctx.agents.ensureMain()
  assert.equal(s.state(main.id), undefined)
  const id = await s.create({ name: 'Ada' })
  await idle(s.ctx, id)
  assert.equal(s.state(id), 'asked')
  assert.equal(s.claude.calls.length, 1)
  const kinds = s.ctx.tx.page(id).map((e) => e.body.kind)
  assert.ok(kinds.includes('assistant_text') && !kinds.includes('user_message'))
  assert.match(JSON.stringify(s.claude.calls[0]!.system), /Begin|just created/)
  assert.ok(s.claude.calls[0]!.tools.some((t) => (t as { name: string }).name === 'propose_bot_profile'))
  s.ctx.agents.update(main.id, { name: 'Renamed' })
  await s.app.request(`/api/agents/${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ name: 'Ada2' }) })
  await settle()
  assert.equal(s.state(main.id), undefined)
  assert.equal(s.claude.calls.length, 1)
  const rows = s.ctx.store<{ id: string; state: string; at: number }>('botintro')
  const { buildSnapshot, cachePrefix } = await import('../../snapshot.js')
  const askedAgent = s.ctx.agents.get(id)!
  const askedSnap = buildSnapshot(s.ctx, askedAgent, { session: askedAgent.currentSessionId })
  assert.ok(askedSnap.params.some((t) => (t as { name?: string }).name === 'propose_bot_profile'))
  rows.put({ id, state: 'asked', at: Date.now() - 8 * 86_400_000 })
  const expiredSnap = buildSnapshot(s.ctx, askedAgent, { session: askedAgent.currentSessionId })
  assert.ok(!expiredSnap.params.some((t) => (t as { name?: string }).name === 'propose_bot_profile'))
  // Regression: ISSUE-002 — setup starting or expiring must not move the cached tool prefix
  // Found by /qa on 2026-10-23
  assert.equal(cachePrefix([], askedSnap.params), cachePrefix([], expiredSnap.params))
  s.cleanup()
})

test('long instructions: offer card, no turn; start runs the interview, dismiss skips', async () => {
  const s = mk([[text('Hello!')]])
  const long = 'x'.repeat(200)
  const id = await s.create({ name: 'Long', instructions: long })
  assert.equal(s.state(id), 'offered')
  assert.equal(s.claude.calls.length, 0)
  const offer = card(s, id, 'botintro.offer')
  await runWidgetAction(s.ctx, offer.entryId, 'start')
  await idle(s.ctx, id)
  assert.equal(s.state(id), 'asked')
  assert.equal(s.claude.calls.length, 1)
  const id2 = await s.create({ name: 'Long2', instructions: long })
  const w = await runWidgetAction(s.ctx, card(s, id2, 'botintro.offer').entryId, 'dismiss')
  assert.equal(s.state(id2), 'skipped')
  assert.ok(w.body.kind === 'widget' && w.body.note === 'Skipped')
  s.cleanup()
})

test('propose posts the summary; save writes role, section and heartbeat; re-save replaces the section', async () => {
  const s = mk([
    [text('Hi!')],
    [toolUse('t1', 'propose_bot_profile', { role: 'Inbox helper', tasks: 'Triage mail', scope: 'Gmail only', checkInMinutes: 60 })],
    [text('Check the card.')],
  ])
  const id = await s.create({ name: 'Ada', instructions: 'Be brief.' })
  await idle(s.ctx, id)
  await s.app.request('/api/sendPrompt', { method: 'POST', headers: H, body: JSON.stringify({ agentId: id, messageId: 'm1', text: 'Mail, Gmail only, hourly' }) })
  await idle(s.ctx, id)
  const sum = card(s, id, 'botintro.summary')
  assert.deepEqual(sum.body.kind === 'widget' && sum.body.data, { role: 'Inbox helper', tasks: 'Triage mail', scope: 'Gmail only', checkInMinutes: 60 })
  await runWidgetAction(s.ctx, sum.entryId, 'save', { tasks: 'Triage mail and draft replies' })
  const a = s.ctx.agents.get(id)!
  assert.equal(a.role, 'Inbox helper')
  assert.equal(a.roleBy, 'owner')
  assert.deepEqual(a.proactivity!.heartbeat, { enabled: true, everyMinutes: 60 })
  assert.match(a.instructions, /^Be brief\.\n\n<!-- botintro -->\n## Role\nInbox helper\n## Tasks\nTriage mail and draft replies\n## Scope\nGmail only\n<!-- \/botintro -->$/)
  assert.equal(s.state(id), 'done')
  const after = s.ctx.tx.get(sum.entryId)!.body
  assert.ok(after.kind === 'widget' && after.state === 'done' && after.note === 'Saved to profile')
  // tool is gone once done
  const edited = upsertSection(a.instructions + '\nTail.', { role: 'R2', tasks: 'T2', scope: 'S2' })
  assert.equal(edited.split('<!-- botintro -->').length, 2)
  assert.match(edited, /Be brief\.[\s\S]*## Role\nR2[\s\S]*<!-- \/botintro -->\nTail\.$/)
  assert.ok(!/Inbox helper/.test(edited))
  s.cleanup()
})

test('summary dismiss marks done without saving; delete drops the row', async () => {
  const s = mk([[text('Hi')]])
  const id = await s.create({ name: 'Ada' })
  await idle(s.ctx, id)
  const w = s.ctx.tx.add(id, s.ctx.agents.get(id)!.currentSessionId, { kind: 'widget', pluginId: 'botintro', type: 'botintro.summary', data: { role: 'R', tasks: 'T', scope: 'S' }, fallback: 'f', state: 'active' })
  const r = await runWidgetAction(s.ctx, w.entryId, 'dismiss')
  assert.ok(r.body.kind === 'widget' && r.body.note === 'Not saved')
  assert.equal(s.state(id), 'done')
  assert.equal(s.ctx.agents.get(id)!.role, undefined)
  await s.app.request(`/api/agents/${id}`, { method: 'DELETE', headers: H })
  assert.equal(s.state(id), undefined)
  s.cleanup()
})

const ask = (extra: Record<string, unknown> = {}) => toolUse('a1', 'ask_owner', { title: 'Which accounts?', options: [{ id: 'g', label: 'Gmail' }, { id: 'c', label: 'Calendar' }, { id: 'd', label: 'Drive' }], multi: true, ...extra })

test('intro: hidden first turn is in the model history (starts with a user message), not in the chat; brief mentions multi-select ask_owner', async () => {
  const s = mk([[text('Hi! I am Ada.')], [text('Got it.')]])
  const id = await s.create({ name: 'Ada' })
  await idle(s.ctx, id)
  assert.ok(!s.ctx.tx.page(id).some((e) => e.body.kind === 'user_message'))
  const first = s.claude.calls[0]!.messages[0]!
  assert.equal(first.role, 'user')
  assert.match(JSON.stringify(first.content), /Begin the setup conversation/)
  assert.match(JSON.stringify(s.claude.calls[0]!.system), /multi: true/)
  assert.match(JSON.stringify(s.claude.calls[0]!.system), /dismisses a question/)
  // owner replies mid-interview: history keeps alternating user/assistant from the hidden prompt on
  await s.app.request('/api/sendPrompt', { method: 'POST', headers: H, body: JSON.stringify({ agentId: id, messageId: 'm1', text: 'Mail triage' }) })
  await idle(s.ctx, id)
  assert.deepEqual(s.claude.calls[1]!.messages.map((m) => m.role), ['user', 'assistant', 'user'])
  s.cleanup()
})

test('intro question card: multi answer with Other reaches the Bot, then propose + save writes the profile', async () => {
  const s = mk([
    [text('Hi!')],
    [ask()],
    [text('Waiting.')],
    [toolUse('p1', 'propose_bot_profile', { role: 'Inbox helper', tasks: 'Triage mail', scope: 'Gmail, Calendar, Other: Notion', checkInMinutes: 0 })],
    [text('Check the card.')],
  ])
  const id = await s.create({ name: 'Ada' })
  await idle(s.ctx, id)
  await s.app.request('/api/sendPrompt', { method: 'POST', headers: H, body: JSON.stringify({ agentId: id, messageId: 'm1', text: 'Mail triage' }) })
  await idle(s.ctx, id)
  const q = card(s, id, 'core.choice')
  assert.equal(s.state(id), 'asked')
  await runWidgetAction(s.ctx, q.entryId, 'answer', { options: 'g\nc', other: 'Notion' })
  await idle(s.ctx, id)
  const msg = s.ctx.tx.page(id).find((e) => e.body.kind === 'user_message' && e.body.text.startsWith('[Answered'))!
  assert.ok(msg.body.kind === 'user_message' && msg.body.text === '[Answered "Which accounts?"] Gmail, Calendar, Other: Notion')
  assert.match(JSON.stringify(s.claude.calls.at(-2)!.messages.at(-1)), /Gmail, Calendar, Other: Notion/)
  assert.match(JSON.stringify(s.claude.calls.at(-1)!.system), /just created/) // brief still rides along while asked
  const sum = card(s, id, 'botintro.summary')
  await runWidgetAction(s.ctx, sum.entryId, 'save')
  const a = s.ctx.agents.get(id)!
  assert.equal(a.role, 'Inbox helper')
  assert.match(a.instructions, /## Scope\nGmail, Calendar, Other: Notion\n/)
  assert.equal(a.proactivity!.heartbeat.enabled, false)
  assert.equal(s.state(id), 'done')
  s.cleanup()
})

test('dismissing an intro question keeps the interview going', async () => {
  const s = mk([[text('Hi!')], [ask({ multi: undefined })], [text('Waiting.')]])
  const id = await s.create({ name: 'Ada' })
  await idle(s.ctx, id)
  await s.app.request('/api/sendPrompt', { method: 'POST', headers: H, body: JSON.stringify({ agentId: id, messageId: 'm1', text: 'go' }) })
  await idle(s.ctx, id)
  const r = await runWidgetAction(s.ctx, card(s, id, 'core.choice').entryId, 'dismiss')
  assert.ok(r.body.kind === 'widget' && r.body.note === 'Dismissed')
  assert.equal(s.state(id), 'asked')
  assert.ok(!s.ctx.tx.page(id).some((e) => e.body.kind === 'user_message' && e.body.text.startsWith('[Answered')))
  s.cleanup()
})
