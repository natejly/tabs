import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enqueueSSE } from './events.js'

test('sse writes stay in order and one at a time', async () => {
  let active = 0
  let max = 0
  const seen: string[] = []
  const send = enqueueSSE(async (event, data) => {
    active++
    max = Math.max(max, active)
    await new Promise((r) => setTimeout(r, 15))
    seen.push(`${event}:${data}`)
    active--
  })
  send('agent', { status: 'idle' })
  send('activity', { agentId: 'a', line: null })
  const beat = send.after(async () => { seen.push('beat') })
  await beat
  assert.equal(max, 1)
  assert.deepEqual(seen, ['agent:{"status":"idle"}', 'activity:{"agentId":"a","line":null}', 'beat'])
})
