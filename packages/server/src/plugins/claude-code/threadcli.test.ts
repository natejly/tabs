import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cliMayCall } from '../../auth.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { addEvent } from './store.js'
import { sentMessages } from './threadcli.js'

test('the sent messages of a session carry who sent each, as a short preview', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    addEvent(ctx, 's1', { kind: 'note', text: 'x'.repeat(500), from: 'owner' })
    addEvent(ctx, 's1', { kind: 'text', text: 'the reply' })
    addEvent(ctx, 's1', { kind: 'note', text: 'Context cleared.' })
    addEvent(ctx, 's1', { kind: 'note', text: 'and tests', from: 'bot', botId: 'b1' })
    const got = sentMessages(ctx, 's1')
    assert.deepEqual(got.map((m) => [m.from, m.botId, m.text.length]), [['owner', undefined, 200], ['bot', 'b1', 9]])
    for (const [m, p] of [['GET', 'messages'], ['POST', 'settle'], ['POST', 'clear']] as const) assert.ok(cliMayCall(m, `/api/claude-code/sessions/s1/${p}`), p)
    assert.equal(cliMayCall('GET', '/api/claude-code/sessions/s1/events'), false)
  } finally { cleanup() }
})
