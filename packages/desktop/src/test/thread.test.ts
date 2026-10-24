import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Entry, Task } from '@boathouse/protocol'
import { SubagentLog } from '../renderer/src/components/SubagentThread'
import { WorkingMark } from '../renderer/src/components/WorkingMark'
import { subagentThread, withResult } from '../renderer/src/lib/subagents'

const entry = (id: string, at: number, body: object) => ({ entryId: id, agentId: 'a', createdAt: at, body }) as unknown as Entry
const task = (over: Partial<Task> = {}): Task => ({ id: 'w', agentId: 'a', kind: 'subagent', title: 'Look up the tide', status: 'done', startedAt: 1, result: 'High at 4.', ...over })

test('subagent thread: brief, reply, muted finished tools; no buttons', () => {
  const parent = [entry('p', 1, { kind: 'tool_call', toolUseId: 't', name: 'task', taskId: 'w', input: { prompt: 'Check the tide' }, status: 'done', startedAt: 1 })]
  const child = [
    entry('c1', 2, { kind: 'assistant_text', text: 'Looking at Friday.' }),
    entry('c2', 3, { kind: 'tool_call', toolUseId: 's', name: 'web_search', input: { query: 'tide' }, status: 'done', startedAt: 3 }),
    entry('c3', 4, { kind: 'tool_call', toolUseId: 'r', name: 'web_search', input: { query: 'now' }, status: 'running', startedAt: 4 }),
  ]
  const lines = subagentThread('w', parent, child)
  assert.deepEqual(lines.map((l) => l.kind), ['brief', 'reply', 'tool', 'tool'])
  assert.equal(lines[0]!.kind === 'brief' && lines[0].text, 'Check the tide')
  assert.equal(lines[2]!.kind === 'tool' && lines[2].muted, true)
  assert.equal(lines[3]!.kind === 'tool' && lines[3].muted, false)
  const html = renderToStaticMarkup(createElement(SubagentLog, { lines }))
  assert.match(html, /Orchestrator/)
  assert.match(html, /Check the tide/)
  assert.match(html, /Looking at Friday/)
  assert.match(html, /sub-tool muted/)
  assert.doesNotMatch(html, /<button|Approve|Deny/)
  const fallback = withResult(subagentThread('w', [], []), task())
  assert.equal(fallback[0]!.kind === 'reply' && fallback[0].text, 'High at 4.')
  assert.equal(withResult(lines, task()).some((l) => l.id.startsWith('result:')), false)
})

test('working mark is labelled Working; rowing swaps the mark', () => {
  const plain = renderToStaticMarkup(createElement(WorkingMark, { rowing: false }))
  const row = renderToStaticMarkup(createElement(WorkingMark, { rowing: true }))
  assert.match(plain, /aria-label="Working"/)
  assert.match(plain, /wk-ripple/)
  assert.doesNotMatch(plain, /wk-oar/)
  assert.match(row, /working-mark rowing/)
  assert.match(row, /wk-oar/)
  assert.match(row, /aria-label="Working"/)
})
