import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { artifactHistory, dedupeArtifacts } from '../renderer/src/lib/artifactCards'

const a = (seq: number, id: string, version: number, type = 'file') => ({ seq, entryId: `e${seq}`, createdAt: seq * 1000, body: { kind: 'artifact', type, id, title: id, version } }) as unknown as Entry
const m = (seq: number) => ({ seq, entryId: `e${seq}`, createdAt: seq, body: { kind: 'assistant_text', text: 'x' } }) as unknown as Entry

test('dedupeArtifacts: one card per artifact at the latest position', () => {
  const list = [a(1, 'a.md', 1), m(2), a(3, 'b.md', 1), a(4, 'a.md', 2), m(5), a(6, 'a.md', 3), a(7, 'a.md', 1, 'canvas')]
  assert.deepEqual(dedupeArtifacts(list).map((e) => e.entryId), ['e2', 'e3', 'e5', 'e6', 'e7'])
})
test('dedupeArtifacts: untouched when no artifacts', () => {
  const list = [m(1), m(2)]
  assert.equal(dedupeArtifacts(list), list)
})
test('artifactHistory: every version, oldest first', () => {
  const list = [a(1, 'a.md', 1), a(3, 'b.md', 1), a(4, 'a.md', 2)]
  assert.deepEqual(artifactHistory(list, 'file', 'a.md'), [{ version: 1, at: 1000 }, { version: 2, at: 4000 }])
})
