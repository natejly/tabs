import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeCtx, waitFor, FakeBox } from '../../testutil.js'
import { Cast } from '../crew/testcast.js'
import { exchanges } from './exchange.js'

// A15 (orchestration-bots-03): a replyTo "me" sender is told when the receiver passes instead of waiting forever.
test('replyTo me: a receiver that answers NO_REPLY wakes the sender with a "did not answer" message', async () => {
  const cast = new Cast()
  const { ctx, cleanup } = makeCtx(cast, new FakeBox())
  try {
    const a = ctx.agents.create({ name: 'Ann', instructions: 'Ann does things' })
    const b = ctx.agents.create({ name: 'Ben', instructions: 'Ben does things' })
    cast.say(a.id, { tool: { name: 'message_bot', input: { to: 'Ben', text: 'Please total the invoices', replyTo: 'me' } } }, { text: 'Asked Ben.' }, { text: 'Ben did not answer.' }).say(b.id, { text: 'NO_REPLY' })
    await ctx.loop.sendPrompt({ agentId: a.id, messageId: 'o1', text: 'ask Ben for the total' })
    await waitFor(() => ctx.tx.page(a.id).some((e) => e.body.kind === 'user_message' && e.body.from?.name === 'Ben'))
    const back = ctx.tx.page(a.id).map((e) => e.body).find((x) => x.kind === 'user_message' && x.from?.name === 'Ben')!
    assert.match(back.kind === 'user_message' ? back.text : '', /did not answer/)
    assert.equal(exchanges(ctx).list()[0]!.status, 'passed')
    await ctx.loop.idle(a.id); await ctx.loop.idle(b.id)
  } finally { cleanup() }
})
