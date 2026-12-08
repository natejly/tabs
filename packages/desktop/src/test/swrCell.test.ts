import assert from 'node:assert/strict'
import { test } from 'node:test'

const store = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
const { swrCell } = await import('../renderer/src/lib/swrCell')
const { resetWorkspace, setWorkspace } = await import('../renderer/src/lib/workspace')

const gate = <T>() => { let ok!: (v: T) => void; let no!: (e: Error) => void; const p = new Promise<T>((a, b) => { ok = a; no = b }); return { p, ok, no } }
const tick = () => new Promise((r) => setImmediate(r))
const fresh = () => { store.clear(); resetWorkspace() }

test('the saved value is there at once on a new run, then replaced in place by the revalidation', async () => {
  fresh()
  const a = swrCell<string[]>('t1', async () => ['claude-code'], { persist: true })
  await a.revalidate()
  const b = swrCell<string[]>('t1', async () => ['claude-code', 'codex'], { persist: true }) // a launch: new memory, same storage
  assert.deepEqual(b.get(), ['claude-code']) // instant, no fetch yet
  let renders = 0
  b.subscribe(() => renders++)
  await b.revalidate()
  assert.deepEqual(b.get(), ['claude-code', 'codex'])
  assert.equal(renders, 1)
})

test('a revalidation that finds the same value does not notify; concurrent calls share one fetch', async () => {
  fresh()
  let n = 0
  const g = gate<number>()
  const c = swrCell<number>('t2', () => (n++ ? g.p : Promise.resolve(1)))
  await c.revalidate()
  let renders = 0
  c.subscribe(() => renders++)
  const p = Promise.all([c.revalidate(), c.revalidate(), c.revalidate()])
  g.ok(1); await p
  assert.equal(n, 2)
  assert.equal(renders, 0)
})

test('a fresh value is not fetched again inside minAge, and a force-style call (minAge 0) is', async () => {
  fresh()
  let t = 1000, n = 0
  const c = swrCell<number>('t3', async () => ++n, { now: () => t })
  await c.revalidate(5000)
  t += 1000; await c.revalidate(5000)
  assert.equal(n, 1)
  await c.revalidate(0)
  assert.equal(n, 2)
  t += 6000; await c.revalidate(5000)
  assert.equal(n, 3)
})

test('a failed fetch keeps the old value and reports the error; the next success clears it', async () => {
  fresh()
  let bad = false
  const c = swrCell<string>('t4', async () => { if (bad) throw new Error('offline'); return 'ok' })
  await c.revalidate()
  bad = true; await c.revalidate()
  assert.equal(c.get(), 'ok')
  assert.equal(c.error(), 'offline')
  bad = false; await c.revalidate()
  assert.equal(c.error(), null)
})

test('a different server has its own value: switching workspace drops the memory copy and reads that server\'s saved one', async () => {
  fresh()
  const c = swrCell<string>('t5', async () => 'local', { persist: true })
  await c.revalidate()
  setWorkspace({ mode: 'remote', fallback: false, homeUrl: 'http://100.64.0.9:4000' }, 'http://100.64.0.9:4000/')
  assert.equal(c.get(), undefined)
  setWorkspace({ mode: 'local', fallback: true, homeUrl: 'http://100.64.0.9:4000' }, 'http://localhost:4000')
  assert.equal(c.get(), 'local')
  await tick()
})
