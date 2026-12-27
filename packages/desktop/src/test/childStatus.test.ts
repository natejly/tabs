import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Entry, PlanItem, Task } from '@boathouse/protocol'
import { StaticAppProvider } from '../renderer/src/context'
import { childAtWork } from '../renderer/src/lib/childStatus'

const t = (o: Partial<Task>): Task => ({ id: 'x', agentId: 'a', kind: 'subagent', title: 'T', status: 'running', startedAt: 1, ...o }) as Task

test('work under way after a turn: a running job, not a finished one, a delegated coding session, or a job being stopped (confirmed or not)', () => {
  assert.equal(childAtWork(t({})), true)
  assert.equal(childAtWork(t({ kind: 'shell' })), true)
  for (const over of [{ status: 'done' }, { kind: 'cli' }, { stoppingAt: 2 }, { stoppingAt: 2, stopFailedAt: 3 }] as Partial<Task>[]) assert.equal(childAtWork(t(over)), false, JSON.stringify(over))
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
