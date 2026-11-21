import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Task } from '@boathouse/protocol'
import { childStatus } from '../renderer/src/lib/childStatus'

const t = (o: Partial<Task>): Task => ({ id: 'x', agentId: 'a', kind: 'subagent', title: 'T', status: 'running', startedAt: 1, ...o }) as Task

test('childStatus: null with nothing running', () => {
  assert.equal(childStatus([t({ status: 'done' }), t({ agentId: 'b' })], 'a'), null)
})
test('childStatus: newest child, ellipsis stripped, +N more', () => {
  assert.equal(childStatus([t({ title: 'Old', startedAt: 1 }), t({ title: 'Researching WHOOP churn...', startedAt: 5 })], 'a'), 'Researching WHOOP churn · +1 more')
})
test('childStatus: running subagent progress line wins', () => {
  assert.equal(childStatus([t({ title: 'Job', result: 'x\nReading reviews…' })], 'a'), 'Reading reviews')
})
test('childStatus: skips other chats', () => {
  assert.equal(childStatus([t({ sessionId: 's2' })], 'a', 's1'), null)
})
test('childStatus: a delegated coding session (cli) is not the Bot working', () => {
  assert.equal(childStatus([t({ kind: 'cli', title: 'hello' })], 'a'), null)
})
