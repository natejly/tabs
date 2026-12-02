// A model server that is slow to send response headers (a local model loading or reading a long prompt) is a transient failure, like a stalled stream: retried, then the fallback model.
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { guardTiming, withGuards, type TurnRequest } from '../claude.js'
import { createFireworks } from './fireworks.js'

guardTiming.retryMs = 1
guardTiming.scale = 0.001
const sseBody = (t: string) => `data: ${JSON.stringify({ id: 'c', model: 'm', choices: [{ index: 0, delta: { content: t }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
const R = (model: string) => ({ model, system: [], messages: [{ role: 'user', content: 'go' }], tools: [], effort: 'low', agentId: 'a1', sessionId: 's1' }) as unknown as TurnRequest
const H = { start() {}, delta() {} } as never
/** Runs fake timers forward until `p` settles; setImmediate (not faked) lets each step's promises run. */
async function drive<T>(p: Promise<T>, stepMs = 1000, maxSteps = 2000): Promise<T> {
  let done = false
  p.then(() => (done = true), () => (done = true))
  for (let i = 0; i < maxSteps && !done; i++) { await new Promise((r) => setImmediate(r)); mock.timers.tick(stepMs) }
  return p
}
const abortable = (init: RequestInit, run: (ok: (r: Response) => void) => void) => new Promise<Response>((ok, bad) => { init.signal!.addEventListener('abort', () => bad(init.signal!.reason), { once: true }); run(ok) })

test('a server that sends headers after 100 s is waited for, not cut at 30 s', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const f = ((_u: string, init: RequestInit) => abortable(init, (ok) => setTimeout(() => ok(new Response(sseBody('slow but here'))), 100_000))) as unknown as typeof fetch
    const m = await drive(createFireworks({ name: 'Local', key: () => 'local', fetch: f, base: 'http://x' }).stream(R('local:m'), H)) as any
    assert.equal(m.content[0].text, 'slow but here')
  } finally { mock.timers.reset() }
})

test('a headers timeout is retried once, then answered by the fallback model', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const asked: string[] = []
  try {
    const f = ((_u: string, init: RequestInit) => {
      const model = JSON.parse(String(init.body)).model as string
      asked.push(model)
      return model === 'dead' ? abortable(init, () => {}) : Promise.resolve(new Response(sseBody('from fallback')))
    }) as unknown as typeof fetch
    const client = withGuards(createFireworks({ name: 'Local', key: () => 'local', fetch: f, base: 'http://x' }), {
      usage: { check: () => undefined, record() {}, pause() {} } as never, settings: () => ({ halted: false, fallbackModel: 'local:alive' }) as never, onBudgetRefusal() {}, audit() {},
    })
    const m = await drive(client.stream(R('local:dead'), H)) as any
    assert.equal(m.content[0].text, 'from fallback')
    assert.deepEqual(asked, ['dead', 'dead', 'alive'], 'one retry on the same model, then the fallback')
  } finally { mock.timers.reset() }
})
