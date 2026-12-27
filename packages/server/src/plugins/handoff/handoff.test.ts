import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { FakeBox, FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import { runWidgetAction } from '../core/widgets.js'
import { buildHandoff } from './build.js'
import type { HandoffData } from './build.js'

const widgets = (es: Entry[]) => es.filter((e) => e.body.kind === 'widget' && e.body.type === 'handoff.summary')
const data = (e: Entry) => (e.body as { data: HandoffData }).data

const rig = (script: ConstructorParameters<typeof FakeClaude>[0], o: { ask?: boolean } = {}) => {
  const claude = new FakeClaude(script)
  const box = new FakeBox()
  const { ctx, cleanup: clean } = makeCtx(claude, box)
  const keep = setInterval(() => {}, 100) // an owner-turn approval timer is unref'd; keep the loop alive while it runs
  const cleanup = () => { clearInterval(keep); clean() }
  const main = ctx.agents.ensureMain()
  if (o.ask) { ctx.agents.update(main.id, { approvalModes: { box_shell: 'needs-approval' } }); ctx.approvals.attendedTtlMs = 40 }
  const say = async (messageId: string, t: string, initiator?: 'task') => {
    await ctx.loop.sendPrompt({ agentId: main.id, messageId, text: t, ...(initiator ? { initiator } : {}) })
    await ctx.loop.idle(main.id)
    await new Promise((r) => setTimeout(r, 50)) // turnEnd runs after the reply, off the critical path
  }
  const entries = () => ctx.tx.page(main.id, undefined, 300, ctx.agents.get(main.id)!.currentSessionId)
  return { ctx, main, box, cleanup, say, entries, claude }
}

test('buildHandoff: an expired approval is a Needs you item that can be resumed; a denied one cannot', () => {
  const base = { outcome: 'blocked' as const, reasons: ['denied:box_shell'], files: [] }
  const exp = buildHandoff({ ...base, asks: [{ status: 'expired', title: 'Run a command on Bot' }] })
  assert.deepEqual([exp.status, exp.needs, exp.resume], ['needs', ['Run a command on Bot (the approval expired)'], 'Run a command on Bot'])
  const den = buildHandoff({ ...base, asks: [{ status: 'denied', title: 'Run a command on Bot' }] })
  assert.equal(den.resume, undefined)
  assert.deepEqual([den.status, den.needs], ['done', []]) // handoff-on-deny: the owner's own denial raises nothing
  const mode = buildHandoff({ ...base, asks: [{ status: 'denied', title: 'Run a command on Bot', by: 'mode' }] })
  assert.deepEqual(mode.needs, ['Run a command on Bot (blocked by your approval settings)'])
})

test('plain chat and a clean read-only turn post no card', async () => {
  const r = rig([[text('Hello.')], [toolUse('t1', 'memory_recall', { regex: 'a' })], [text('Found nothing.')], [text('Found nothing.')]])
  try {
    await r.say('m1', 'hi')
    await r.say('m2', 'look it up')
    assert.equal(widgets(r.entries()).length, 0)
  } finally { r.cleanup() }
})

test('open todos: no card; the reply text is untouched and the outcome is still partial', async () => {
  const todos = [{ id: 's1', content: 'write intro', status: 'completed' }, { id: 's2', content: 'write outro', status: 'pending' }]
  const r = rig([[toolUse('p1', 'todo_write', { todos })], [text('Wrote the intro.')], [text('The outro is still open.')]])
  const events: Record<string, unknown>[] = []
  r.ctx.trace.event = (d) => void events.push(d)
  try {
    await r.say('m1', 'write it')
    assert.equal(widgets(r.entries()).length, 0)
    assert.equal(r.entries().some((e) => e.body.kind === 'assistant_text' && /outro is still open/.test(JSON.stringify(e.body))), true)
    assert.equal(events.find((e) => e.type === 'turn_end')?.outcome, 'partial')
  } finally { r.cleanup() }
})

test('an unverified write alone posts no card (the outcome is still recorded)', async () => {
  const w = rig([[toolUse('t1', 'box_write_file', { path: '/home/box/a.txt', content: 'x' })], [text('Saved.')]])
  try {
    await w.say('m1', 'save a file')
    assert.equal(widgets(w.entries()).length, 0)
  } finally { w.cleanup() }
})

test('a run whose only step failed posts no card (the reply and the failed step are the record)', async () => {
  const w = rig([[toolUse('t1', 'memory_note', {})], [text('That failed.')], [toolUse('t2', 'memory_note', {})], [text('Still failing.')]])
  try {
    await w.say('m1', 'remember it')
    assert.equal(widgets(w.entries()).length, 0)
  } finally { w.cleanup() }
})

test('buildHandoff: files only, no status lines', () => {
  const d = buildHandoff({ outcome: 'unverified', reasons: ['unverified_write'], files: [{ id: 'f', name: 'a.md', size: 1, kind: 'md', version: 1 }], asks: [] })
  assert.deepEqual([d.status, d.needs], ['done', []])
})

test('an unattended blocked turn: the card says Needs you and no second notice is posted', async () => {
  const r = rig([[toolUse('t1', 'box_shell', { command: 'echo 1' })], [text('I could not run it.')]])
  try {
    r.ctx.agents.update(r.main.id, { approvalModes: { box_shell: 'blocked' } })
    await r.say('m1', 'run it', 'task')
    const ws = widgets(r.entries())
    assert.equal(ws.length, 1)
    assert.equal(data(ws[0]!).status, 'needs')
    assert.equal(r.ctx.inbox.list().some((i) => i.pluginId === 'handoff'), false) // the handoff card is the notice
  } finally { r.cleanup() }
})

test('an expired approval: Needs you with a resume button; Approve and resume asks again and runs nothing before approval', async () => {
  const r = rig([[toolUse('t1', 'box_shell', { command: 'echo first' })], [text('The approval ran out.')], [toolUse('t2', 'box_shell', { command: 'echo first' })], [text('Done.')]], { ask: true })
  try {
    await r.say('m1', 'run echo')
    assert.deepEqual(r.box.commands, [])
    const ws = widgets(r.entries())
    assert.equal(ws.length, 1)
    const d = data(ws[0]!)
    assert.equal(d.status, 'needs')
    assert.match(d.needs[0]!, /approval expired/)
    assert.ok(d.resume)
    // the click: a paired device is refused, the owner's goes through
    await assert.rejects(runWidgetAction(r.ctx, ws[0]!.entryId, 'resume', {}, { kind: 'device' } as never), /home device/)
    r.ctx.approvals.attendedTtlMs = 60_000
    await runWidgetAction(r.ctx, ws[0]!.entryId, 'resume', {}, { kind: 'owner' } as never)
    await new Promise((res) => setTimeout(res, 150))
    assert.match(JSON.stringify(r.claude.calls.at(-1)?.messages), /Continue the task; the step that needed approval was: /)
    const pending = r.ctx.approvals.pending()
    assert.equal(pending.length, 1, 'a real pending approval card')
    assert.deepEqual(r.box.commands, [], 'nothing ran before the owner approved')
    assert.equal(r.ctx.approvals.resolve(pending[0]!.approvalId, 'allow-once', undefined, undefined, pending[0]!.actionHash), true)
    await r.ctx.loop.idle(r.main.id)
    await new Promise((res) => setTimeout(res, 100))
    assert.equal(r.box.commands.length, 1)
    // the continuation updated the same card instead of stacking a second one
    const after = widgets(r.entries())
    assert.equal(after.length, 1)
    assert.equal(data(after[0]!).resume, undefined)
  } finally { r.cleanup() }
})

test('a new card closes the older live one instead of stacking live cards', async () => {
  const r = rig([[toolUse('b1', 'box_shell', { command: 'echo 1' })], [text('Could not run it.')], [toolUse('b2', 'box_shell', { command: 'echo 2' })], [text('Could not run that either.')]])
  try {
    r.ctx.agents.update(r.main.id, { approvalModes: { box_shell: 'blocked' } })
    await r.say('m1', 'go', 'task')
    await r.say('m2', 'go on', 'task')
    const ws = widgets(r.entries())
    assert.equal(ws.length, 2)
    assert.deepEqual(ws.map((e) => (e.body as { state: string }).state), ['done', 'active'])
  } finally { r.cleanup() }
})

test('the outcome reaches the trace turn_end event and the turnDone hook; plain chat has none', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'box_write_file', { path: '/home/box/a.txt', content: 'x' })], [text('Saved.')], [text('Saved, not checked.')], [text('Hi.')]]) // the third is its answer to the one "check your work" note
  const seen: { outcome?: string; reasons?: string[]; text: string }[] = []
  const spy = { id: 'spy', name: 'Spy', icon: 'check', version: '1.0.0', description: 'test', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, alwaysOn: true, turnDone: (_c: unknown, e: { outcome?: string; outcomeReasons?: string[]; text: string }) => void seen.push({ outcome: e.outcome, reasons: e.outcomeReasons, text: e.text }) }
  const { ctx, cleanup } = makeCtx(claude, new FakeBox(), [spy as never])
  const events: Record<string, unknown>[] = []
  ctx.trace.event = (d) => void events.push(d)
  try {
    const main = ctx.agents.ensureMain()
    for (const [id, t] of [['m1', 'save a file'], ['m2', 'hi']] as const) { await ctx.loop.sendPrompt({ agentId: main.id, messageId: id, text: t }); await ctx.loop.idle(main.id) }
    assert.deepEqual(events.filter((e) => e.type === 'turn_end').map((e) => [e.outcome, e.outcomeReasons]), [['unverified', ['unverified_write']], [undefined, undefined]])
    assert.deepEqual(seen.map((s) => [s.outcome, s.text]), [['unverified', 'Saved, not checked.'], [undefined, 'Hi.']])
  } finally { cleanup() }
})

