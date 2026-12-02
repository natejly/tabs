import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Task } from '@boathouse/protocol'
import { SubagentCards } from '../renderer/src/components/Lists'
import { subagentCards, subagentRows, subagentState, subagentStep } from '../renderer/src/lib/subagents'

const t = (id: string, status: Task['status'], startedAt: number, extra: Partial<Task> = {}): Task => ({ id, agentId: 'a', kind: 'subagent', title: id, status, startedAt, ...extra })

test('subagentCards: running first, finished capped at 5 unless all, other chats and other kinds left out', () => {
  const done = Array.from({ length: 7 }, (_, i) => t(`d${i}`, 'done', 10 + i))
  const all = [...done, t('r1', 'running', 1), t('r2', 'running', 2), t('other', 'running', 99, { sessionId: 's2' }), { ...t('shell', 'running', 98), kind: 'shell' as const }, t('gone', 'cancelled', 50)]
  const c = subagentCards(all.filter((x) => x.kind === 'subagent'), 's1')
  assert.deepEqual(c.rows.map((r) => r.id), ['r2', 'r1', 'd6', 'd5', 'd4', 'd3', 'd2'])
  assert.equal(c.hidden, 2)
  assert.equal(subagentCards(all.filter((x) => x.kind === 'subagent'), 's1', true).rows.length, 9)
  assert.deepEqual(subagentRows([t('old', 'done', 1), t('run', 'running', 3)]).map((r) => r.id), ['run', 'old'])
})

test('subagentState and subagentStep', () => {
  assert.deepEqual([t('a', 'running', 1), t('b', 'done', 1), t('c', 'failed', 1)].map(subagentState), ['running', 'done', 'failed'])
  assert.equal(subagentStep(t('a', 'running', 1, { result: 'one\nReading notes.md\n\n' })), 'Reading notes.md')
  assert.equal(subagentStep(t('a', 'done', 1, { result: 'the answer' })), '')
})

test('SubagentCards: a card per row with its avatar, a Stop only on a running one, nothing when empty', () => {
  const tasks = [t('Long report', 'done', 1_000, { endedAt: 5_000 }), t('Live one', 'running', 2_000, { result: 'Searching the web' })]
  const html = renderToStaticMarkup(createElement(SubagentCards, { tasks, now: 62_000, onOpen: () => {}, onStop: () => {} }))
  assert.match(html, /Subagents/)
  assert.match(html, /Live one/)
  assert.match(html, /Long report/)
  assert.equal(html.match(/data-testid="subagent-card"/g)?.length, 2)
  assert.ok((html.match(/<svg/g)?.length ?? 0) >= 2) // a Crewmate per card
  assert.match(html, /Searching the web/)
  assert.equal(html.match(/>Stop</g)?.length, 1)
  assert.equal(renderToStaticMarkup(createElement(SubagentCards, { tasks: [], now: 1, onOpen: () => {} })), '')
})
