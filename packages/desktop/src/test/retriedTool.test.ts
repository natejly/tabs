import assert from 'node:assert/strict'
import test from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { recoveredFailures } from '../renderer/src/lib/groupEntries'

const call = (id: string, status: string, cmd: string) =>
  ({ entryId: id, body: { kind: 'tool_call', name: 'box_shell', input: { command: cmd }, status } }) as unknown as Entry

test('failed then same call succeeded: recovered', () => {
  assert.deepEqual([...recoveredFailures([call('a', 'error', 'x'), call('b', 'done', 'x')])], ['a'])
})
test('failed then a different call succeeded: still failed', () => {
  assert.equal(recoveredFailures([call('a', 'error', 'x'), call('b', 'done', 'y')]).size, 0)
})
test('failed then retry failed: still failed', () => {
  assert.equal(recoveredFailures([call('a', 'error', 'x'), call('b', 'error', 'x')]).size, 0)
})
test('failed then success twice: recovered', () => {
  assert.deepEqual([...recoveredFailures([call('a', 'error', 'x'), call('b', 'done', 'x'), call('c', 'done', 'x')])], ['a'])
})
test('success before the failure does not count', () => {
  assert.equal(recoveredFailures([call('b', 'done', 'x'), call('a', 'error', 'x')]).size, 0)
})
