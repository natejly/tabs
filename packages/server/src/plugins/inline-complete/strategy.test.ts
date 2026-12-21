import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { createLocalComplete } from '../local/complete.js'
import { SYSTEM_LINE } from './prompt.js'
import { body, rig } from './test/fakeComplete.js'

test('the client gets prompt = prefix, suffix, system, maxTokens by surface, stop, the source, and no tools', async () => {
  const r = rig()
  try {
    await r.post('/api/complete', body({ prefix: 'foo(', suffix: ')\nbar', surface: 'editor' }))
    await r.post('/api/complete', body({ prefix: 'foo(', suffix: ')', surface: 'composer', streamId: 's2' }))
    const [a, b] = r.fake.seen
    assert.equal(a!.prompt, 'foo(')
    assert.equal(a!.suffix, ')\nbar')
    assert.equal(a!.system, SYSTEM_LINE)
    assert.equal(a!.maxTokens, 64)
    assert.equal(b!.maxTokens, 48)
    assert.deepEqual(a!.stop, ['\n\n'])
    assert.equal(a!.source, 'inline-complete')
    assert.equal(a!.model, 'local:tiny')
    for (const k of ['tools', 'toolChoice', 'messages', 'agentId']) assert.equal(k in (a as object), false, k)
  } finally { r.cleanup() }
})

test('the strategy field of an answer is echoed; otherwise chat', async () => {
  const r = rig()
  try {
    assert.equal(((await (await r.post('/api/complete', body())).json()) as { strategy: string }).strategy, 'chat')
    r.fake.strategy = 'infill'
    assert.equal(((await (await r.post('/api/complete', body({ streamId: 's2' }))).json()) as { strategy: string }).strategy, 'infill')
  } finally { r.cleanup() }
})

test('over the real local client: max_tokens, stop, stream false, no tools and no tool_choice on the wire', async () => {
  const seen: Record<string, unknown>[] = []
  const srv = createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => (raw += d))
    req.on('end', () => {
      // TAB-2b's client first probes the server with body-less GETs (/api/version, /props) and tries a native wire: only the chat wire is under test here.
      if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) { res.statusCode = 404; res.end('{}'); return }
      seen.push(JSON.parse(raw))
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: 'bar(1)' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 3 } }))
    })
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  const r = rig()
  try {
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
    const wire = createLocalComplete({ key: () => undefined, base: () => url })
    r.fake.complete = (req) => wire.complete(req)
    const res = await r.post('/api/complete', body({ prefix: 'foo(', suffix: ')' }))
    assert.equal(res.status, 200)
    assert.equal(((await res.json()) as { text: string }).text, 'bar(1') // the closing paren is already after the caret: the echo is cut
    const w = seen[0]!
    assert.equal(w.max_tokens, 64)
    assert.deepEqual(w.stop, ['\n\n'])
    assert.equal(w.stream, false)
    for (const k of ['tools', 'tool_choice']) assert.equal(k in w, false, k)
    const msgs = w.messages as { role: string; content: string }[]
    assert.equal(msgs[0]!.role, 'system')
    assert.match(msgs[1]!.content, /foo\(/)
  } finally { r.cleanup(); await new Promise((ok) => srv.close(ok)) }
})
