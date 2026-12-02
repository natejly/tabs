import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { reportedModels } from '../renderer/src/plugins/claude-code/tab/model'
import { subagentModel } from '../renderer/src/plugins/claude-code/tab/subagentModel'
import { buildTimeline, type Work } from '../renderer/src/plugins/claude-code/tab/timeline'

test('resolution order: reported beats the call input beats the inherited model', () => {
  assert.deepEqual(subagentModel({ reported: 'claude-haiku-5-5', input: 'sonnet', inherited: 'claude-opus-5-5' }), { id: 'claude-haiku-5-5', source: 'reported', label: 'Haiku 5.5' })
  assert.deepEqual(subagentModel({ input: 'sonnet', inherited: 'claude-opus-5-5' }), { id: 'sonnet', source: 'input', label: 'Sonnet', approx: true })
  assert.deepEqual(subagentModel({ inherited: 'claude-opus-5-5' }), { id: 'claude-opus-5-5', source: 'inherited', label: 'Opus 5.5' })
  assert.equal(subagentModel({ input: 'inherit', inherited: undefined }), undefined)
  assert.equal(subagentModel({ reported: '  ', input: 5 }), undefined)
})

test('a card takes the first model its children reported; a card with none has none', () => {
  let n = 0
  const ev = (e: Record<string, unknown>): CodeEvent => ({ seq: ++n, at: n * 1000, ...e }) as unknown as CodeEvent
  const events = [
    ev({ kind: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'x', description: 'one', model: 'sonnet' } }),
    ev({ kind: 'tool_use', id: 'a2', name: 'Agent', input: { subagent_type: 'y', description: 'two' } }),
    ev({ kind: 'text', text: 'hm', agent: 'x', parent: 'a1', model: 'claude-sonnet-5-5' }),
    ev({ kind: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/a' }, agent: 'x', parent: 'a1', model: 'claude-sonnet-5-5' }),
    ev({ kind: 'thinking', text: 'hm', agent: 'y', parent: 'a2', model: 'claude-haiku-5-5' }),
  ]
  const cards = buildTimeline(events, { live: true }).flatMap((i) => (i.kind === 'work' ? [i.w] : i.kind === 'agents' ? i.agents : [])) as Work[]
  assert.deepEqual(cards.map((c) => c.model), ['claude-sonnet-5-5', 'claude-haiku-5-5'])
  assert.deepEqual([...reportedModels(events)], [['a1', 'claude-sonnet-5-5'], ['a2', 'claude-haiku-5-5']])
})

test('an alias resolves to the full name when this session has seen that family; otherwise it stays approximate', () => {
  assert.deepEqual(subagentModel({ input: 'haiku', known: ['claude-haiku-5-5'] }), { id: 'haiku', source: 'input', label: 'Haiku 5.5' })
  assert.deepEqual(subagentModel({ input: 'haiku', inherited: 'claude-haiku-5-5' }), { id: 'haiku', source: 'input', label: 'Haiku 5.5' })
  assert.deepEqual(subagentModel({ input: 'haiku', known: ['claude-sonnet-5-5'], inherited: 'claude-opus-5-5' }), { id: 'haiku', source: 'input', label: 'Haiku', approx: true })
  assert.equal(subagentModel({ input: 'sonnet', catalog: [{ id: 'sonnet', label: 'Sonnet 5.5' }] })?.label, 'Sonnet 5.5')
  assert.equal(subagentModel({ input: 'claude-haiku-5-5' })?.approx, undefined) // a full id needs no confirmation
  assert.equal(subagentModel({ reported: 'claude-haiku-5-5', input: 'haiku' })?.source, 'reported')
})
