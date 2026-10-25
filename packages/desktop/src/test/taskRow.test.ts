import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Task } from '@boathouse/protocol'
import { TaskRow } from '../renderer/src/components/Lists'

const task = { id: 't1', agentId: 'a', kind: 'subagent', title: 'Dig', status: 'done', startedAt: 1, result: 'Hello **bold**' } as unknown as Task
const html = (defaultOpen: boolean) => renderToStaticMarkup(createElement(TaskRow, { task, now: 2, onError: () => {}, defaultOpen }))

test('folded task hides the result', () => {
  const h = html(false)
  assert.match(h, /aria-expanded="false"/)
  assert.doesNotMatch(h, /task-result|Hello/)
})

test('expanded task renders the result as markdown', () => {
  const h = html(true)
  assert.match(h, /aria-expanded="true"/)
  assert.match(h, /<strong>bold<\/strong>/)
})
