import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enqueue, flushQueue, isOffline, readQueue } from '../renderer/src/plugins/claude-code/sessions/offlineQueue'

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }

test('the last tap per session and op wins; a flush keeps only what is still unreachable', async () => {
  const st = store()
  enqueue({ id: 'a', op: 'settle', on: true }, st)
  enqueue({ id: 'a', op: 'settle', on: false }, st)
  enqueue({ id: 'b', op: 'snooze', until: 5 }, st)
  enqueue({ id: 'c', op: 'settle', on: true }, st)
  assert.deepEqual(readQueue(st).map((q) => `${q.id}:${q.op}:${q.on ?? q.until}`), ['a:settle:false', 'b:snooze:5', 'c:settle:true'])
  const sent: string[] = []
  const n = await flushQueue(async (q) => { if (q.id === 'b') throw new TypeError('fetch failed'); if (q.id === 'c') { const { ApiError } = await import('../renderer/src/lib/net'); throw new ApiError(409, 'no') } sent.push(q.id) }, st)
  assert.equal(n, 1)
  assert.deepEqual(sent, ['a'])
  assert.deepEqual(readQueue(st).map((q) => q.id), ['b']) // refused by the server: dropped; unreachable: kept
  assert.equal(isOffline(new TypeError('x')), true)
})
