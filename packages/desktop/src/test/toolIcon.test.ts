import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toolIcon } from '../renderer/src/components/entries/toolIcon'
import { fieldValue } from '../renderer/src/plugins/schemaValue'

test('memory tools keep the brain icon; other plugins keep the default', () => {
  for (const t of ['memory_note', 'memory_recall', 'memory_nap', 'memory_zoom', 'memory_forget', 'conversation_search']) assert.equal(toolIcon(t), 'brain', t)
  assert.equal(toolIcon('gmail_search'), 'tool')
  assert.equal(toolIcon('host_shell'), 'terminal')
  assert.equal(toolIcon('web_fetch'), 'globe')
})

test('fieldValue: flat legacy wins, then plugins[id], then default', () => {
  const f = { key: 'rerank', kind: 'toggle', label: 'x', default: false, legacy: 'rerank' } as const
  assert.equal(fieldValue({}, 'retrieval', f), false)
  assert.equal(fieldValue({ plugins: { retrieval: { rerank: true } } }, 'retrieval', f), true)
  assert.equal(fieldValue({ rerank: false, plugins: { retrieval: { rerank: true } } }, 'retrieval', f), false)
  assert.equal(fieldValue({ rerank: true }, 'retrieval', f), true)
  assert.equal(fieldValue({ plugins: { retrieval: { k: 1 } } }, 'retrieval', { key: 'k', kind: 'number', label: 'k', min: 0, max: 9, default: 5 }), 1)
})
