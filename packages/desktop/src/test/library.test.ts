import assert from 'node:assert/strict'
import { test } from 'node:test'
import { libraryRows } from '../renderer/src/lib/library'

const doc = (id: string, title: string, createdAt: number) => ({ id, title, format: 'markdown', updatedAt: createdAt }) as never
const cv = (id: string, title: string, updatedAt: number, agentId = 'a1') => ({ id, title, updatedAt, agentId, version: 1, createdAt: 0 }) as never
const all = { kind: 'all' as const }
const docs = [doc('d1', 'Notes', 20)]
const cvs = [cv('c1', 'spending chart', 30), cv('c2', 'Other', 10, 'a2')]

test('sorted by updatedAt desc across kinds', () => {
  assert.deepEqual(libraryRows(docs, cvs, all).map((r) => r.id), ['c1', 'd1', 'c2'])
})
test('kind canvas drops docs', () => {
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'canvas' }).map((r) => r.type), ['canvas', 'canvas'])
})
test('q is a case-insensitive title substring', () => {
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'all', q: 'Chart' }).map((r) => r.id), ['c1'])
})
test('agentId keeps only that Bot canvases', () => {
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'all', agentId: 'a2' }).map((r) => r.id), ['c2'])
})
test('empty input', () => assert.deepEqual(libraryRows([], [], all), []))
