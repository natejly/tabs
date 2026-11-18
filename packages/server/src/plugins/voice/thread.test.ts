import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { TurnRequest } from '../../claude.js'
import type { PluginManifest } from '../types.js'
import { makeVoice } from './index.js'
import { VOICE_EFFORT, clearPreface, prewarmVoice, handoffPrompt, isDelegation, isQuickLookup, noteVoiceApproval, oneLine, runVoiceTurn, setVoiceLive, summaryOf, voiceHistory } from './thread.js'

const LONG_REPLY = 'Sure, I can help with that. The afternoon is open, so you could move the call. Want me to check the rest of the week too? There is also a note from yesterday that I have not read yet, and it might change the plan.'

const voiceCall = (req: TurnRequest) => req.system.some((b) => 'text' in b && b.text.includes('Voice thread'))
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
    ? [toolUse('h1', 'voice_task', { task: 'Check the calendar' })]
    : [text('Nothing tomorrow.')]
  const claude = new FakeClaude([reply, reply])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const deltas: string[] = []
    const r = await runVoiceTurn(ctx, agent, 'Please check the calendar and send the note', (d) => deltas.push(d))
    assert.equal(r.said, '')
    assert.equal(r.handoff, true)
    assert.equal(deltas.length, 1) // only the spoken ack
    await ctx.loop.idle(agent.id)
    const bodies = main(ctx, agent.id, agent.currentSessionId).map((e) => e.body)
    assert.equal(bodies.filter((b) => b.kind === 'user_message').length, 0)
    assert.deepEqual(bodies.filter((b) => b.kind === 'event_line').map((b) => b.kind === 'event_line' ? b.text : ''), ['Task from voice: Check the calendar'])
    assert.equal(claude.calls.filter((c) => !voiceCall(c)).length, 1)
  } finally { cleanup() }
})

test('when that work finishes, voice gets a short summary, and the main chat never sees the voice back-and-forth', async () => {
  const reply = (req: TurnRequest) => voiceCall(req)
    ? [toolUse('h1', 'voice_task', { task: 'Check the calendar' })]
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
    assert.ok(lines.some((l) => l.text === 'Nothing tomorrow.'))
  } finally { cleanup() }
})

test('a spoken reply keeps every fact, only a runaway reply is capped, and the prompt says so', async () => {
  const claude = new FakeClaude([() => [text(LONG_REPLY)]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const r = await runVoiceTurn(ctx, agent, 'what does the afternoon look like', () => {})
    assert.equal(r.said, LONG_REPLY)
    assert.match(sys(claude.calls[0]!), /never drop key information/)
    assert.match(sys(claude.calls[0]!), /no markdown/)
    assert.match(sys(claude.calls[0]!), /Never use filler/)
    assert.match(sys(claude.calls[0]!), /proactive/)
    assert.ok(JSON.stringify(claude.calls[0]!.tools).includes('read_app_settings'))
  } finally { cleanup() }
})

test('aborting a voice turn saves nothing and does not hand the task off', async () => {
  const ac = new AbortController()
  const claude = new FakeClaude([() => {
    ac.abort()
    return [toolUse('h1', 'voice_task', { task: 'Check the calendar' })]
  }])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const r = await runVoiceTurn(ctx, agent, 'Please send the note', () => {}, ac.signal)
    assert.equal(r.said, '')
    assert.equal(r.handoff, false)
    assert.equal(voiceHistory(ctx, agent.id).length, 0)
    assert.equal(main(ctx, agent.id, agent.currentSessionId).length, 0)
  } finally { cleanup() }
})

