import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Entry, PlanItem, Task } from '@boathouse/protocol'
import { StaticAppProvider } from '../renderer/src/context'
import { childStatus } from '../renderer/src/lib/childStatus'

const t = (o: Partial<Task>): Task => ({ id: 'x', agentId: 'a', kind: 'subagent', title: 'T', status: 'running', startedAt: 1, ...o }) as Task

test('childStatus: null with nothing running', () => {
  assert.equal(childStatus([t({ status: 'done' }), t({ agentId: 'b' })], 'a'), null)
})
test('childStatus: newest child, ellipsis stripped, +N more', () => {
  assert.equal(childStatus([t({ title: 'Old', startedAt: 1 }), t({ title: 'Researching WHOOP churn...', startedAt: 5 })], 'a'), 'Researching WHOOP churn · +1 more')
})
test('childStatus: running subagent progress line wins', () => {
  assert.equal(childStatus([t({ title: 'Job', result: 'x\nReading reviews…' })], 'a'), 'Reading reviews')
})
test('childStatus: skips other chats', () => {
  assert.equal(childStatus([t({ sessionId: 's2' })], 'a', 's1'), null)
})
test('childStatus: a delegated coding session (cli) is not the Bot working', () => {
  assert.equal(childStatus([t({ kind: 'cli', title: 'hello' })], 'a'), null)
})
test('childStatus: a job being stopped is not work in progress, confirmed or not', () => {
  for (const over of [{ stoppingAt: 2 }, { stoppingAt: 2, stopFailedAt: 3 }]) {
    const job = t({ kind: 'shell', title: 'npm run dev', startedAt: 5, ...over })
    assert.equal(childStatus([job], 'a'), null)
    assert.equal(childStatus([job, t({ title: 'Reading reviews' })], 'a'), 'Reading reviews')
  }
})
test('the plan, docked and in the transcript, runs with a background job and rests once that job is being stopped', async () => {
  registerHooks({ load: (url, c, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, c)) }) // the component imports its stylesheet
  const { PlanRecord, SteerDock } = await import('../renderer/src/components/SteerPlan')
  const todos: PlanItem[] = [{ id: '1', content: 'Start the server', status: 'in_progress' }]
  const entry = { entryId: 'e1', seq: 1, agentId: 'a', createdAt: 0, body: { kind: 'plan', todos } } as Entry
  const steps = (over: Partial<Task>) => {
    const value = { agents: [{ id: 'a', status: 'idle' }], tasks: [t({ kind: 'shell', title: 'npm run dev', ...over })] }
    const show = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(StaticAppProvider, { value, children: el }))
    return [show(createElement(PlanRecord, { todos, entry })), show(createElement(SteerDock, { agentId: 'a', entries: [entry], sessionId: 's', busy: false }))].map((h) => /sp-ico (\w+)/.exec(h)?.[1])
  }
  assert.deepEqual(steps({}), ['run', 'run'])
  assert.deepEqual(steps({ stoppingAt: 2 }), ['stopped', 'stopped'])
  assert.deepEqual(steps({ stoppingAt: 2, stopFailedAt: 3 }), ['stopped', 'stopped'])
})
