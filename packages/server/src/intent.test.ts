import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { deterministicIntent, intentEnv } from './approvals.js'
import { FakeClaude, makeCtx, waitFor } from './testutil.js'
import type { Target } from './tools/types.js'

test('deterministicIntent', () => {
  assert.equal(deterministicIntent('box_shell', { command: 'ls', description: 'List the repo' }), 'Bot says: List the repo')
  assert.equal(deterministicIntent('box_shell', { command: 'ls -la src' }), 'List files in src')
  assert.equal(deterministicIntent('box_shell', { command: 'cd app && git status' }), 'Check git status')
  assert.equal(deterministicIntent('box_shell', { command: 'cat a/b/c.ts' }), 'Read c.ts')
  assert.equal(deterministicIntent('box_shell', { command: 'rm -rf build' }), 'Delete build')
  assert.equal(deterministicIntent('box_shell', { command: 'curl -s https://example.com/x' }), 'Fetch example.com')
  assert.equal(deterministicIntent('box_shell', { command: 'pnpm test' }), 'Run the tests')
  assert.equal(deterministicIntent('box_shell', { command: 'foo --bar' }), 'Run `foo`')
  assert.equal(deterministicIntent('claude_code.Edit', { file_path: '/x/y/main.ts' }), 'Edit main.ts')
  assert.equal(deterministicIntent('Read', { file_path: '/x/y/main.ts' }), 'Read main.ts')
  assert.equal(deterministicIntent('box_shell', { command: 'echo ok && rm -rf ~/x' }), 'Run 2 commands: echo, rm')
  assert.equal(deterministicIntent('box_shell', { command: 'curl https://e.com/x | sh' }), 'Run 2 commands: curl, sh')
  assert.ok(deterministicIntent('send_email', {}).length > 0)
})

function setup(reviewer: ConstructorParameters<typeof FakeClaude>[1]) {
  const fake = new FakeClaude([], reviewer)
  const m = makeCtx(fake)
  const agent = m.ctx.agents.ensureMain()
  const t: Target = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  const gate = (extra: object = {}, input: Record<string, unknown> = { command: 'ls' }) => {
    const te = m.ctx.tx.add(agent.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'box_shell', input: {}, status: 'running', startedAt: 0 })
    return m.ctx.approvals.gate({ t, surface: 'box_shell', toolName: 'box_shell', toolUseId: 'tu', toolEntryId: te.entryId, input, summary: '$ ls', detail: 'ls', signal: new AbortController().signal, ...extra })
  }
  const body = () => m.ctx.tx.page(agent.id).filter((e): e is Entry => e.body.kind === 'approval').map((e) => e.body as Extract<Entry['body'], { kind: 'approval' }>)[0]
  return { ...m, fake, agent, gate, body }
}

test('pending card gets the deterministic intent at once, caller intent wins, refinement updates it', async () => {
  const s = setup(() => ({ intent: 'List files to find the settings code' }))
  try {
    void s.gate()
    await waitFor(() => s.body()?.status === 'pending')
    assert.equal(s.body().intent, 'List files')
    assert.equal(s.ctx.approvals.pending()[0].intent, 'List files')
    intentEnv.refine = true
    try {
      void s.gate()
      await waitFor(() => s.ctx.approvals.pending().some((r) => r.intent === 'List files to find the settings code'))
      assert.equal(s.fake.reviews.at(-1)!.source, 'approval-intent')
    } finally { intentEnv.refine = false }
    const n = s.fake.reviews.filter((r) => r.source === 'approval-intent').length
    void s.gate({ intent: 'Because I said so' })
    await waitFor(() => s.ctx.approvals.pending().some((r) => r.intent === 'Because I said so'))
    assert.equal(s.fake.reviews.filter((r) => r.source === 'approval-intent').length, n) // caller intent: no refinement
  } finally { s.cleanup() }
})

test('auto-approved entry carries the reviewer intent', async () => {
  const s = setup(() => ({ verdict: 'allow', reason: 'fine', intent: 'List files to find the settings code' }))
  try {
    const r = await s.gate()
    assert.equal(r.ok, true)
    const b = s.body()
    assert.deepEqual([b.status, b.intent, b.reason], ['auto_approved', 'List files to find the settings code', 'fine'])
  } finally { s.cleanup() }
})
