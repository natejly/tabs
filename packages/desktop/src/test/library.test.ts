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

const fl = (id: string, name: string, updatedAt: number, agentId = 'a1') => ({ id, name, updatedAt, agentId, version: 2, createdAt: 0 }) as never
const fls = [fl('f1', 'brief.md', 25), fl('f2', 'data.csv', 5, 'a2')]
test('files merge in as kind "file", filterable by Bot', () => {
  assert.deepEqual(libraryRows(docs, cvs, all, fls).map((r) => r.id), ['c1', 'f1', 'd1', 'c2', 'f2'])
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'file' }, fls).map((r) => [r.type, r.title]), [['file', 'brief.md'], ['file', 'data.csv']])
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'all', agentId: 'a2' }, fls).map((r) => r.id), ['c2', 'f2'])
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'canvas' }, fls).map((r) => r.type), ['canvas', 'canvas'])
  assert.deepEqual(libraryRows(docs, cvs, { kind: 'all', q: 'BRIEF' }, fls).map((r) => r.id), ['f1'])
})
