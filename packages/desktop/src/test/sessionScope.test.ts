import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeSession } from '@boathouse/protocol'
import { inScope, scopeOptions } from '../renderer/src/plugins/claude-code/sessions/model'

const s = (id: string, repoId: string, machineId?: string, machineLabel?: string): CodeSession => ({ id, repoId, machineId, machineLabel }) as CodeSession

test('the project and computer filter lists each one once and narrows the list', () => {
  const list = [s('1', 'a'), s('2', 'b', 'm2', 'Studio'), s('3', 'a', 'm2', 'Studio')]
  const o = scopeOptions(list, (id) => id.toUpperCase())
  assert.deepEqual(o.projects.map((p) => p.label), ['All projects', 'A', 'B'])
  assert.deepEqual(o.machines, [{ value: '', label: 'All computers' }, { value: 'm2', label: 'Studio' }])
  assert.deepEqual(inScope(list, 'a', '').map((x) => x.id), ['1', '3'])
  assert.deepEqual(inScope(list, 'a', 'm2').map((x) => x.id), ['3'])
  assert.equal(inScope(list, '', '').length, 3)
})

test('several projects and computers can be ticked at once; none ticked is everything', () => {
  const list = [s('1', 'a'), s('2', 'b', 'm2'), s('3', 'c', 'm2'), s('4', 'a', 'm3')]
  assert.deepEqual(inScope(list, ['a', 'c'], []).map((x) => x.id), ['1', '3', '4'])
  assert.deepEqual(inScope(list, ['a', 'c'], ['m2']).map((x) => x.id), ['3'])
  assert.equal(inScope(list, [], []).length, 4)
})
