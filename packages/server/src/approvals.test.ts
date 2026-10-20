import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SURFACES, SURFACE_TITLES } from '@grokbot/protocol'
import type { Entry } from '@grokbot/protocol'
import { autoReview, decide } from './approvals.js'
import { FakeClaude, makeCtx, waitFor } from './testutil.js'
import type { Target } from './tools/types.js'

test('decide() matrix', () => {
  for (const s of SURFACES) {
    assert.deepEqual(decide(s, 'blocked'), { outcome: 'deny', status: 'denied', decidedBy: 'mode', reason: 'Blocked by your approval settings' })
    assert.deepEqual(decide(s, 'always-allow'), { outcome: 'allow', authorizedBy: 'standing' })
    assert.deepEqual(decide(s, 'needs-approval'), { outcome: 'ask', title: SURFACE_TITLES[s] })
    assert.deepEqual(decide(s, 'auto-review'), { outcome: 'review' }) // reviewer not consulted yet
    assert.deepEqual(decide(s, 'auto-review', { verdict: 'ask', reason: 'unsure' }), { outcome: 'ask', title: SURFACE_TITLES[s] })
  }
  assert.deepEqual(decide('box_shell', 'auto-review', { verdict: 'allow', reason: 'safe' }), {
    outcome: 'allow', authorizedBy: 'auto-review', status: 'auto_approved', decidedBy: 'auto-review', reason: 'safe',
  })
  assert.deepEqual(decide('box_shell', 'auto-review', { verdict: 'block', reason: 'rm -rf' }), {
    outcome: 'deny', status: 'auto_blocked', decidedBy: 'auto-review', reason: 'rm -rf',
  })
})

function setup(reviewer: ConstructorParameters<typeof FakeClaude>[1]) {
  const m = makeCtx(new FakeClaude([], reviewer))
  const agent = m.ctx.agents.ensureMain()
  const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  const gate = (surface: 'box_shell' | 'host_shell' = 'box_shell', signal = new AbortController().signal) => {
    const toolEntry = m.ctx.tx.add(agent.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'box_shell', input: {}, status: 'running', startedAt: 0 })
    return m.ctx.approvals.gate({ t, surface, toolName: 'box_shell', toolUseId: 'tu', toolEntryId: toolEntry.entryId, input: { command: 'ls' }, summary: '$ ls', detail: 'ls', signal })
  }
  const approvalEntries = () => m.ctx.tx.page(agent.id).filter((e): e is Entry => e.body.kind === 'approval')
  return { ...m, agent, gate, approvalEntries }
}

test('auto-review falls back to ask when the reviewer errors; owner then resolves', async () => {
  const s = setup(() => {
    throw new Error('reviewer down')
  })
  try {
    assert.equal((await autoReview(s.ctx, { surface: 'box_shell', toolName: 'box_shell', input: {}, lastUserText: '' })).verdict, 'ask')

    const p = s.gate()
    await waitFor(() => s.approvalEntries().some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
    const pending = s.approvalEntries()[0].body
    assert.equal(pending.kind === 'approval' && pending.title, SURFACE_TITLES.box_shell)
    assert.equal(s.ctx.agents.get(s.agent.id)!.status, 'waiting')
    const approvalId = pending.kind === 'approval' ? pending.approvalId : ''
    assert.equal(s.ctx.approvals.resolve(approvalId, 'allow-once'), true)
    assert.deepEqual(await p, { ok: true, authorizedBy: 'approval' })
    const done = s.approvalEntries()[0].body
    assert.equal(done.kind === 'approval' && done.status, 'approved')
    assert.equal(done.kind === 'approval' && done.decidedBy, 'user')
    assert.equal(s.ctx.approvals.resolve(approvalId, 'allow-once'), false) // already settled
  } finally {
    s.cleanup()
  }
})

test('auto-review verdicts: allow runs, block denies with reason', async () => {
  const allow = setup(() => ({ verdict: 'allow', reason: 'fine' }))
  try {
    assert.deepEqual(await allow.gate(), { ok: true, authorizedBy: 'auto-review' })
    const b = allow.approvalEntries()[0].body
    assert.equal(b.kind === 'approval' && b.status, 'auto_approved')
    assert.equal(allow.ctx.claude && (allow.ctx.claude as FakeClaude).reviews.length, 1)
  } finally {
    allow.cleanup()
  }
  const block = setup(() => ({ verdict: 'block', reason: 'destructive' }))
  try {
    const r = await block.gate()
    assert.equal(r.ok, false)
    assert.match(r.ok ? '' : r.reason, /destructive/)
    const b = block.approvalEntries()[0].body
    assert.equal(b.kind === 'approval' && b.status, 'auto_blocked')
  } finally {
    block.cleanup()
  }
})

test('always resolution flips the surface to always-allow for that Bot; abort denies pending', async () => {
  const s = setup(() => ({ verdict: 'ask', reason: 'unsure' }))
  try {
    const p = s.gate('host_shell')
    await waitFor(() => s.approvalEntries().length > 0)
    const b = s.approvalEntries()[0].body
    s.ctx.approvals.resolve(b.kind === 'approval' ? b.approvalId : '', 'always')
    assert.equal((await p).ok, true)
    assert.equal(s.ctx.agents.get(s.agent.id)!.approvalModes?.host_shell, 'always-allow')
    assert.deepEqual(await s.gate('host_shell'), { ok: true, authorizedBy: 'standing' })

    s.ctx.agents.update(s.agent.id, { approvalModes: { host_shell: 'needs-approval' } })
    const ctrl = new AbortController()
    const q = s.gate('host_shell', ctrl.signal)
    await waitFor(() => s.approvalEntries().length === 2)
    ctrl.abort()
    const r = await q
    assert.equal(r.ok, false)
    const last = s.approvalEntries()[1].body
    assert.equal(last.kind === 'approval' && last.status, 'denied')
  } finally {
    s.cleanup()
  }
})

test('pending approvals are denied on restart', async () => {
  const s = setup(() => ({ verdict: 'ask', reason: '' }))
  try {
    void s.gate()
    await waitFor(() => s.approvalEntries().length > 0)
    s.ctx.approvals.recover()
    const b = s.approvalEntries()[0].body
    assert.equal(b.kind === 'approval' && b.status, 'denied')
    assert.equal(b.kind === 'approval' && b.reason, 'server restarted')
  } finally {
    s.cleanup()
  }
})
