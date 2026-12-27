import assert from 'node:assert/strict'
import { test } from 'node:test'
import { importBody, startTicked, type MemoryImportPreview } from '../renderer/src/plugins/memory/importText'

const p: MemoryImportPreview = {
  lines: [{ text: 'Sure!', aside: true }, { text: 'Lives in Denver' }, { text: 'Has two cats', skip: 'saved' }, { text: 'A very long…', cut: true }, { text: 'Card 4111', skip: 'secret' }],
  more: 0, row: { scope: 'bot', agentId: 'a1', source: 'another assistant' },
}

test('starts with the list ticked: not the words around it, nor what cannot be saved', () => {
  assert.deepEqual([...startTicked(p)], [1, 3])
})

test('sends only ticked lines, each with the label the server gave, and never a blocked one', () => {
  const rows = importBody(p, new Set([0, 1, 2, 4]), 7).split('\n').map((l) => JSON.parse(l) as unknown)
  assert.deepEqual(rows, [
    { scope: 'bot', agentId: 'a1', source: 'another assistant', text: 'Sure!', createdAt: 7 },
    { scope: 'bot', agentId: 'a1', source: 'another assistant', text: 'Lives in Denver', createdAt: 7 },
  ])
  assert.equal(importBody(p, new Set()), '')
})
