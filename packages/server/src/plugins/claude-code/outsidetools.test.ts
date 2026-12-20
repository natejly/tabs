import assert from 'node:assert/strict'
import { test } from 'node:test'
import { outsideLevelOf, outsideLevelScopes, OUTSIDE_LEVELS } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { callTool, CODE_TTL_MS, mint, mintCode, redeemCode, who } from './outside.js'
import { addEvent, sessions, type Rec } from './store.js'

const seed = (ctx: ReturnType<typeof makeCtx>['ctx'], agentWho: string, id = 's1'): Rec => {
  const s = { id, title: 'T', state: 'idle', repoId: 'r1', cwd: '/tmp', files: [], turns: 0, costUsd: 0, createdAt: 1, live: false, parent: { agentId: agentWho } } as unknown as Rec
  sessions(ctx).put(s)
  return s
}

test('a pairing code works once, and not after it expires', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const c = mintCode(ctx, { name: 'x', client: 'claude', scopes: outsideLevelScopes('ask') }, 1000)
    assert.equal(redeemCode(ctx, 'wrong', 1001), undefined)
    assert.ok(redeemCode(ctx, c.code.toLowerCase(), 1001)?.token.startsWith('bho_'))
    assert.equal(redeemCode(ctx, c.code, 1002), undefined) // spent
    const d = mintCode(ctx, { name: 'y', client: 'codex', scopes: outsideLevelScopes('ask') }, 1000)
    assert.equal(redeemCode(ctx, d.code, 1000 + CODE_TTL_MS + 1), undefined)
  } finally { cleanup() }
})

test('levels round-trip, and extra switches make the scopes custom', () => {
  for (const l of OUTSIDE_LEVELS) assert.equal(outsideLevelOf(outsideLevelScopes(l)), l)
  assert.equal(outsideLevelOf({ ...outsideLevelScopes('ask'), organize: true }), 'custom')
})

test('organize and queue tools need their switch, and session_events returns milestones after a cursor', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.agents.ensureMain()
    const { agent } = mint(ctx, { name: 'a', client: 'claude' })
    seed(ctx, who(agent))
    const sig = new AbortController().signal
    const no = await callTool(ctx, agent.id, 'organize_session', { session: 's1', pinned: true }, sig)
    assert.equal(no.isError, true)
    assert.match(no.text, /may not organize/)
    addEvent(ctx, 's1', { kind: 'note', text: 'chatter' })
    addEvent(ctx, 's1', { kind: 'status', state: 'running' })
    const ev = await callTool(ctx, agent.id, 'session_events', { session: 's1' }, sig)
    assert.equal(ev.isError, false)
    assert.match(ev.text, /state: running/)
    assert.doesNotMatch(ev.text, /chatter/)
    const again = await callTool(ctx, agent.id, 'session_events', { session: 's1', after: Number(/cursor (\d+)/.exec(ev.text)![1]) }, sig)
    assert.match(again.text, /No new milestones/)
    const q = await callTool(ctx, agent.id, 'list_queue', { session: 's1' }, sig)
    assert.match(q.text, /Nothing of this agent/)
  } finally { cleanup() }
})
