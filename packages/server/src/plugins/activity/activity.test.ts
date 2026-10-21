import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'

test('activity plugin: tool call -> label, summary via cheap model idle clears; setting turns it off', async () => {
  const claude = new FakeClaude([], () => ({ line: '"Searching your inbox for the Acme invoice."' }))
  const { ctx, cleanup } = makeCtx(claude)
  const got: (string | null)[] = []
  ctx.hub.subscribe((ch, p) => { if (ch === 'activity') got.push((p as { line: string | null }).line) })
  ctx.plugins.start()
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.setStatus(main.id, 'working')
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'u1', name: 'gmail_search', input: { q: 'Acme', token: 'secret-value' }, status: 'running', startedAt: 1 })
    assert.equal(got[0], 'Searching…')
    await waitFor(() => got.includes('Searching your inbox for the Acme invoice…'))
    assert.equal(claude.reviews[0]!.model, 'anthropic:claude-haiku-5-5')
    assert.ok(!claude.reviews[0]!.user.includes('secret-value'))
    ctx.agents.setStatus(main.id, 'idle')
    assert.equal(got.at(-1), null)

    ctx.settings.put({ activity: { enabled: false } })
    const n = got.length
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'u2', name: 'web_fetch', input: {}, status: 'running', startedAt: 2 })
    assert.equal(got.length, n)
  } finally {
    ctx.plugins.stop()
    cleanup()
  }
})
