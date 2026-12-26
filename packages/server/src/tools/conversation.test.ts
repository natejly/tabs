import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../testutil.js'
import { conversationTools } from './conversation.js'

test('history search finds old chats, opens the messages around a hit, and caps its output', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const bot = ctx.agents.ensureMain()
    const say = (session: string, text: string) => ctx.tx.add(bot.id, session, { kind: 'user_message', text, initiator: 'user' } as never)
    say('old', 'before the walrus')
    say('old', 'the walrus password hint is in the blue book')
    say('old', 'after the walrus')
    // More newer rows than the old scan looked at.
    ctx.db.transaction(() => { for (let n = 0; n < 3100; n++) say('new', `filler ${n}`) })()
    const run = async (i: Record<string, unknown>) => String(await conversationTools[0]!.run(i, { ctx, t: { agent: bot, tAgentId: bot.id, tSessionId: 'new', mSessionId: 'new' }, turn: {} } as never))
    const hit = await run({ query: 'walrus blue book' })
    const n = Number(/#(\d+) \[owner\]: the walrus password/.exec(hit)![1])
    const near = await run({ around: n })
    assert.match(near, /before the walrus[\s\S]*blue book[\s\S]*after the walrus/)
    assert.doesNotMatch(near, /filler/)
    for (let k = 0; k < 30; k++) say('long', `octopus ${'x'.repeat(2000)}`)
    const many = await run({ query: 'octopus' })
    assert.ok(many.length <= 6100, String(many.length))
    const long = ctx.tx.search(bot.id, 'octopus', 0, 10)[3]!.seq
    const opened = await run({ around: long })
    assert.ok(opened.length <= 6100 && opened.includes(`#${long} `), String(opened.length))
  } finally { cleanup() }
})
