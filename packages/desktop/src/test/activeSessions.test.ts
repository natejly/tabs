import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeSession } from '@boathouse/protocol'
import { activeKind, activeSessions, endConfirm, isActive, isEndKey, type EndKeyInput } from '../renderer/src/plugins/claude-code/sessions/active'

const s = (id: string, over: Partial<CodeSession> = {}): CodeSession => ({ id, agentId: 'a', repoId: 'r1', cwd: '/x', title: id, prompt: '', source: 'user', state: 'idle', live: true, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1, ...over })

test('active: live or sleeping, never settled, discarded or stopped', () => {
  assert.ok(isActive(s('a')))
  assert.ok(isActive(s('b', { live: false, sleepingAt: 5 })))
  assert.ok(!isActive(s('c', { live: false, state: 'stopped' })))
  assert.ok(!isActive(s('d', { live: false, sleepingAt: 5, state: 'stopped' })))
  assert.ok(!isActive(s('e', { settledAt: 9 })))
  assert.ok(!isActive(s('f', { discardedAt: 9 })))
})

test('chip: working, needs you, idle, sleeping', () => {
  assert.equal(activeKind(s('a', { state: 'running', phase: 'running', step: 'Editing' })), 'working')
  assert.equal(activeKind(s('a', { state: 'waiting', phase: 'needs_you' })), 'needs')
  assert.equal(activeKind(s('a', { state: 'idle', phase: 'running' })), 'idle')
  assert.equal(activeKind(s('a', { live: false, sleepingAt: 3 })), 'sleeping')
})

test('sorted by last activity, newest first, with needs-you pinned above; history is left out', () => {
  const run = { state: 'running' as const, phase: 'running' as const, step: 'x' }
  const list = [
    s('old', { endedAt: 10 }), s('new', { endedAt: 50 }), s('work', { ...run, startedAt: 40 }), s('ask', { state: 'waiting', phase: 'needs_you', endedAt: 1 }),
    s('nap', { live: false, sleepingAt: 30 }), s('done', { live: false, state: 'stopped', endedAt: 999 }),
  ]
  assert.deepEqual(activeSessions(list).map((x) => x.id), ['ask', 'new', 'work', 'nap', 'old'])
})

const key = (over: Partial<EndKeyInput> = {}): EndKeyInput => ({ key: 'Delete', ctrl: false, meta: false, shift: false, alt: false, onRow: true, inField: false, ...over })

test('Delete/Backspace end only on a row with no field focused; Ctrl+C never ends', () => {
  assert.ok(isEndKey(key()))
  assert.ok(isEndKey(key({ key: 'Backspace' })))
  assert.ok(!isEndKey(key({ key: 'c', ctrl: true }))) // copy stays copy
  assert.ok(!isEndKey(key({ inField: true })))
  assert.ok(!isEndKey(key({ onRow: false })))
  assert.ok(!isEndKey(key({ meta: true })))
})

test('confirmation only for a session mid-turn', () => {
  assert.equal(endConfirm(['a'], 0), undefined)
  assert.equal(endConfirm(['Fix login'], 1), "End Fix login? It's in the middle of a turn")
  assert.equal(endConfirm(['a', 'b'], 1), 'End 2 sessions? 1 are in the middle of a turn')
})
