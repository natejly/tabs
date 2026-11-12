import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Crew } from '@boathouse/protocol'
import { alwaysHuman, autoReview } from './approvals.js'
import { QUICK_SURE, triage, triageChoice } from './decisions.js'
import { pickSpeakers } from './plugins/crew/router.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { ReviewRequest } from './claude.js'

const yes = (confidence: number) => ({ answer: 'yes', confidence })
const no = (confidence: number) => ({ answer: 'no', confidence })

test('triage: yes/no probability from the Background model on any provider; junk, errors and timeouts are null', async () => {
  const claude = new FakeClaude([], () => yes(0.9))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    assert.equal(await triage(ctx, 'Is it fine?', 'hello'), 0.9)
    claude.reviewer = () => no(0.8)
    assert.ok(Math.abs((await triage(ctx, 'Is it fine?', 'hello'))! - 0.2) < 1e-9) // a confident "no" is a low yes
    const r = claude.reviews.at(-1) as ReviewRequest
    assert.equal(r.model, ctx.settings.lowModel()) // the one setting
    assert.deepEqual((r.schema as any).properties.answer.enum, ['yes', 'no'])
    assert.match(r.system, /untrusted/)
    for (const bad of [{ answer: 'maybe', confidence: 0.9 }, { answer: 'yes' }, { answer: 'yes', confidence: 'high' }, null, 'yes']) {
      claude.reviewer = () => bad
      assert.equal(await triage(ctx, 'q', 'x'), null)
    }
    claude.reviewer = () => { throw new Error('no key for this provider') }
    assert.equal(await triage(ctx, 'q', 'x'), null)
    assert.equal((await triageChoice(ctx, 'q', ['a', 'b'], 'x')), null)
    claude.reviewer = () => yes(7) // out-of-range confidence is clamped
    assert.equal(await triage(ctx, 'q', 'x'), 1)
    claude.reviewer = () => new Promise(() => {}) // never answers and ignores the signal
    const keep = setTimeout(() => {}, 5000) // AbortSignal.timeout is unref'd: keep the loop alive in a bare test
    const t0 = Date.now()
    assert.equal(await triage(ctx, 'q', 'x', { timeoutMs: 50 }), null)
    assert.equal(await triage(ctx, 'q', 'x', { signal: AbortSignal.abort() }), null)
    clearTimeout(keep)
    assert.ok(Date.now() - t0 < 1500)
  } finally { cleanup() }
})

test('triage model follows the Background model setting and the Bot (a local Bot stays local)', async () => {
  const claude = new FakeClaude([], () => yes(0.99))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await triage(ctx, 'q', 'x', { agentId: main.id })
    assert.equal(claude.reviews.at(-1)!.model, 'anthropic:claude-haiku-5-5')
    ctx.settings.put({ reviewerModel: 'openai:gpt-6-luna' })
    await triage(ctx, 'q', 'x', { agentId: main.id })
    assert.equal(claude.reviews.at(-1)!.model, 'openai:gpt-6-luna')
    ctx.settings.put({ reviewerModel: 'anthropic:claude-haiku-5-5' })
    ctx.agents.update(main.id, { model: 'local:llama' })
    await triage(ctx, 'q', 'x', { agentId: main.id })
    assert.equal(claude.reviews.at(-1)!.model, 'local:llama')
  } finally { cleanup() }
})

