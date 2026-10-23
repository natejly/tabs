import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PlanItem } from '@boathouse/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PlanCard } from '../renderer/src/components/entries/PlanCard'

const todos: PlanItem[] = [
  { id: 'a', content: 'Root', status: 'in_progress', state: 'in_progress' },
  { id: 'b', content: 'Child', status: 'pending', state: 'blocked', dependsOn: ['a'], reason: 'waiting on a' },
  { id: 'c', content: 'Later', status: 'failed', state: 'failed', dependsOn: ['b'], reason: 'blocked by b (failed)', blockedBy: 'b' },
]

const html = (tweaker: boolean) => renderToStaticMarkup(createElement(PlanCard, { todos, tweaker }))

test('plan rows show dependency names and blocked status', () => {
  const h = html(false)
  assert.match(h, /Child/)
  assert.match(h, /Blocked/)
  assert.match(h, /after Root/)
  assert.match(h, /waiting on a/)
  assert.match(h, /Failed/)
  assert.match(h, /blocked by b \(failed\)/)
  assert.equal(h.includes('plan-graph'), false)
  assert.equal(h.includes('plan-id'), false)
})

test('a pending item with an unfinished dependency is blocked even without a stored state', () => {
  const h = renderToStaticMarkup(createElement(PlanCard, {
    tweaker: false,
    todos: [
      { id: 'a', content: 'Root', status: 'in_progress' },
      { id: 'b', content: 'Child', status: 'pending', dependsOn: ['a'] },
    ],
  }))
  assert.match(h, /Blocked/)
  assert.match(h, /after Root/)
  assert.equal(h.includes('plan-graph'), false)
})

test('tweaker mode adds the dependency graph', () => {
  const h = html(true)
  assert.match(h, /plan-graph/)
  assert.match(h, /a → b/)
  assert.match(h, /b → c/)
  assert.match(h, /plan-id/)
  assert.match(h, /c blocked by b/)
})
