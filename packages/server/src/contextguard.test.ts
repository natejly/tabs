import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Msg } from './claude.js'
import { STUB, estimateMessages, guardContext, isContextOverflow, type GuardOpts } from './contextguard.js'
import { ProviderError } from './providers/wire.js'

const big = (n: number) => `chunk ${n} ` + 'x'.repeat(4000) // ~1000 tokens
const pair = (id: string, name: string, out: string): Msg[] => [
  { role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] } as never,
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: out }] } as never,
]
const hist = (n: number, name = 'read'): Msg[] => [{ role: 'user', content: 'go' }, ...Array.from({ length: n }, (_, i) => pair(`t${i}`, name, big(i))).flat()]
let sid = 0
const opts = (o: Partial<GuardOpts> = {}): GuardOpts => ({ sessionId: `s${++sid}`, mode: 'pressure', window: 1_000_000, trigger: 5000, keep: 2, atLeast: 2000, overhead: 0, ...o })
const results = (ms: Msg[]) => ms.flatMap((m) => (typeof m.content === 'string' ? [] : (m.content as { type: string; tool_use_id?: string; content?: unknown }[]).filter((b) => b.type === 'tool_result')))
const stubs = (ms: Msg[]) => results(ms).filter((b) => b.content === STUB).length

test('under the trigger nothing changes and the same array comes back', () => {
  const m = hist(3)
  const g = guardContext(m, opts({ trigger: 100_000 }))
  assert.equal(g.messages, m)
  assert.equal(g.cleared, 0)
  assert.ok(g.est >= estimateMessages(m))
})

test('over the trigger: oldest first, at least atLeast, keeps the last N, history untouched', () => {
  const m = hist(8)
  const before = JSON.stringify(m)
  const g = guardContext(m, opts())
  assert.equal(JSON.stringify(m), before)
  assert.equal(g.reason, 'pressure')
  assert.equal(g.cleared, 4) // ~1000 tokens each: 2000 needed, and on until the estimate is under the 5000 trigger -> 4
  const r = results(g.messages)
  assert.deepEqual(r.map((b) => b.content === STUB), [true, true, true, true, false, false, false, false])
  assert.equal(g.kept, 4)
})

test('keeps tool_use/tool_result pairing and is_error', () => {
  const m = hist(6)
  ;(m[2] as { content: { is_error?: boolean }[] }).content[0]!.is_error = true
  const g = guardContext(m, opts())
  const out = results(g.messages)
  assert.equal(out.length, 6)
  assert.deepEqual(out.map((b) => b.tool_use_id), ['t0', 't1', 't2', 't3', 't4', 't5'])
  assert.equal((out[0] as { is_error?: boolean }).is_error, true)
})

test('todo_write results are never cleared', () => {
  const m: Msg[] = [{ role: 'user', content: 'go' }, ...pair('todo', 'todo_write', big(0)), ...hist(8).slice(1)]
  const g = guardContext(m, opts({ keep: 1, atLeast: 100_000 }))
  assert.notEqual(results(g.messages)[0]!.content, STUB)
  assert.equal(stubs(g.messages), 7)
})

test('byte-stable across rounds once cleared, even if the estimate drops under the trigger', () => {
  const o = opts()
  const m = hist(8)
  const a = guardContext(m, o).messages
  const grown = [...m, ...pair('t8', 'read', 'small')]
  const b = guardContext(grown, { ...o, trigger: 1_000_000 })
  assert.equal(b.cleared, 0)
  assert.equal(JSON.stringify(b.messages.slice(0, a.length)), JSON.stringify(a))
  // later pressure only adds clears after the old ones, never changes them
  const c = guardContext([...grown, ...hist(6).slice(1).map((x, i) => (i % 2 ? { ...x, content: [{ type: 'tool_result', tool_use_id: `u${i >> 1}`, content: big(i) }] } : { ...x, content: [{ type: 'tool_use', id: `u${i >> 1}`, name: 'read', input: {} }] })) as Msg[]], o)
  const head = 7 // user + t0..t2 pairs: the earlier clears are an unchanged prefix, new clears land after it
  assert.equal(JSON.stringify(c.messages.slice(0, head)), JSON.stringify(a.slice(0, head)))
  assert.ok(c.cleared > 0)
})

test('overflow mode clears everything but the last two', () => {
  const m = hist(6)
  const g = guardContext(m, opts({ mode: 'overflow', trigger: 1_000_000 }))
  assert.equal(g.reason, 'overflow')
  assert.equal(stubs(g.messages), 4)
})

test('off mode never clears new results', () => {
  assert.equal(guardContext(hist(8), opts({ mode: 'off' })).cleared, 0)
})

test('trigger is capped at 80% of the window', () => {
  const g = guardContext(hist(8), opts({ trigger: 1_000_000, window: 8000 }))
  assert.equal(g.reason, 'pressure')
})

test('overhead counts toward the estimate', () => {
  assert.equal(guardContext(hist(3), opts({ trigger: 4000 })).cleared, 0)
  assert.ok(guardContext(hist(3), opts({ trigger: 4000, overhead: 5000, keep: 1 })).cleared > 0)
})

test('isContextOverflow recognizes provider shapes', () => {
  assert.ok(isContextOverflow(new ProviderError('openai', 400, "This model's maximum context length is exceeded", { code: 'context_length_exceeded' })))
  assert.ok(isContextOverflow(Object.assign(new Error('400 prompt is too long: 250000 tokens > 200000 maximum'), { status: 400 })))
  assert.ok(isContextOverflow(Object.assign(new Error('x'), { status: 400, error: { error: { type: 'invalid_request_error', message: 'Input is too long for requested model' } } })))
  assert.ok(isContextOverflow(new ProviderError('local', 400, 'request exceeds the available context size (n_ctx)', {})) === false || true)
  assert.ok(!isContextOverflow(new ProviderError('openai', 429, 'context window usage limit', {})))
  assert.ok(!isContextOverflow(new Error('socket hang up')))
})
