import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { ReviewRequest } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import type { Target, TurnState } from '../../tools/types.js'
import { clearErrors, repeatedErrors } from '../../errors.js'
import { mem, OWNER } from '../optmem/optmem.js'
import { decideMemory } from './decide.js'
import { captureTurn } from './facts.js'

const send = (ctx: Ctx, agentId: string, id: string, msg: string, initiator: 'user' | 'routine' = 'user') =>
  ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, initiator })

const ownerLines = async (ctx: Ctx, id: string) =>
  (await ctx.slots.get('memory', { agent: ctx.agents.get(id) }).list({ scope: 'owner' })).map((l) => l.text)

/** turnEnd capture runs after idle() returns: wait until `n` owner lines exist. */
const landed = async (ctx: Ctx, id: string, n: number) => { for (let k = 0; k < 500 && (await ownerLines(ctx, id)).length < n; k++) await new Promise((r) => setTimeout(r, 10)) }

const reviewer = (facts: string[]) => (r: ReviewRequest) => {
  if (r.source === 'memory-capture') return { facts }
  if (r.source === 'memory') { const id = /^- (\S+): /m.exec(r.user)?.[1]; return id ? { op: 'NOOP', id, text: '' } : { op: 'ADD', id: '', text: '' } } // the deciding model: a near line is the same fact
  if (r.source === 'botid') return { role: 'Helper' }
  return { verdict: 'allow', reason: 'ok' }
}

describe('capture', { concurrency: 1 }, () => {

test('a clean owner turn stores the model proposal in shared memory after the prompt is built', async () => {
  const claude = new FakeClaude([[text('ok')]], reviewer(['Sister is Ada']))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u1', 'My sister is Ada.')
    await ctx.loop.idle(main.id)
    assert.equal(JSON.stringify(claude.calls[0]!.system).includes('Sister is Ada'), false)
    await landed(ctx, main.id, 1)
    assert.deepEqual(await ownerLines(ctx, main.id), ['Sister is Ada'])
    const cap = claude.reviews.filter((r) => r.source === 'memory-capture')
    assert.equal(cap.length, 1)
    assert.match(cap[0]!.user, /My sister is Ada/)
  } finally { cleanup() }
})

test('the same fact proposed again is stored once', async () => {
  const claude = new FakeClaude([[text('ok')], [text('ok')]], reviewer(['Sister is Ada']))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u1', 'My sister is Ada.')
    await ctx.loop.idle(main.id)
    await landed(ctx, main.id, 1)
    await send(ctx, main.id, 'u2', 'My sister is Ada.')
    await ctx.loop.idle(main.id)
    await new Promise((r) => setTimeout(r, 300)) // the second capture must also finish (as a NOOP) before we count
    assert.deepEqual(await ownerLines(ctx, main.id), ['Sister is Ada'])
  } finally { cleanup() }
})

test('a tainted turn, a routine, and an abort store nothing', async () => {
  const claude = new FakeClaude([[text('ok')]], reviewer(['Sister is Ada']))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const agent = ctx.agents.get(main.id)!
    ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'user_message', text: 'My sister is Ada.', initiator: 'user' }, undefined, 'said')
    const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    const info = { finalText: 'ok', startedAt: 0, signal: new AbortController().signal }
    const turn = (p: Partial<TurnState>): TurnState => ({ quiet: false, tainted: false, sources: new Set(), source: 'user', messageId: 'said', ...p })
    assert.equal(await captureTurn(ctx, t, turn({ tainted: true, sources: new Set(['web']) }), info), 0)
    assert.equal(await captureTurn(ctx, t, turn({ source: 'routine' }), info), 0)
    const ac = new AbortController()
    ac.abort()
    assert.equal(await captureTurn(ctx, t, turn({}), { ...info, signal: ac.signal }), 0)
    assert.equal(claude.reviews.filter((r) => r.source === 'memory-capture').length, 0)
    await send(ctx, main.id, 'r1', 'My sister is Ada.', 'routine')
    await ctx.loop.idle(main.id)
    assert.equal(claude.reviews.filter((r) => r.source === 'memory-capture').length, 0)
    assert.deepEqual(await ownerLines(ctx, main.id), [])
  } finally { cleanup() }
})

test('an empty proposal stores nothing', async () => {
  const claude = new FakeClaude([[text('ok')]], reviewer([]))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u1', 'my day was long')
    await ctx.loop.idle(main.id)
    assert.equal(claude.reviews.filter((r) => r.source === 'memory-capture').length, 1)
    assert.deepEqual(await ownerLines(ctx, main.id), [])
  } finally { cleanup() }
})

test('questions and overlong proposals are dropped', async () => {
  const claude = new FakeClaude([[text('ok')]], reviewer(['Is Ada my sister?', 'x'.repeat(281), 'Sister is Ada']))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u1', 'My sister is Ada.')
    await ctx.loop.idle(main.id)
    await landed(ctx, main.id, 1)
    assert.deepEqual(await ownerLines(ctx, main.id), ['Sister is Ada'])
  } finally { cleanup() }
})

test('small talk is not sent to the extraction model', async () => {
  const claude = new FakeClaude([[text('ok')]], reviewer(['Sister is Ada']))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u1', 'hi')
    await ctx.loop.idle(main.id)
    assert.equal(claude.reviews.filter((r) => r.source === 'memory-capture').length, 0)
    assert.deepEqual(await ownerLines(ctx, main.id), [])
  } finally { cleanup() }
})

})

test('capture and decide failures reach the repeat counter that feeds Health', async () => {
  clearErrors()
  const claude = new FakeClaude([[text('ok')]], (r: ReviewRequest) => { throw new Error(`${r.source} down`) })
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const agent = ctx.agents.get(main.id)!
    ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'user_message', text: 'My sister is Ada.', initiator: 'user' }, undefined, 'said')
    const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user', messageId: 'said' }
    for (let i = 0; i < 3; i++) await captureTurn(ctx, t, turn, { finalText: 'ok', startedAt: 0, signal: new AbortController().signal })
    assert.deepEqual(repeatedErrors().map((r) => [r.scope, r.count]), [['memory', 3]])
    clearErrors()
    mem(ctx).append(OWNER, 'Sister is Eve', 'owner', 0, agent.id)
    ctx.slots.get('retrieval').upsert({ id: 'memory:owner:0', owner: 'owner', kind: 'memory', ref: 'owner:0', title: 'memory', text: 'Sister is Eve', updatedAt: 1 })
    for (let i = 0; i < 3; i++) await decideMemory(ctx, { agent, text: `Sister is Ada ${i}`, scope: 'owner' })
    assert.equal(repeatedErrors()[0]?.scope, 'memory')
  } finally { cleanup() }
})
