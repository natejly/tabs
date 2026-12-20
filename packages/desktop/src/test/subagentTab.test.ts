import assert from 'node:assert/strict'
import test from 'node:test'
import { findAgent, parseSubRef, subRef } from '../renderer/src/plugins/claude-code/tab/subagentTabLogic'
import type { Item, Work } from '../renderer/src/plugins/claude-code/tab/timeline'

const agent = (id: string, children: Work[] = []): Work => ({ seq: 1, id, tone: 'agent', label: id, status: 'ok', at: 0, children })

test('sub refs round-trip and reject the rest', () => {
  assert.deepEqual(parseSubRef(subRef('s1', 'toolu_a')), { sessionId: 's1', toolId: 'toolu_a' })
  assert.equal(parseSubRef('file:s1:a.ts'), null)
  assert.equal(parseSubRef('sub:s1:'), null)
})
test('findAgent looks inside folds, groups and nested subagents', () => {
  const items = [{ kind: 'fold', seq: 1, label: 'x', items: [{ kind: 'agents', seq: 2, agents: [agent('a', [agent('inner')]), agent('b')] }] }] as unknown as Item[]
  assert.equal(findAgent(items, 'inner')?.id, 'inner')
  assert.equal(findAgent(items, 'b')?.id, 'b')
  assert.equal(findAgent(items, 'nope'), undefined)
})
