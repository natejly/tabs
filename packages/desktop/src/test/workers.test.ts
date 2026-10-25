import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Task } from '@boathouse/protocol'
import { WorkerList } from '../renderer/src/components/Workers'

const job = (over: Partial<Task> = {}): Task => ({
  id: 'j1', agentId: 'a', kind: 'cli', title: 'cursor agent', status: 'running', startedAt: 1_000, pid: 4242, ...over,
})

const html = (tweaker: boolean, tasks: Task[], variant: 'pane' | 'chat' = 'pane') => renderToStaticMarkup(createElement(WorkerList, {
  tasks, now: 61_000, tweaker, variant, tails: { j1: 'compiling…' }, logId: 'j1', onStop: () => {}, onLog: () => {},
}))

test('the side panel lists only work that is running, and is blank otherwise', () => {
  const pane = html(false, [job()])
  assert.match(pane, /Background workers/)
  assert.match(pane, /cursor agent/)
  assert.match(pane, /Coding/)
  assert.doesNotMatch(pane, /Stop|View log|pid /)
  assert.equal(html(false, [job({ status: 'done' })]), '')
  assert.equal(html(false, [job({ kind: 'subagent' })]), '')
  assert.equal(html(false, []), '')
  assert.equal(html(false, [job()], 'chat'), '')
})

test('tweaker mode lists the worker, its pid, and the log', () => {
  const pane = html(true, [job({ stalledAt: 50_000 })], 'chat')
  assert.match(pane, /Background workers/)
  assert.match(pane, /cursor agent/)
  assert.match(pane, /Coding/)
  assert.match(pane, /stalled/)
  assert.match(pane, /pid 4242/)
  assert.match(pane, /1m 0s/)
  assert.match(pane, /compiling…/)
  assert.match(pane, /Stop/)
  assert.match(pane, /Hide log/)
  const chat = html(true, [job()], 'chat')
  assert.match(chat, /<details/)
  assert.match(chat, /Background workers \(1\)/)
  assert.equal(html(true, [], 'chat'), '')
})
