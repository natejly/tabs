import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { summaryOf } from './thread.js'

test('summaryOf keeps one short spoken sentence and drops code and marks', () => {
  assert.equal(summaryOf('**Done.** Second sentence.'), 'Done.')
  assert.equal(summaryOf('```x```'), '')
  assert.equal(summaryOf(Array(40).fill('w').join(' ')).split(' ').length, 30)
})

test('voice_handback needs a live call; voice_speak refuses empty and oversize; the call route is owner-only and validates', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const h = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const tools = ctx.plugins.get('voice')!.tools
    const hand = tools.find((t) => t.name === 'voice_handback')!, speak = tools.find((t) => t.name === 'voice_speak')!
    assert.deepEqual(speak.auditRedact, ['text'])
    await assert.rejects(speak.run({ text: '  ' }, {} as never))
    await assert.rejects(speak.run({ text: 'x'.repeat(4001) }, {} as never))
    assert.match(await speak.run({ text: 'hi' }, {} as never), /speak/i)
    const id = ctx.agents.list()[0]!.id
    const c = { ctx, t: { agent: { id }, tAgentId: id } } as never
    assert.match(await hand.run({ text: 'Almost done.' }, c), /No voice call/)
    const call = (b: unknown) => app.request('/api/voice/call', { method: 'POST', headers: h, body: JSON.stringify(b) })
    assert.equal((await call({ agentId: 'nope', live: true })).status, 400)
    assert.equal((await call({ agentId: id })).status, 400)
    assert.equal((await call({ agentId: id, live: true })).status, 200)
    assert.match(await hand.run({ text: 'Almost done. More.' }, c), /next pause/)
    const th = await (await app.request(`/api/voice/thread/${id}`, { headers: h })).json() as { live: boolean; lines: { text: string }[] }
    assert.deepEqual([th.live, th.lines.map((l) => l.text)], [true, ['Almost done.']])
    assert.equal((await app.request('/api/voice/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401)
  } finally { cleanup() }
})
