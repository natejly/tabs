import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { TurnRequest } from '../../claude.js'
import { voiceHistory, runVoiceTurn } from './thread.js'

const voiceCall = (req: TurnRequest) => req.tools.length === 1 && (req.tools[0] as { name?: string }).name === 'voice_task'
const sys = (req: TurnRequest) => req.system.map((b) => ('text' in b ? b.text : '')).join('\n')
const main = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string, sessionId: string) => ctx.tx.page(id, undefined, 50, sessionId)

test('the voice thread is a separate lightweight conversation with the same agent and the same memory, kept apart from the main chat', async () => {
  const claude = new FakeClaude([() => [text('Pip is asleep.')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    await ctx.slots.get('memory', { agent }).note(agent.id, 'The dog is named Pip.', { scope: 'bot' })
    await runVoiceTurn(ctx, agent, 'What is the dog named?', () => {})
    const req = claude.calls[0]!
    assert.equal(voiceCall(req), true)
    assert.match(sys(req), new RegExp(agent.name))
    assert.match(sys(req), /The dog is named Pip/)
    assert.deepEqual(voiceHistory(ctx, agent.id).map((l) => l.text), ['What is the dog named?', 'Pip is asleep.'])
    assert.equal(main(ctx, agent.id, agent.currentSessionId).length, 0)
  } finally { cleanup() }
})

test('when you ask something quick, it answers you right there in voice', async () => {
  const claude = new FakeClaude([() => [text('I am fine.')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const deltas: string[] = []
    const r = await runVoiceTurn(ctx, agent, 'hey how are you', (d) => deltas.push(d))
    assert.equal(r.said, 'I am fine.')
    assert.equal(r.handoff, false)
    assert.deepEqual(deltas, ['I am fine.'])
    assert.equal(claude.calls.length, 1)
    assert.equal(main(ctx, agent.id, agent.currentSessionId).length, 0)
  } finally { cleanup() }
})

test('when you ask for real work, it posts a task into the main chat and keeps talking while the main chat does the work', async () => {
  const reply = (req: TurnRequest) => voiceCall(req)
    ? [text('On it.'), toolUse('h1', 'voice_task', { task: 'Check the calendar' })]
    : [text('Nothing tomorrow.')]
  const claude = new FakeClaude([reply, reply])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const deltas: string[] = []
    const r = await runVoiceTurn(ctx, agent, 'Please check the calendar and send the note', (d) => deltas.push(d))
    assert.equal(r.said, 'On it.')
    assert.equal(r.handoff, true)
    assert.ok(deltas.includes('On it.'))
    await ctx.loop.idle(agent.id)
    const bodies = main(ctx, agent.id, agent.currentSessionId).map((e) => e.body)
    assert.equal(bodies.filter((b) => b.kind === 'user_message').length, 0)
    assert.deepEqual(bodies.filter((b) => b.kind === 'event_line').map((b) => b.kind === 'event_line' ? b.text : ''), ['Task from voice: Check the calendar'])
    assert.equal(claude.calls.filter((c) => !voiceCall(c)).length, 1)
  } finally { cleanup() }
})

test('when that work finishes, voice gets a short summary, and the main chat never sees the voice back-and-forth', async () => {
  const reply = (req: TurnRequest) => voiceCall(req)
    ? [text('On it.'), toolUse('h1', 'voice_task', { task: 'Check the calendar' })]
    : [text('Nothing tomorrow.')]
  const claude = new FakeClaude([reply, reply])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    await runVoiceTurn(ctx, agent, 'Please check the calendar and send the note', () => {})
    await ctx.loop.idle(agent.id)
    await waitFor(() => voiceHistory(ctx, agent.id).some((l) => l.text === 'Nothing tomorrow.'))
    const raw = JSON.stringify(main(ctx, agent.id, agent.currentSessionId))
    assert.equal(raw.includes('Please check the calendar'), false)
    assert.equal(raw.includes('On it.'), false)
    assert.ok(raw.includes('Task from voice: Check the calendar'))
    const lines = voiceHistory(ctx, agent.id)
    assert.ok(lines.some((l) => l.role === 'user' && l.text.startsWith('Please check')))
    assert.ok(lines.some((l) => l.text === 'On it.'))
    assert.ok(lines.some((l) => l.text === 'Nothing tomorrow.'))
  } finally { cleanup() }
})
