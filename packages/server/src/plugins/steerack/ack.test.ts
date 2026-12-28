import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, EntryBody } from '@tabs/protocol'
import { addMac, FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { ack, activityNote, buildUser, cleanAck, SYSTEM } from './ack.js'

const entry = (body: EntryBody, createdAt: number) => ({ body, createdAt }) as Entry
const call = (name: string, createdAt: number) => entry({ kind: 'tool_call', toolUseId: 't', name, input: {}, status: 'done' } as EntryBody, createdAt)

test('cleanAck: first line, strips quotes/emoji/markdown, rejects empty or long', () => {
  assert.equal(cleanAck('"On it, switching to B." 👍\nextra'), 'On it, switching to B.')
  assert.equal(cleanAck('**Sure**, `B` it is'), 'Sure, B it is')
  assert.equal(cleanAck("I'll take your question into account."), undefined)
  assert.equal(cleanAck('Taking that into consideration.'), undefined)
  assert.equal(cleanAck('Got it, adding biotech and patient care.'), 'Got it, adding biotech and patient care.')
  assert.equal(cleanAck(''), undefined) // a question: no ack, the main turn answers
  assert.equal(cleanAck('   '), undefined)
  assert.equal(cleanAck(42), undefined)
  assert.equal(cleanAck(Array(25).fill('word').join(' ')), undefined) // too long: rejected, not cut
})

test('prompt: questions get no ack, the steered turn is told to answer; bans into account', () => {
  assert.match(SYSTEM, /question[^.]*empty string/)
  assert.match(SYSTEM, /Never write "take into account"/)
})

test('steer: the model sees an answer-the-question note after the steered text', async () => {
  const { ctx, claude, main, cleanup, release } = await steerRun(() => ({ ack: '' }))
  try {
    release()
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls[1].messages.at(-1)), /answer it directly in your next message/)
    assert.equal(acks(ctx, main.id).length, 0)
  } finally { cleanup() }
})

test('prompt: constant system, user carries the message and the activity note', () => {
  assert.doesNotMatch(SYSTEM, /\d{4}|\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/)
  const u = buildUser('do B instead', 'Searching the web')
  assert.match(u, /<new_message>do B instead<\/new_message>/)
  assert.match(u, /<current_activity>Searching the web<\/current_activity>/)
  assert.equal(activityNote([call('web_search', 1), call('host_shell', 5)], 3), activityNote([call('host_shell', 5)], 0))
  assert.equal(activityNote([call('host_shell', 1)], 3), 'Thinking') // older than this turn
})

async function steerRun(reviewer: (r: { source?: string }) => unknown) {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'rm x' })], [text('ok, B')]], (r) => reviewer(r))
  // hold the steered continuation (call 1) so the turn is still running when the ack lands
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const stream = claude.stream.bind(claude)
  claude.stream = async (req, h) => (claude.calls.length === 1 && (await gate), stream(req, h))
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
  const main = ctx.agents.ensureMain()
  await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'a', text: 'do A' })
  await waitFor(() => ctx.tx.page(main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
  assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 's1', text: 'do B instead' })).mode, 'steered')
  return { ctx, claude, main, cleanup, release }
}
const acks = (ctx: { tx: { page(id: string): Entry[] } }, id: string) => ctx.tx.page(id).flatMap((e) => (e.body.kind === 'assistant_text' && e.body.replyTo === 's1' ? [e.body] : []))

test('steer ack: cheap-model text lands as a reply to the steering message; the steer is unchanged', async () => {
  const { ctx, claude, main, cleanup, release } = await steerRun((r) => (r.source === 'steer_ack' ? { ack: 'On it, switching to B.' } : { verdict: 'allow', reason: '' }))
  try {
    await waitFor(() => acks(ctx, main.id).length === 1) // lands while the turn is held
    release()
    await ctx.loop.idle(main.id)
    const r = claude.reviews.find((x) => x.source === 'steer_ack')!
    assert.match(r.user, /<new_message>do B instead<\/new_message>/)
    assert.equal(claude.calls.length, 2) // same turn, two steps
    // the model history (separate msgs store) never sees the ack
    assert.ok(!JSON.stringify(ctx.msgs.load(main.currentSessionId)).includes('On it, switching'))
    assert.deepEqual(acks(ctx, main.id).map((b) => b.text), ['On it, switching to B.']) // replyTo s1 by construction of acks()
  } finally { cleanup() }
})

test('steer ack: direct ack() posts only while the turn runs; timeout, throw and junk post nothing', async () => {
  const { ctx, claude, main, cleanup, release } = await steerRun(() => ({ ack: 'Noted.' }))
  try {
    release()
    await ctx.loop.idle(main.id)
    const t = { agentId: main.id, sessionId: main.currentSessionId, since: 0, messageId: 's1', text: 'do B instead' }
    const n = () => ctx.tx.page(main.id).length
    const before = n()
    await ack(ctx, t) // idle now: late
    assert.equal(n(), before)
    ctx.agents.setStatus(main.id, 'working')
    claude.reviewer = () => new Promise(() => {})
    let sig: AbortSignal | undefined
    claude.reviewer = (r) => { sig = r.signal; return new Promise(() => {}) }
    await ack(ctx, t, 20) // never resolves
    assert.equal(sig?.aborted, true) // the timed-out call is cancelled, not left billing
    claude.reviewer = () => { throw new Error('boom') }
    await ack(ctx, t)
    claude.reviewer = () => ({ ack: '' })
    await ack(ctx, t)
    assert.equal(n(), before)
    claude.reviewer = () => ({ ack: 'Noted.' })
    await ack(ctx, t)
    assert.equal(n(), before + 1)
    const calls = claude.reviews.length
    ctx.agents.update(main.id, { model: 'local:x' })
    await ack(ctx, t)
    assert.equal(claude.reviews.length, calls + 1) // a local Bot acks on its own model: the Background model resolves to it
    assert.equal(claude.reviews.at(-1)!.model, 'local:x')
  } finally { cleanup() }
})

test('steer ack: a "thanks" gets none and costs no model call; nor does a message the Bot already reacted to', async () => {
  const { ctx, claude, main, cleanup, release } = await steerRun(() => ({ ack: 'Noted.' }))
  try {
    release()
    await ctx.loop.idle(main.id)
    ctx.agents.setStatus(main.id, 'working')
    const t = { agentId: main.id, sessionId: main.currentSessionId, since: 0, messageId: 's1', text: 'thanks!' }
    const n = () => acks(ctx, main.id).length
    const [before, calls] = [n(), claude.reviews.length]
    await ack(ctx, t)
    assert.deepEqual([n(), claude.reviews.length], [before, calls])
    ctx.tx.update('s1', { reactions: [{ emoji: '👍', by: 'bot', at: 1 }] })
    await ack(ctx, { ...t, text: 'I will be out tomorrow' })
    assert.deepEqual([n(), claude.reviews.length], [before, calls + 1])
  } finally { cleanup() }
})
