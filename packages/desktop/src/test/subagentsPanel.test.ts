import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Task } from '@boathouse/protocol'
import { SubagentList } from '../renderer/src/components/Lists'
import { subagentRows } from '../renderer/src/lib/subagents'

test('subagents: the panel lists who is running; a finished row is gone', () => {
  const t = (id: string, status: Task['status'], startedAt: number): Task => ({ id, agentId: 'a', kind: 'subagent', title: id, status, startedAt, result: `result ${id}` })
  const rows = subagentRows([t('old', 'done', 1), t('run', 'running', 3), t('mid', 'failed', 2), { ...t('shell', 'running', 9), kind: 'shell' }], 1)
  assert.deepEqual(rows.map((r) => r.id), ['run', 'mid'])
  const tasks = [t('Long report', 'done', 1_000), t('Live one', 'running', 2_000)]
  let opened = ''
  const html = renderToStaticMarkup(createElement(SubagentList, { tasks, now: 62_000, onOpen: (t) => { opened = t.id } }))
  assert.match(html, /Subagents/)
  assert.match(html, /Live one/)
  assert.match(html, /running/)
  assert.doesNotMatch(html, /Long report/)
  assert.match(html, /<button/)
  assert.doesNotMatch(html, /aria-expanded|result Long|Add /)
  assert.equal(opened, '')
  assert.equal(renderToStaticMarkup(createElement(SubagentList, { tasks: [t('Long report', 'done', 1_000)], now: 1, onOpen: () => {} })), '')
})
