import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PlanItem } from '@boathouse/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PlanCard } from '../renderer/src/components/entries/PlanCard'

const todos: PlanItem[] = [
  { id: 'a', content: 'Root', status: 'in_progress', state: 'in_progress' },
  { id: 'b', content: 'Child', status: 'pending', state: 'waiting', dependsOn: ['a'], reason: 'waiting on a' },
  { id: 'c', content: 'Later', status: 'failed', state: 'failed', dependsOn: ['b'], reason: 'blocked by b (failed)', blockedBy: 'b' },
]

const html = (dev: boolean) => renderToStaticMarkup(createElement(PlanCard, { todos, dev }))

test('plan rows show dependency names and waiting status', () => {
  const h = html(false)
  assert.match(h, /Child/)
  assert.match(h, /Waiting/)
  assert.doesNotMatch(h, /Blocked/)
  assert.match(h, /after: Root/)
  assert.doesNotMatch(h, /waiting on/) // the after: line already says it
  assert.match(h, /Failed/)
  assert.match(h, /blocked by b \(failed\)/)
  assert.equal(h.includes('plan-graph'), false)
  assert.equal(h.includes('plan-id'), false)
})

test('a pending item with an unfinished dependency is waiting even without a stored state', () => {
  const h = renderToStaticMarkup(createElement(PlanCard, {
    dev: false,
    todos: [
      { id: 'a', content: 'Root', status: 'in_progress' },
      { id: 'b', content: 'Child', status: 'pending', dependsOn: ['a'] },
    ],
  }))
  assert.match(h, /Waiting/)
  assert.doesNotMatch(h, /Blocked/)
  assert.match(h, /after: Root/)
  assert.equal(h.includes('plan-graph'), false)
})

test('dev mode adds the dependency graph', () => {
  const h = html(true)
  assert.match(h, /plan-graph/)
  assert.match(h, /a → b/)
  assert.match(h, /b → c/)
  assert.match(h, /plan-id/)
  assert.match(h, /c failed because b/)
})

test('done items collapse behind a count toggle', () => {
  const h = renderToStaticMarkup(createElement(PlanCard, { dev: false, todos: [{ id: 'a', content: 'Finished', status: 'completed' }, { id: 'b', content: 'Next', status: 'pending' }] }))
  assert.match(h, /1 done/)
  assert.doesNotMatch(h, /Finished/)
  assert.match(h, /Next/)
})

test('Blocked is only the label for a real blocker', () => {
  const h = renderToStaticMarkup(createElement(PlanCard, {
    dev: false,
    todos: [{ id: 'a', content: 'Needs a decision', status: 'pending', state: 'blocked', reason: 'owner has to pick' }],
  }))
  assert.match(h, /Blocked/)
  assert.match(h, /owner has to pick/)
})