const calPlugin = (run: PluginManifest['tools'][number]['run']): PluginManifest => ({
  id: 'cal', name: 'Cal', icon: 'x', version: '1', description: 'stub', hot: [], outbound: [], defaultEnabled: false,
  tools: [{ name: 'calendar_events', description: 'List events', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'], summary: () => 'events', run }],
})

test('a handoff speaks no acknowledgement, on the small model', async () => {
  const order: string[] = []
  const claude = new FakeClaude([(req) => {
    order.push('model')
    assert.match(req.model, /sonnet/) // the Background model: Anthropic's low tier is Sonnet 5.5 (3c9fd040)
    return [toolUse('h1', 'voice_task', { task: 'Draft the email' })]
  }, () => [text('Sent.')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.settings.put({ voiceAckMs: 0 }, 'owner')
    const agent = ctx.agents.ensureMain()
    const r = await runVoiceTurn(ctx, agent, 'draft an email to Sam and send it', (d) => { if (d.startsWith('Okay')) order.push('ack') })
    assert.deepEqual(order, ['model'])
    assert.equal(r.handoff, true)
    assert.equal(r.said, '')
    assert.equal(isDelegation('draft an email to Sam and send it'), true)
    assert.equal(isDelegation('hey how are you'), false)
    await ctx.loop.idle(agent.id)
  } finally { cleanup() }
})

test('a silent handoff speaks a short ack first, outside said and the voice history', async () => {
  const claude = new FakeClaude([() => [toolUse('h1', 'voice_task', { task: 'Draft the email' })]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const deltas: string[] = []
    const r = await runVoiceTurn(ctx, agent, 'draft an email to Sam and send it', (d) => deltas.push(d))
    assert.equal(deltas.length, 1)
    assert.match(deltas[0]!, /^(Sure, on it\.|Okay, I'll take care of that\.|Got it, starting on that\.) $/)
    assert.equal(r.said, '')
    assert.equal(r.handoff, true)
    assert.equal(voiceHistory(ctx, agent.id).some((l) => l.text.includes(deltas[0]!.trim())), false)
    await ctx.loop.idle(agent.id)
  } finally { cleanup() }
})

test('a barge-in flag only drops the silence timer: a silent handoff is still acked', async () => {
  const claude = new FakeClaude([() => [toolUse('h1', 'voice_task', { task: 'Draft the email' })]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const deltas: string[] = []
    const r = await runVoiceTurn(ctx, agent, 'draft an email to Sam and send it', (d) => deltas.push(d), undefined, true)
    assert.equal(deltas.length, 1)
    assert.equal(r.said, '')
    assert.equal(r.handoff, true)
    await ctx.loop.idle(agent.id)
  } finally { cleanup() }
})

test('latency budget: the handoff ack lands when the tool call starts, not when the message ends', async () => {
  const claude = new FakeClaude([])
  let messageEnded = false // ordering, not a clock: under load every duration stretches, but the ack must still come before the message ends
  claude.stream = async (_req, h) => {
    await new Promise((r) => setTimeout(r, 50))
    h.tool?.('voice_task')
    await new Promise((r) => setTimeout(r, 600))
    messageEnded = true
    return { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [toolUse('h1', 'voice_task', { task: 'Draft the email' })], stop_reason: 'tool_use' } as never
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const t0 = Date.now()
    let first = -1
    let endedAtAck: boolean | undefined
    const r = await runVoiceTurn(ctx, agent, 'draft an email to Sam and send it', () => { if (first < 0) { first = Date.now() - t0; endedAtAck = messageEnded } }, undefined, true)
    assert.ok(first >= 0 && endedAtAck === false, `ack at ${first}ms, message ended before it: ${endedAtAck}`)
    assert.ok(Date.now() - t0 >= 600)
    assert.equal(r.said, '')
    await ctx.loop.idle(agent.id)
  } finally { cleanup() }
})

test('a calendar lookup is answered in the voice thread, and is not handed to the main chat', async () => {
  const order: string[] = []
  const claude = new FakeClaude([(req) => {
    order.push('model')
    assert.match(String((req.messages.at(-1) as { content?: string }).content), /Calendar data/)
    assert.match(req.model, /sonnet/) // the Background model: Anthropic's low tier is Sonnet 5.5 (3c9fd040)
    return [text('You have a meeting at three.')]
  }])
  const { ctx, cleanup } = makeCtx(claude, undefined, [calPlugin(async () => { order.push('tool'); return '[{"title":"Meeting"}]' })])
  try {
    const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: ['core', 'cal'] })
    const r = await runVoiceTurn(ctx, agent, "what's on my calendar", () => {})
    assert.equal(r.handoff, false)
    assert.equal(r.end, false)
    assert.ok(order.indexOf('tool') < order.indexOf('model'))
    assert.doesNotMatch(r.said, /Let me check/)
    assert.match(r.said, /meeting at three/)
    assert.equal(main(ctx, agent.id, agent.currentSessionId).filter((e) => e.body.kind === 'user_message' || e.body.kind === 'event_line').length, 0)
    assert.equal(isQuickLookup('Please check the calendar and send the note'), false)
  } finally { cleanup() }
})

test('the voice agent says goodbye and hangs up through the end flag', async () => {
  const claude = new FakeClaude([() => [text('Talk soon.'), toolUse('e1', 'voice_end', {})]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const r = await runVoiceTurn(ctx, agent, "that's all", () => {})
    assert.equal(r.end, true)
    assert.equal(r.handoff, false)
    assert.match(r.said, /Talk soon/)
    assert.equal(main(ctx, agent.id, agent.currentSessionId).length, 0)
  } finally { cleanup() }
})

test('while a call is open, a main-chat update is handed back to the voice thread and the main chat stays free of the voice lines', async () => {
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude, undefined, [makeVoice()])
  try {
    const agent = ctx.agents.ensureMain()
    const voice = ctx.plugins.get('voice')!
    const heard: string[] = []
    ctx.hub.subscribe((ch, p) => { if (ch === 'voice') heard.push((p as { text: string }).text) })
    voice.turnDone!(ctx, { agentId: agent.id, source: 'user', text: 'The draft is sent.', messageId: 'm-quiet', messageText: 'send it' })
    assert.equal(heard.length, 0)
    setVoiceLive(agent.id, true)
    voice.turnDone!(ctx, { agentId: agent.id, source: 'user', text: 'The draft is sent.', messageId: 'm-live', messageText: 'send it' })
    const tool = voice.tools.find((t) => t.name === 'voice_handback')!
    const out = await tool.run({ text: 'Still checking the other day.' }, { ctx, t: { agent } } as never)
    assert.match(out, /next pause/)
    assert.deepEqual(heard, ['The draft is sent.', 'Still checking the other day.'])
    const lines = voiceHistory(ctx, agent.id).map((l) => l.text)
    assert.ok(lines.includes('The draft is sent.'))
    assert.equal(JSON.stringify(main(ctx, agent.id, agent.currentSessionId)).includes('Still checking'), false)
    setVoiceLive(agent.id, false)
    assert.match(await tool.run({ text: 'Nope.' }, { ctx, t: { agent } } as never), /No voice call/)
  } finally { cleanup() }
})

test('a spoken command is real work: it goes to the main chat with where to run it and how to report back', async () => {
  const reply = (req: TurnRequest) => voiceCall(req)
    ? [toolUse('h1', 'voice_task', { task: 'Run git status in the terminal' })]
    : [text('Clean working tree.')]
  const claude = new FakeClaude([reply, reply])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    assert.equal(isDelegation('run git status in the terminal'), true)
    assert.equal(isDelegation('can you execute the build script'), true)
    assert.equal(isQuickLookup('what is on my calendar'), true)
    const agent = ctx.agents.ensureMain()
    const r = await runVoiceTurn(ctx, agent, 'run git status in the terminal', () => {})
    assert.equal(r.handoff, true)
    assert.match(sys(claude.calls[0]!), /never say you cannot run commands/i)
    await ctx.loop.idle(agent.id)
    const mainReq = claude.calls.find((c) => !voiceCall(c))!
    const asked = JSON.stringify(mainReq.messages)
    assert.match(asked, /run git status in the terminal/)
    assert.match(asked, /owner's Mac/)
    assert.match(asked, /normal approval rules/)
    assert.equal(handoffPrompt('Draft the email'), 'Draft the email')
  } finally { cleanup() }
})

test('a pending approval during a call is spoken; with no call nothing is said', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    noteVoiceApproval(ctx, agent.id, 'Run on your Mac')
    assert.equal(voiceHistory(ctx, agent.id).length, 0)
    setVoiceLive(agent.id, true)
    noteVoiceApproval(ctx, agent.id, 'Run on your Mac')
    assert.deepEqual(voiceHistory(ctx, agent.id).map((l) => l.text), ['I need your approval on screen for Run on your Mac.'])
    setVoiceLive(agent.id, false)
  } finally { cleanup() }
})

test('the voice model cannot narrow a command: the owner\'s words go over, the note sends CLI agents to the Mac terminal, and the chat line is one short line', async () => {
  const written = 'Attempt this through a safe, non-interactive shell command on your own Linux box, not a terminal UI and not the owner\'s Mac. Interact with Cursor CLI and send it hi.'
  const reply = (req: TurnRequest) => voiceCall(req) ? [toolUse('h1', 'voice_task', { task: written })] : [text('Cursor said hi back. It is open in the terminal view.')]
  const claude = new FakeClaude([reply, reply])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    setVoiceLive(agent.id, true)
    const r = await runVoiceTurn(ctx, agent, 'open Cursor CLI in the terminal and say hi', () => {})
    assert.equal(r.handoff, true)
    assert.match(sys(claude.calls[0]!), /Never add where or how to run it/)
    await ctx.loop.idle(agent.id)
    const asked = JSON.stringify(claude.calls.find((c) => !voiceCall(c))!.messages)
    assert.doesNotMatch(asked, /own Linux box/)
    assert.match(asked, /open Cursor CLI in the terminal and say hi/)
    assert.match(asked, /overrides any where-or-how wording/)
    assert.match(asked, /Claude Code/)
    const lines = main(ctx, agent.id, agent.currentSessionId).flatMap((e) => e.body.kind === 'event_line' ? [e.body.text] : [])
    assert.deepEqual(lines, ['Task from voice: open Cursor CLI in the terminal and say hi'])
    assert.equal(oneLine(written), 'Attempt this through a safe, non-interactive shell command on your own Linux…')
    await waitFor(() => voiceHistory(ctx, agent.id).some((l) => l.text === 'Cursor said hi back.'))
    assert.equal(summaryOf('Done. **Bold** extra.\n```\nlog\n```'), 'Done.')
    setVoiceLive(agent.id, false)
  } finally { cleanup() }
})

test('spoken turns run at low effort whatever the global setting, on both the converse and lookup paths', async () => {
  const claude = new FakeClaude([() => [text('Fine.')], () => [text('Nothing on.')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.settings.put({ effort: 'high' }, 'owner')
    const agent = ctx.agents.ensureMain()
    await runVoiceTurn(ctx, agent, 'how are you', () => {})
    await runVoiceTurn(ctx, agent, "what's on my calendar", () => {})
    assert.deepEqual(claude.calls.map((c) => c.effort), [VOICE_EFFORT, VOICE_EFFORT])
    assert.equal(VOICE_EFFORT, 'low')
  } finally { cleanup() }
})

test('the owner\'s spoken-replies model mode reaches routing: same keeps the Bot model, fast takes the small one', async () => {
  const claude = new FakeClaude([() => [text('a')], () => [text('b')], () => [text('c')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    await runVoiceTurn(ctx, agent, 'hi there', () => {}, undefined, false, 'same')
    await runVoiceTurn(ctx, agent, 'hi again', () => {}, undefined, false, 'fast')
    await runVoiceTurn(ctx, agent, 'hi once more', () => {})
    const [same, fast, auto] = claude.calls.map((c) => c.model)
    assert.equal(same, ctx.settings.modelFor(agent))
    assert.notEqual(fast, same)
    assert.equal(auto, fast) // short chit-chat under auto goes to the small model too
  } finally { cleanup() }
})

test('the preface is built once per 30 s per Bot and cleared on demand', async () => {
  const claude = new FakeClaude([() => [text('a')], () => [text('b')], () => [text('c')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    await runVoiceTurn(ctx, agent, 'hello', () => {})
    await ctx.slots.get('memory', { agent }).note(agent.id, 'The dog is named Pip.', { scope: 'bot' })
    await runVoiceTurn(ctx, agent, 'hello again', () => {})
    assert.doesNotMatch(sys(claude.calls[1]!), /named Pip/) // cached system from the first turn
    assert.equal(claude.calls[1]!.system, claude.calls[0]!.system)
    clearPreface(ctx, agent.id)
    await runVoiceTurn(ctx, agent, 'hello third', () => {})
    assert.match(sys(claude.calls[2]!), /named Pip/)
  } finally { cleanup() }
})

test('prewarmVoice warms each routable model with the voice system and tools, swallows errors, and skips clients without prewarm', async () => {
  const claude = new FakeClaude([])
  const warmed: TurnRequest[] = []
  ;(claude as unknown as { prewarm: (r: TurnRequest) => Promise<unknown> }).prewarm = async (r) => { warmed.push(r); if (warmed.length === 1) throw new Error('boom'); return {} }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    await prewarmVoice(ctx, agent)
    assert.ok(warmed.length >= 1)
    assert.ok(warmed.every((r) => voiceCall(r) && r.effort === 'low' && r.source === 'prewarm' && (r.tools?.length ?? 0) >= 2))
    assert.equal(new Set(warmed.map((r) => r.model)).size, warmed.length)
    const plain = makeCtx(new FakeClaude([]))
    try { await prewarmVoice(plain.ctx, plain.ctx.agents.ensureMain()) } finally { plain.cleanup() }
  } finally { cleanup() }
})