test('a denied approval names its own Bot and tool, and never shows in another Bot\'s chat', async () => {
  const r = rig([[toolUse('t1', 'box_write_file', { path: '/home/box/a.txt', content: 'x' })], [text('Could not write it.')], [text('Hi from B.')]], { ask: true })
  try {
    const other = r.ctx.agents.create({ name: 'Other' })
    await r.say('m1', 'write a file') // the card expires unanswered (attendedTtlMs is 40 ms)
    const mine = widgets(r.entries())
    assert.equal(mine.length, 1)
    const line = data(mine[0]!).needs.join(' ')
    assert.doesNotMatch(line, /Tabs/, 'the generic gate title ("Tabs\'s computer") is not what the owner reads')
    assert.match(line, /Write a file on .*computer/)
    assert.match(line, new RegExp(r.ctx.agents.get(r.main.id)!.name))
    await r.ctx.loop.sendPrompt({ agentId: other.id, messageId: 'o1', text: 'hello' })
    await r.ctx.loop.idle(other.id)
    await new Promise((res) => setTimeout(res, 50))
    const theirs = r.ctx.tx.page(other.id, undefined, 100, r.ctx.agents.get(other.id)!.currentSessionId)
    assert.equal(widgets(theirs).length, 0, 'no card crosses into another Bot\'s chat')
  } finally { r.cleanup() }
})

