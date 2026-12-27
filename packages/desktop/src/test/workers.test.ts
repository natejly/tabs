import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Task } from '@boathouse/protocol'
import { WorkerList, canRetry } from '../renderer/src/components/Workers'
import { workerState } from '../renderer/src/lib/tasks'

const job = (over: Partial<Task> = {}): Task => ({
  id: 'j1', agentId: 'a', kind: 'cli', title: 'cursor agent', status: 'running', startedAt: 1_000, pid: 4242, ...over,
})

const html = (dev: boolean, tasks: Task[], variant: 'pane' | 'chat' = 'pane', onRetry?: (id: string) => void) => renderToStaticMarkup(createElement(WorkerList, {
  tasks, now: 61_000, dev, variant, tails: { j1: 'compiling…' }, logId: 'j1', onStop: () => {}, onLog: () => {}, onRetry: onRetry ?? (() => {}),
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

test('dev mode lists the worker, its pid, and the log', () => {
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

test('canRetry only for failed, retryable, not yet retried tasks', () => {
  const f = job({ status: 'failed', retryable: true })
  assert.equal(canRetry(f), true)
  assert.equal(canRetry({ ...f, retriedAt: 5 }), false)
  assert.equal(canRetry({ ...f, retryable: false }), false)
  assert.equal(canRetry(job({ retryable: true })), false)
})

test('a failed retryable worker shows Retry, which reports its id', () => {
  const f = job({ status: 'failed', retryable: true })
  assert.match(html(false, [f]), /Failed[\s\S]*Retry/)
  assert.doesNotMatch(html(false, [{ ...f, retriedAt: 5 }]), /Retry/)
  assert.match(html(true, [f], 'chat'), /failed[\s\S]*Retry/)
  const calls: string[] = []
  const el = WorkerList({ tasks: [f], now: 1, dev: false, variant: 'pane', tails: {}, onStop: () => {}, onLog: () => {}, onRetry: (id) => calls.push(id) })
  const btn = JSON.stringify(el, (_k, v) => (typeof v === 'function' ? 'fn' : v))
  assert.match(btn, /Retry/)
  const row = (el as any).props.children[1].props.children[0].props.children[1].props.children
  row[1].props.onClick()
  assert.deepEqual(calls, ['j1'])
})

test('a worker waiting on the owner reads "needs you", an idle one "idle"', () => {
  assert.match(html(true, [job({ waitingAt: 50_000 })], 'chat'), /needs you/)
  assert.match(html(true, [job({ idleAt: 50_000 })], 'chat'), /idle/)
})

test('workerState: one word per worker, shared by the pane, the Coding tab and Dev', () => {
  assert.equal(workerState(job()), 'running')
  assert.equal(workerState(job({ status: 'done' })), 'done')
  assert.equal(workerState(job({ status: 'failed', retryable: true })), 'failed')
  assert.equal(workerState(job({ idleAt: 1 })), 'idle')
  assert.equal(workerState(job({ idleAt: 1, waitingAt: 2 })), 'needs you')
  assert.equal(workerState(job({ idleAt: 1, waitingAt: 2, stalledAt: 3 })), 'stalled')
  assert.equal(workerState(job({ stalledAt: 3, stoppingAt: 4 })), 'stopping')
  assert.equal(workerState(job({ stoppingAt: 4, stopFailedAt: 5 })), 'may still be running')
  assert.equal(workerState(job({ status: 'done', stoppingAt: 4 })), 'done')
})

test('the pane does not call a stalled, idle or waiting worker Running', () => {
  assert.match(html(false, [job()]), /aria-label="Running"/)
  for (const [over, word] of [[{ stalledAt: 5 }, 'Stalled'], [{ idleAt: 5 }, 'Idle'], [{ waitingAt: 5 }, 'Needs you'], [{ stoppingAt: 5 }, 'Stopping'], [{ stoppingAt: 5, stopFailedAt: 6 }, 'May still be running']] as const) {
    const pane = html(false, [job(over)])
    assert.doesNotMatch(pane, /aria-label="Running"/, word)
    assert.match(pane, new RegExp(word), word)
  }
})

test('Stop is busy while a stop is under way, and can be pressed again when it was not confirmed', () => {
  const stop = (over: Partial<Task>) => /<button[^>]*>(?:(?!<\/button>).)*Stop<\/span><\/button>/.exec(html(true, [job(over)], 'chat'))![0]
  assert.match(stop({ stoppingAt: 5 }), /aria-busy="true"/)
  for (const over of [{}, { stoppingAt: 5, stopFailedAt: 6 }]) assert.doesNotMatch(stop(over), /aria-busy/)
})
