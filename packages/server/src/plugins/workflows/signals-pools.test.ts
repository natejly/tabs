import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Engine, tuning, type AgentSpec, type Host, type Resolver, type WorkflowApi, type WorkflowDef } from './engine.js'

const saved = { ...tuning }
const defs = (...list: WorkflowDef[]): Resolver => ({
  resolve: (n, v) => list.find((d) => d.name === n && (v === undefined || d.version === v)),
  latest: (n) => list.find((d) => d.name === n),
})
const def = (name: string, run: (w: WorkflowApi, input: unknown) => unknown, extra: Partial<WorkflowDef> = {}): WorkflowDef => ({ name, version: '1', run, ...extra })
const host: Host = { async runAgent(_r, _n, s: AgentSpec) { return { summary: s.brief, files: [], values: {} } }, ask: () => 'c', closeAsk() {}, halt() {} }
function setup(...list: WorkflowDef[]) {
  Object.assign(tuning, saved)
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return { ctx, cleanup, make: () => new Engine(ctx, host, defs(...list), () => true) }
}
const status = (e: Engine, id: string): string => e.get(id)!.status

test('a channel signal sent early is buffered, then the next wait takes it; signalAll wakes every waiter and keeps nothing', async () => {
  const wf = def('chan', async (w) => w.wait<string>('go', { channel: 'green' }))
  const t = setup(wf)
  try {
    const e = t.make()
    assert.equal(e.send({ workflow: 'chan', channel: 'green' }, 'early'), 'buffered')
    const a = e.start('chan', {})
    await waitFor(() => status(e, a.id) === 'done')
    assert.equal(e.get(a.id)!.output, 'early')
    const b = e.start('chan', {}), c = e.start('chan', {})
    await waitFor(() => status(e, b.id) === 'waiting' && status(e, c.id) === 'waiting')
    assert.equal(e.send({ workflow: 'chan', channel: 'green' }, 'one'), 'delivered') // the longest waiter only
    await waitFor(() => status(e, b.id) === 'done')
    assert.equal(status(e, c.id), 'waiting')
    assert.equal(e.signalAll({ channel: 'green' }, 'all'), 1)
    await waitFor(() => status(e, c.id) === 'done')
    assert.equal(e.signalAll({ channel: 'green' }, 'nobody'), 0)
    assert.equal(e.buffered().length, 0, 'signalAll buffers nothing')
    e.send({ workflow: 'chan', channel: 'green' }, 'old', { ttl: 1 })
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(e.buffered().length, 0, 'an expired signal is gone')
    assert.throws(() => e.send({ runId: a.id, wait: '@pool:x' }, 1), /queue step/)
  } finally { t.cleanup() }
})

test('the store: update is atomic, entries are in key order, a failed transaction leaves nothing, and calls outside a step are refused', async () => {
  const wf = def('kv', async (w) => {
    const bad = await w.step.try('outside-ok', () => 1)
    void bad
    await w.step('count', () => { w.store.update('n/count', (cur) => (cur._tag === 'Some' ? (cur.value as number) + 1 : 1)); w.store.set('n/a', { x: 1 }) })
    await w.step.try('tx', () => w.store.transaction((tx) => { tx.set('n/tx', 1); throw new Error('boom') }))
    return w.store.get('n/count') // outside a step
  })
  const t = setup(wf)
  try {
    const e = t.make()
    const r = e.start('kv', {})
    await waitFor(() => status(e, r.id) === 'failed')
    assert.match(e.get(r.id)!.error!, /inside a step/)
    const { makeStore } = await import('./store.js')
    const s = makeStore(t.ctx)
    assert.deepEqual(s.entries('n/').map((x) => x.key), ['n/a', 'n/count'])
    assert.deepEqual(s.get('n/count'), { _tag: 'Some', value: 1 })
    assert.equal(s.get('n/tx')._tag, 'None')
    assert.deepEqual(s.update('n/count', () => undefined), { _tag: 'None' })
    assert.equal(s.delete('n/a'), true)
    assert.throws(() => s.set('bad\nkey', 1), /store key/)
  } finally { t.cleanup() }
})

test('concurrency: 1 queues later runs first come first served with how many are ahead; a cancelled run frees its place', async () => {
  const wf = def('one', async (w) => { await w.wait('hold'); return w.runId }, { concurrency: 1 })
  const t = setup(wf)
  try {
    const e = t.make()
    const a = e.start('one', {}), b = e.start('one', {}), c = e.start('one', {})
    await waitFor(() => status(e, a.id) === 'waiting' && e.get(c.id)?.waiting?.kind === 'queue')
    assert.equal(e.get(a.id)!.waiting!.kind, 'wait')
    assert.equal(e.get(b.id)!.waiting!.ahead, 0)
    assert.equal(e.get(c.id)!.waiting!.ahead, 1)
    e.signal(a.id, 'hold', 1)
    await waitFor(() => status(e, a.id) === 'done')
    await waitFor(() => e.get(b.id)?.waiting?.kind === 'wait') // b took the place, c moved up
    assert.equal(e.get(c.id)!.waiting!.ahead, 0)
    e.cancel(b.id)
    await waitFor(() => e.get(c.id)?.waiting?.kind === 'wait')
  } finally { t.cleanup() }
})

test('within is a lock across workflows, holds through a wait, survives a restart, and refuses a nested same pool', async () => {
  const mk = (name: string) => def(name, async (w) => w.within('deploy', { limit: 1 }, async () => { await w.wait('inside'); return name }))
  const nested = def('nest', async (w) => w.within('p', { limit: 2 }, () => w.within('p', { limit: 2 }, () => 1)))
  const t = setup(mk('x'), mk('y'), nested)
  try {
    const e = t.make()
    const a = e.start('x', {}), b = e.start('y', {})
    await waitFor(() => e.get(a.id)?.waiting?.name === 'inside' && e.get(b.id)?.waiting?.kind === 'queue')
    const restarted = t.make() // a server restart: the pool is rebuilt from the journal
    await restarted.tick()
    assert.equal(restarted.get(b.id)!.waiting!.kind, 'queue', 'the holder still holds after a restart')
    restarted.signal(a.id, 'inside', 1)
    await waitFor(() => status(restarted, a.id) === 'done')
    await waitFor(() => restarted.get(b.id)?.waiting?.name === 'inside')
    restarted.signal(b.id, 'inside', 1)
    await waitFor(() => status(restarted, b.id) === 'done')
    const n = restarted.start('nest', {})
    await waitFor(() => status(restarted, n.id) === 'failed')
    assert.match(restarted.get(n.id)!.error!, /wait for itself/)
  } finally { t.cleanup() }
})