test('an ask_owner turn adds no "Needs you: your answer to the question above" card beside the question card', async () => {
  const r = rig([[toolUse('p1', 'file_read', { path: 'missing-file.md' })], [toolUse('a1', 'ask_owner', { title: 'Which one?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] })], [text('Which one do you want?')]])
  try {
    await r.say('m1', 'help me pick')
    assert.equal(r.entries().some((e) => e.body.kind === 'widget' && e.body.type === 'core.choice'), true)
    assert.equal(widgets(r.entries()).length, 0)
  } finally { r.cleanup() }
})

test('delivered files get no "Done" summary card listing them again', async () => {
  const r = rig([[text('hi')]])
  try {
    const t = { agent: r.ctx.agents.get(r.main.id)!, tAgentId: r.main.id, tSessionId: r.ctx.agents.get(r.main.id)!.currentSessionId, author: undefined } as never
    const startedAt = Date.now() - 10
    r.ctx.tx.add(r.main.id, r.ctx.agents.get(r.main.id)!.currentSessionId, { kind: 'widget', pluginId: 'files', type: 'files.delivered', data: { files: [{ id: 'f1', name: 'a.md', size: 1, kind: 'md', version: 1 }] }, fallback: 'a.md', state: 'active' })
    const { default: handoff } = await import('./index.js')
    await handoff.turnEnd!(r.ctx, t, {} as never, { finalText: 'Here it is.', startedAt, signal: new AbortController().signal, outcome: 'done', outcomeReasons: [] })
    assert.equal(widgets(r.entries()).length, 0)
  } finally { r.cleanup() }
})
