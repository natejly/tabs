import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_BUDGET } from '@boathouse/protocol'
import { budgetRows } from '../renderer/src/lib/format'

const today = (o: Partial<Parameters<typeof budgetRows>[0]> = {}) => ({ total: 0, perBot: {}, perProvider: {}, perFeature: {}, ...o })

test('budgetRows: nothing without caps or spend', () => {
  assert.deepEqual(budgetRows(today(), DEFAULT_BUDGET), [])
})

test('budgetRows: a capped provider with no spend, a feature with spend and no cap', () => {
  const r = budgetRows(today({ perFeature: { 'claude-code': 1.5 } }), { ...DEFAULT_BUDGET, perProvider: { openai: 3 } })
  assert.deepEqual(r, [
    { kind: 'provider', id: 'openai', name: 'OpenAI', spent: 0, cap: 3 },
    { kind: 'feature', id: 'claude-code', name: 'Claude Code', spent: 1.5, cap: 0 },
  ])
})

test('budgetRows: provider then feature order, display names', () => {
  const r = budgetRows(
    today({ perProvider: { fireworks: 1, anthropic: 2 }, perFeature: { background: 1, chat: 1, tasks: 1, agents: 1 } }),
    DEFAULT_BUDGET,
  )
  assert.deepEqual(r.map((x) => x.id), ['anthropic', 'fireworks', 'chat', 'tasks', 'agents', 'background'])
  assert.deepEqual(r.map((x) => x.name), ['Anthropic', 'Fireworks', 'Chat', 'Background tasks', 'Bot-to-Bot', 'Reviewer & misc'])
})
