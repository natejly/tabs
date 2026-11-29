import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { createClaude, type TurnRequest } from './claude.js'

const BOUND = 'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to "drop_block". That setting requires the `thinking-binding-controls-2026-08-01` value in the `anthropic-beta` header.'
const OK = [
  ['message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
  ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
  ['message_stop', { type: 'message_stop' }],
] as const

const history = [
  { role: 'user', content: 'go' },
  { role: 'assistant', content: [{ type: 'thinking', thinking: 'hm', signature: 'sig' }, { type: 'text', text: 'ok' }] },
  { role: 'user', content: 'again' },
]

async function rig(replies: ('bound' | 'ok')[], reqs: Partial<TurnRequest>[]) {
  const bodies: any[] = []
  const s = http.createServer((req, res) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => {
      bodies.push(JSON.parse(b))
      if (replies[Math.min(bodies.length, replies.length) - 1] === 'bound') {
        res.writeHead(400, { 'content-type': 'application/json' })
        return void res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: BOUND } }))
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const [e, d] of OK) res.write(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`)
      res.end()
    })
  })
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
  const prev = process.env.ANTHROPIC_BASE_URL
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(s.address() as AddressInfo).port}`
  try {
    const c = createClaude('sk-test')
    for (const r of reqs) await c.stream({ model: 'claude-opus-5-5', system: [], messages: history, tools: [], effort: 'low', ...r } as TurnRequest, { start() {}, delta() {} })
    return bodies
  } finally {
    s.close()
    if (prev === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = prev
  }
}
const hasThinking = (b: any) => JSON.stringify(b.messages).includes('"thinking"')

test('happy path: thinking is replayed untouched', async () => {
  const bodies = await rig(['ok'], [{ sessionId: 's1' }])
  assert.equal(bodies.length, 1)
  assert.ok(hasThinking(bodies[0]))
})

test('"bound to a different conversation" 400: one retry without thinking, later requests of that session stay stripped, other sessions untouched', async () => {
  const bodies = await rig(['bound', 'ok'], [{ sessionId: 's1' }, { sessionId: 's1' }, { sessionId: 's2' }])
  assert.equal(bodies.length, 4)
  assert.ok(hasThinking(bodies[0]), 'first try sends the history as stored')
  assert.ok(!hasThinking(bodies[1]), 'retry carries no thinking')
  assert.deepEqual(bodies[1].messages.map((m: any) => m.role), ['user', 'assistant', 'user'])
  assert.deepEqual(bodies[1].messages[1].content, [{ type: 'text', text: 'ok' }])
  assert.ok(!hasThinking(bodies[2]), 'same session stays stripped')
  assert.ok(hasThinking(bodies[3]), 'another session is not affected')
})

test('a second "bound" 400 on the stripped retry is thrown, not looped', async () => {
  await assert.rejects(rig(['bound'], [{ sessionId: 's1' }]), /bound to a different conversation/)
})
