import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeSession } from '@boathouse/protocol'
import { phaseOf } from './phase.js'

type In = Parameters<typeof phaseOf>[0]
const p = (o: Partial<In>): string => phaseOf({ state: 'idle', live: false, ...o })

test('phaseOf: process state and liveness', () => {
  assert.equal(p({ state: 'queued', live: true }), 'running')
  assert.equal(p({ state: 'running', live: true }), 'running')
  assert.equal(p({ state: 'idle', live: true }), 'running')
  assert.equal(p({ state: 'waiting', live: true }), 'needs_you')
  assert.equal(p({ state: 'failed' }), 'failed')
  assert.equal(p({ state: 'stopped' }), 'stopped')
})

test('a session that is not live is never running, even if its state says so', () => {
  assert.equal(p({ state: 'queued' }), 'ready') // a record that died between create and spawn
  assert.equal(p({ state: 'running', live: false }), 'ready')
  assert.equal(p({ state: 'running', live: false, result: { at: 1, commitsAhead: 0, dirty: false } }), 'no_changes')
})

test('a post-restart resume card is needs_you', () => {
  assert.equal(p({ state: 'idle', waiting: { kind: 'resume', title: 't' } }), 'needs_you')
})

test('idle: measured changes -> ready, measured nothing -> no_changes, unmeasured -> ready', () => {
  assert.equal(p({ result: { at: 1, commitsAhead: 2, dirty: false } }), 'ready')
  assert.equal(p({ result: { at: 1, commitsAhead: 0, dirty: true } }), 'ready')
  assert.equal(p({ result: { at: 1, commitsAhead: 0, dirty: false } }), 'no_changes')
  assert.equal(p({ result: { at: 1 } }), 'ready')
  assert.equal(p({}), 'ready')
})

test('done: PR merged or closed, discarded, or merged locally; never while live', () => {
  const pr = (state: 'open' | 'merged' | 'closed') => ({ at: 1, pr: { url: 'u', number: 1, state, draft: false, checks: 'none' as const, verifiedAt: 1 } })
  assert.equal(p({ result: pr('merged') }), 'done')
  assert.equal(p({ result: pr('closed'), state: 'stopped' }), 'done')
  assert.equal(p({ result: pr('open') }), 'ready')
  assert.equal(p({ discardedAt: 5 }), 'done')
  assert.equal(p({ result: { at: 1, mergedLocally: true } }), 'done')
  assert.equal(p({ result: pr('merged'), live: true, state: 'running' }), 'running')
})

test('phaseOf is a function of its input only (idempotent)', () => {
  const r: Pick<CodeSession, 'state' | 'live' | 'result'> = { state: 'idle', live: false, result: { at: 1, commitsAhead: 1 } }
  assert.equal(phaseOf(r), phaseOf({ ...r }))
})

test('an aborted or denied turn with nothing committed and a clean tree is no_changes, not ready', () => {
  assert.equal(phaseOf({ state: 'idle', live: false, result: { at: 1, commitsAhead: 0, dirty: false, filesChanged: 0 } }), 'no_changes')
  assert.equal(phaseOf({ state: 'idle', live: false, result: { at: 1, commitsAhead: 1, dirty: false } }), 'ready')
})
