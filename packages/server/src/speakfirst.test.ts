import assert from 'node:assert/strict'
import { test } from 'node:test'
import { net, resetPushLimits, saveConfig } from './plugins/notify/push.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'

/** A Bot with an empty chat can start the conversation: the reply to a hidden wake is a visible, unheld message. */
for (const [name, extra] of [['plain', { plain: true }], ['proactive', {}]] as const) {
  test(`hidden ${name} wake on a fresh Bot in an empty chat leaves a visible assistant message`, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([[text('Your build finished.')]]))
    try {
      const bot = ctx.agents.create({ name: 'Fresh', instructions: 'x', proactivity: { heartbeat: { enabled: false, everyMinutes: 120 }, activeHours: null, digestTime: null } })
      assert.equal(ctx.tx.count(bot.id), 0)
      await ctx.loop.sendPrompt({ agentId: bot.id, messageId: 'w1', text: 'build done', initiator: 'task', why: 'A job finished', hidden: true, ...extra })
      await ctx.loop.idle(bot.id)
      const es = ctx.tx.page(bot.id).map((e) => e.body)
      assert.ok(!es.some((b) => b.kind === 'user_message'), 'the wake is hidden')
      const a = es.find((b) => b.kind === 'assistant_text')
      assert.ok(a && a.kind === 'assistant_text' && a.text === 'Your build finished.' && !a.held, JSON.stringify(es))
    } finally { cleanup() }
  })
}

test('an unprompted reply to a hidden wake rings the phone with a fixed line, never its text; NO_REPLY and routine stay silent', async () => {
  const real = net.fetch
  const calls: { url: string; body: string }[] = []
  net.fetch = async (url, init) => { calls.push({ url: String(url), body: String(init?.body) }); return new Response('ok') }
  resetPushLimits()
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('Secret details here.')], [text('NO_REPLY')]]))
  try {
    saveConfig(ctx, {})
    const bot = ctx.agents.create({ name: 'Fresh', instructions: 'x' })
    await ctx.loop.sendPrompt({ agentId: bot.id, messageId: 'w1', text: 'build done', initiator: 'task', why: 'A job finished', hidden: true, plain: true })
    await ctx.loop.idle(bot.id)
    await waitFor(() => calls.length === 1)
    assert.equal(calls[0]!.body, 'New message')
    await ctx.loop.sendPrompt({ agentId: bot.id, messageId: 'w2', text: 'again', initiator: 'task', why: 'A job finished', hidden: true, plain: true })
    await ctx.loop.idle(bot.id)
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(calls.length, 1, 'NO_REPLY pushes nothing')
  } finally { net.fetch = real; cleanup() }
})