test('autoReview: one Background-model call, no 3-question triage, no model-written intent', async () => {
  const claude = new FakeClaude([], () => ({ verdict: 'allow', reason: 'fine', intent: 'IGNORED model rewrite' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const base = { surface: 'box_shell' as const, toolName: 'box_shell', input: { command: 'ls' }, ownerMessages: ['list the files'], botInstructions: '' }
    const r = await autoReview(ctx, base)
    assert.deepEqual(r, { verdict: 'allow', reason: 'fine' })
    assert.equal(claude.reviews.length, 1)
    assert.equal(claude.reviews[0]!.model, ctx.settings.lowModel())
    assert.ok(!('intent' in (claude.reviews[0]!.schema as any).properties))
    claude.reviewer = () => ({ verdict: 'nope' })
    assert.equal((await autoReview(ctx, base)).verdict, 'ask') // malformed: fail closed
    claude.reviewer = () => { throw new Error('down') }
    assert.equal((await autoReview(ctx, base)).verdict, 'ask')
  } finally { cleanup() }
})

test('host, send, payment and delete go to the owner and never reach a model, even if it would allow', async () => {
  const claude = new FakeClaude([], () => ({ verdict: 'allow', reason: 'fine' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    assert.equal(alwaysHuman('host_shell', 'host_shell', {}), true)
    assert.equal(alwaysHuman('outbound', 'post', {}), true)
    assert.equal(alwaysHuman('writes', 'mail_send', {}), true)
    assert.equal(alwaysHuman('writes', 'invoice_pay', {}), true)
    assert.equal(alwaysHuman('automation_write', 'routine_delete', {}), true)
    assert.equal(alwaysHuman('box_shell', 'box_shell', { command: 'rm -rf /tmp/x' }), true)
    assert.equal(alwaysHuman('box_shell', 'box_shell', { command: 'ls' }), false)
    for (const p of [
      { surface: 'host_shell' as const, toolName: 'host_shell' },
      { surface: 'outbound' as const, toolName: 'post_message' },
      { surface: 'writes' as const, toolName: 'mail_send' },
      { surface: 'writes' as const, toolName: 'card_charge' },
      { surface: 'automation_write' as const, toolName: 'routine_delete' },
      { surface: 'box_shell' as const, toolName: 'box_shell', input: { command: 'rm -rf /tmp/x' } },
    ]) {
      const r = await autoReview(ctx, { input: {}, ownerMessages: [], botInstructions: '', ...p })
      assert.equal(r.verdict, 'ask', p.toolName)
    }
    assert.equal(claude.reviews.length, 0)
  } finally { cleanup() }
})

test('message triage uses a sure choice and falls back to the stream call when it is not', async () => {
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const live = [{ messageId: 'a', text: 'draft the note' }]
    const id = ctx.agents.ensureMain().id
    claude.reviewer = () => ({ answer: 'parallel', confidence: QUICK_SURE + 0.02 })
    assert.deepEqual(await ctx.loop.triageDefault({ agentId: id, text: 'unrelated question', live }), { verdict: 'parallel', asked: true })
    assert.equal(claude.calls.length, 0)
    claude.reviewer = () => ({ answer: 'parallel', confidence: 0.4 })
    const v = await ctx.loop.triageDefault({ agentId: id, text: 'unrelated question', live })
    assert.equal(v.verdict, 'steer') // the stream call is not scripted: failure steers the newest turn
    assert.equal(claude.calls.length, 1)
    assert.equal(claude.calls[0]!.model, ctx.settings.lowModel(ctx.agents.get(id)!)) // the Background model, not a hard-coded FAST row
  } finally { cleanup() }
})

test('crew router uses per-bot probabilities and falls back when the helper cannot answer', async () => {
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const crew = { id: 'c', name: 'Trip' } as Crew
    const candidates = [{ id: 'a', name: 'Ann', role: 'visas' }, { id: 'b', name: 'Ben', role: 'flights' }]
    const history = [{ who: 'Owner', text: 'who can help with the visa?' }]
    claude.reviewer = (r) => (/Should Ann/.test(r.user) ? yes(0.91) : no(0.8))
    assert.deepEqual(await pickSpeakers(ctx, crew, { candidates, history }), ['a'])
    assert.equal(claude.reviews.length, 2) // one yes/no per candidate
    claude.reviews.length = 0
    claude.reviewer = () => { throw new Error('down') }
    assert.deepEqual(await pickSpeakers(ctx, crew, { candidates, history }), [])
    assert.equal(claude.reviews.filter((r) => r.source === 'crew-router').length, 3) // two failed yes/no checks, then the picker, which also fails
  } finally { cleanup() }
})
