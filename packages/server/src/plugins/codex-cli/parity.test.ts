import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SubAgents, spawnResult, spawnUse } from './subagents.js'
import { TurnConfig } from './switch.js'
import { noteLimits, resetAtOf, TokenMeter } from './usage.js'

const tot = (i: number, c: number, o: number, r = 0) => ({ inputTokens: i, cachedInputTokens: c, outputTokens: o, reasoningOutputTokens: r })

test('SubAgents: a child linked by its spawn call (receivers named) maps to it; a held notification is replayed once linked', () => {
  const s = new SubAgents(() => 'main')
  assert.equal(s.parent('main'), null)
  assert.equal(s.parent('kid'), undefined)
  const n = { method: 'item/started', params: { threadId: 'kid' } }
  s.hold('kid', n)
  assert.deepEqual(s.spawn({ id: 'sp1', tool: 'spawnAgent', receiverThreadIds: [] }), []) // thread not known yet
  const linked = s.spawn({ id: 'sp1', tool: 'spawnAgent', receiverThreadIds: ['kid'] })
  assert.deepEqual(linked, [{ thread: 'kid', notes: [n] }])
  assert.equal(s.parent('kid'), 'sp1')
  assert.deepEqual(s.spawn({ id: 'w', tool: 'wait', receiverThreadIds: ['x'] }), []) // only spawnAgent links
})

test('SubAgents: thread/started with a known parent takes the oldest waiting spawn; a stranger thread is not ours', () => {
  const s = new SubAgents(() => 'main')
  s.spawn({ id: 'a', tool: 'spawnAgent', receiverThreadIds: [] })
  s.spawn({ id: 'b', tool: 'spawnAgent', receiverThreadIds: [] })
  s.started({ id: 'k1', parentThreadId: 'main' })
  s.started({ id: 'k2', parentThreadId: 'main' })
  assert.equal(s.parent('k1'), 'a')
  assert.equal(s.parent('k2'), 'b')
  s.spawn({ id: 'c', tool: 'spawnAgent', receiverThreadIds: [] })
  s.started({ id: 'grand', parentThreadId: 'k1' }) // a child's own child
  assert.equal(s.parent('grand'), 'c')
  s.started({ id: 'other', parentThreadId: 'elsewhere' })
  assert.equal(s.parent('other'), undefined)
})

test('SubAgents: threads that never link do not stop a later child from being held, and a named receiver beats a guessed parent', () => {
  const s = new SubAgents(() => 'main')
  for (let i = 0; i < 25; i++) s.hold(`ghost${i}`, { method: 'm', params: {} })
  const n = { method: 'item/started', params: { threadId: 'late' } }
  s.hold('late', n)
  assert.deepEqual(s.spawn({ id: 'sp', tool: 'spawnAgent', receiverThreadIds: ['late'] }), [{ thread: 'late', notes: [n] }])
  const t = new SubAgents(() => 'main')
  t.spawn({ id: 'a', tool: 'spawnAgent', receiverThreadIds: [] })
  t.spawn({ id: 'b', tool: 'spawnAgent', receiverThreadIds: [] })
  t.started({ id: 'kb', parentThreadId: 'main' }) // guessed: oldest waiting call, a
  assert.equal(t.parent('kb'), 'a')
  t.spawn({ id: 'b', tool: 'spawnAgent', receiverThreadIds: ['kb'] }) // the call itself says kb is b's
  assert.equal(t.parent('kb'), 'b')
})

test('SubAgents: held notifications are bounded', () => {
  const s = new SubAgents(() => 'main')
  for (let i = 0; i < 500; i++) s.hold('kid', { method: 'm', params: {} })
  const l = s.spawn({ id: 'sp', tool: 'spawnAgent', receiverThreadIds: ['kid'] })
  assert.equal(l[0]!.notes.length, 200)
})

test('spawnUse / spawnResult: a Task-shaped call named by the prompt; the agents\' last messages are the result; a failure is an error', () => {
  assert.deepEqual(spawnUse({ id: 'i', prompt: '\n  review the diff \nmore', model: 'm' }), { id: 'i', name: 'Agent', input: { description: 'review the diff', prompt: '\n  review the diff \nmore', model: 'm' } })
  assert.equal((spawnUse({ id: 'i', prompt: null }).input as { description: string }).description, 'Sub-agent')
  assert.deepEqual(spawnResult({ status: 'completed', agentsStates: { k: { status: 'completed', message: 'done it' } } }), { text: 'done it', isError: false })
  assert.deepEqual(spawnResult({ status: 'failed', agentsStates: {} }), { text: 'Sub-agent failed', isError: true })
  assert.equal(spawnResult({ status: 'completed', agentsStates: { k: { status: 'errored', message: 'boom' } } }).isError, true)
})

test('TokenMeter: cumulative totals become per-thread deltas; cached input is split out, reasoning is not added to output (it is a subset of outputTokens); a resumed main thread baselines', () => {
  const m = new TokenMeter(false, () => 'main')
  assert.deepEqual(m.add('main', tot(100, 40, 10, 5)), { input: 60, output: 10, cacheRead: 40, cacheWrite: 0 })
  assert.deepEqual(m.add('main', tot(150, 60, 20, 5)), { input: 30, output: 10, cacheRead: 20, cacheWrite: 0 })
  assert.deepEqual(m.add('kid', tot(7, 0, 3)), { input: 7, output: 3, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(m.take(), { input: 97, output: 23, cacheRead: 60, cacheWrite: 0 })
  assert.deepEqual(m.take(), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(m.add('main', tot(140, 60, 20, 5)).input, 0) // a total that went down is never negative spend
  const r = new TokenMeter(true, () => 'main')
  assert.deepEqual(r.add('main', tot(5000, 0, 900)), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
  assert.equal(r.add('main', tot(5100, 0, 950)).output, 50)
  assert.equal(r.add('kid', tot(10, 0, 1)).input, 10) // a new sub-agent thread is real spend even on a resume
})

test('resetAtOf: an exhausted window gives its reset (epoch ms); a reached limit without one gives the soonest known; otherwise nothing', () => {
  noteLimits('s', { limitId: 'codex', primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 2_000_000_000 }, secondary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: 2_100_000_000 } })
  assert.equal(resetAtOf('s'), undefined)
  noteLimits('s', { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 2_000_000_000 }, secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 2_100_000_000 } })
  assert.equal(resetAtOf('s'), 2_100_000_000_000) // seconds on the wire; both must clear
  noteLimits('s', { primary: { usedPercent: 99, resetsAt: 2_000_000_000 }, secondary: null, rateLimitReachedType: 'primary' })
  assert.equal(resetAtOf('s'), 2_000_000_000_000)
  assert.equal(resetAtOf('nobody'), undefined)
})

test('TurnConfig: a switch is taken once; max is Codex\'s xhigh; a session\'s own effort rides its first turn', () => {
  const c = new TurnConfig('max')
  assert.deepEqual(c.take(), { effort: 'xhigh' })
  assert.deepEqual(c.take(), {})
  c.set({ model: 'm' })
  c.set({ effort: 'low' })
  assert.deepEqual(c.take(), { model: 'm', effort: 'low' })
})

test('norm: output is outputTokens alone when reasoning tokens are reported (they are a subset, not extra)', () => {
  const m = new TokenMeter(false, () => 'main')
  assert.equal(m.add('main', tot(100, 0, 40, 25)).output, 40)
})
