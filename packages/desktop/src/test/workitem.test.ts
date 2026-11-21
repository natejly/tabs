import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bandStatus, costLine, elapsedText, extOf, firstNew, revertTarget, type FileOutput, type ThreadUsage } from '../renderer/src/lib/workitem'

const out = (o: Partial<FileOutput>): FileOutput => ({ id: 'f', name: 'a.md', path: 'a.md', kind: 'md', botVersion: 3, firstVersion: 2, created: false, version: 3, state: 'new', baseVersion: 1, updatedAt: 1, ...o })
const use = (u: Partial<ThreadUsage>): ThreadUsage => ({ calls: 2, toolCalls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, usd: 0.04, priced: 2, unpriced: 0, models: [], ...u })

test('status: approval beats working; working splits thinking and working; queued and ready otherwise', () => {
  assert.deepEqual(bandStatus({ state: 'working', approval: true }, 'working'), { kind: 'needs', label: 'Needs you' })
  assert.equal(bandStatus({ state: 'working', approval: false }, 'thinking').label, 'Thinking')
  assert.equal(bandStatus({ state: 'working', approval: false }, 'working').label, 'Working')
  assert.equal(bandStatus({ state: 'queued', approval: false }, 'idle').label, 'Queued')
  assert.equal(bandStatus({ state: 'idle', approval: false }, 'working').label, 'Ready') // the Bot is busy in another thread
  assert.equal(bandStatus(undefined, 'idle').label, 'Ready')
})

test('elapsed: nothing before 10 s, 5 s steps, then minutes and hours', () => {
  assert.equal(elapsedText(9_000), '')
  assert.equal(elapsedText(42_000), '40s')
  assert.equal(elapsedText(125_000), '2m')
  assert.equal(elapsedText(3_900_000), '1h 5m')
})

test('cost line: model alone before any call; unpriced plans never show a made-up dollar figure', () => {
  assert.equal(costLine('Sonnet', undefined), 'Sonnet')
  assert.equal(costLine('Sonnet', use({ calls: 0 })), 'Sonnet')
  assert.equal(costLine('Sonnet', use({})), 'Sonnet · $0.04')
  assert.equal(costLine('Sonnet', use({ usd: 0, priced: 0, unpriced: 2 })), 'Sonnet · unpriced')
})

test('outputs: Review all picks the first New; revert needs a base version; a reverted one offers Undo', () => {
  assert.equal(firstNew([out({ id: 'a', state: 'reviewed' }), out({ id: 'b' }), out({ id: 'c' })])?.id, 'b')
  assert.equal(firstNew([out({ state: 'reviewed' })]), undefined)
  assert.deepEqual(revertTarget(out({})), { label: 'Revert', version: 1 })
  assert.equal(revertTarget(out({ baseVersion: undefined, created: true })), undefined)
  assert.deepEqual(revertTarget(out({ state: 'reverted' })), { label: 'Undo revert', version: 3 })
  assert.equal(extOf('notes/plan.md'), 'MD')
  assert.equal(extOf('Makefile'), 'FILE')
})
