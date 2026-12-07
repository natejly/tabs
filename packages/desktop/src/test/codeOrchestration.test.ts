import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeLineageItem, CodeSession } from '@boathouse/protocol'
import { cleanTitle, handChoices, splitLineage } from '../renderer/src/plugins/claude-code/tab/orchestration'
import { byDate, nestHelpers } from '../renderer/src/plugins/claude-code/sessions/model'

const s = (id: string, over: Partial<CodeSession> = {}): CodeSession => ({ id, agentId: 'a', repoId: 'r1', cwd: '/x', title: id, prompt: '', source: 'user', state: 'idle', live: false, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1, ...over })

test('helpers leave the lineage list so none shows twice', () => {
  const items: CodeLineageItem[] = [{ id: 'p', title: 'Parent', relation: 'Delegated by' }, { id: 'h1', title: 'H1', relation: 'Helper', live: true }, { id: 'f', title: 'Old', relation: 'Continued from' }]
  const r = splitLineage(items)
  assert.deepEqual(r.helpers.map((x) => x.id), ['h1'])
  assert.deepEqual(r.rest.map((x) => x.id), ['p', 'f'])
})

test('Hand to offers only Bots that are not taking part', () => {
  const agents = [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo' }, { id: 'c', name: 'Cy' }]
  assert.deepEqual(handChoices(agents, ['a', 'c']), [{ value: 'b', label: 'Bo' }])
  assert.deepEqual(handChoices(agents, ['a', 'b', 'c']), [])
})

test('rename: whitespace collapses; empty and over 200 characters are not saved', () => {
  assert.equal(cleanTitle('  Fix \n the   bug '), 'Fix the bug')
  assert.equal(cleanTitle('   '), null)
  assert.equal(cleanTitle('x'.repeat(200)), 'x'.repeat(200))
  assert.equal(cleanTitle('x'.repeat(201)), null)
})

test('a helper sits directly under its parent; an orphan helper stays a plain row', () => {
  const rows = [s('h-old', { delegatedBy: 'p', createdAt: 5, endedAt: 5 }), s('p', { endedAt: 1 }), s('h-new', { delegatedBy: 'p', endedAt: 9 }), s('lost', { delegatedBy: 'gone', endedAt: 3 })]
  const { top, kids } = nestHelpers(rows)
  assert.deepEqual(top.map((x) => x.id), ['p', 'lost'])
  assert.deepEqual(kids.get('p')!.map((x) => x.id), ['h-new', 'h-old'])
  const flat = byDate(rows, 10_000).flatMap((b) => b.rows.map((x) => x.id))
  assert.equal(flat[flat.indexOf('p') + 1], 'h-new')
  assert.equal(flat[flat.indexOf('p') + 2], 'h-old')
  assert.equal(flat.length, 4)
})
