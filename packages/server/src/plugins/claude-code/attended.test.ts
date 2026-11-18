import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import claudeCode from './index.js'
import { registerEngine } from './engines.js'
import { newRec } from './fakesdk.js'
import { sessions } from './store.js'

// An attended-only engine (ACP; Cursor next) refuses `code message` and `code finish` from a routine or heartbeat turn, whatever started the session.
registerEngine({ id: 'opencode', hint: '', enforcesAsk: true, attendedOnly: true, admit: () => undefined, query: (() => { throw new Error('must not start') }) as never, isProcess: () => false })

for (const source of ['routine', 'heartbeat', 'agent']) {
  for (const action of ['message', 'finish']) {
    test(`attended-only: a ${source} turn's code ${action} to such a session is refused, and nothing is sent`, async () => {
      const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [claudeCode])
      try {
        const agentId = ctx.agents.ensureMain().id
        const rec = newRec(agentId, '/tmp', { engine: 'opencode', state: 'idle' })
        sessions(ctx).put(rec)
        const tool = ctx.plugins.get('claude-code')!.tools.find((x) => x.name === 'code')!
        const agent = ctx.agents.get(agentId)!
        const tc = { ctx, source, signal: new AbortController().signal, t: { agent, tAgentId: agentId, tSessionId: agent.currentSessionId, mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source } } as never
        await assert.rejects(Promise.resolve(tool.run({ action, session: rec.id, prompt: 'keep going' }, tc)), /only you can send it work/)
        assert.equal(sessions(ctx).get(rec.id)!.state, 'idle') // not resumed
      } finally { cleanup() }
    })
  }
}

test('attended-only: the owner (source user) is not refused by the guard', async () => {
  const { assertAttended } = await import('./attended.js')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [claudeCode])
  try { await assert.doesNotReject(assertAttended(ctx, 'user', newRec('a', '/tmp', { engine: 'opencode' }))) } finally { cleanup() }
})
